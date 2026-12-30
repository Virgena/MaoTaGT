#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CallError,
  isPluginEntry,
  runPlugin,
  type Call,
  type Channel,
  type Definition,
  type Route,
  type ToolPolicy,
} from "@maota/plugin-kit";

import { add, nameOf, reconcile, sorted, type ToolRoute } from "./registry.ts";

const DEFAULTS = {
  max_result_chars: 20000,
  preview_chars: 2000,
  spill_max_age_ms: 24 * 60 * 60 * 1000,
  spill_max_bytes: 64 * 1024 * 1024,
};

function defaultSpillDir(): string {
  return join(tmpdir(), "maota", "tool-results");
}

let settings = { ...DEFAULTS, spill_dir: defaultSpillDir() };
let spillSeq = 0;
let tools = new Map<string, ToolRoute>();
let routes: Record<string, Route> = {};
let watch: { channel: Channel; id: string } | undefined;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function render(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value ?? null);
}

/// Spilled results are how a large answer reaches the model, and a directory of
/// them grows without bound unless it is swept: anything past `spill_max_age_ms`
/// goes, and what remains is trimmed oldest first until it fits `spill_max_bytes`.
function sweepSpill(): void {
  let names: string[];
  try {
    names = readdirSync(settings.spill_dir);
  } catch {
    return;
  }
  const cutoff = Date.now() - settings.spill_max_age_ms;
  const kept: Array<{ path: string; at: number; size: number }> = [];
  for (const name of names) {
    const path = join(settings.spill_dir, name);
    try {
      const info = statSync(path);
      if (!info.isFile()) continue;
      if (info.mtimeMs < cutoff) {
        rmSync(path, { force: true });
        continue;
      }
      kept.push({ path, at: info.mtimeMs, size: info.size });
    } catch {
    }
  }
  let total = kept.reduce((sum, file) => sum + file.size, 0);
  kept.sort((left, right) => left.at - right.at || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  for (const file of kept) {
    if (total <= settings.spill_max_bytes) break;
    rmSync(file.path, { force: true });
    total -= file.size;
  }
}

function budgetOf(policy: ToolPolicy | null): number | null {
  const declared = policy?.max_result_chars;
  return declared === undefined ? settings.max_result_chars : declared;
}

/// Registration is the pool's only source of new rows. The table is kept to
/// reject a forged owner and to remove a row whose provider disappeared.
function sync(capabilities: Record<string, Route>): void {
  routes = { ...capabilities };
  reconcile(tools, routes);
}

function spill(text: string, budget: number): { spilled: true; path: string; chars: number; preview: string } {
  mkdirSync(settings.spill_dir, { recursive: true, mode: 0o700 });
  sweepSpill();
  const stamp = `${Date.now().toString(36).padStart(9, "0")}-${(spillSeq++).toString(36).padStart(4, "0")}`;
  const path = join(settings.spill_dir, `${stamp}-${randomUUID()}.txt`);
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  return {
    spilled: true,
    path,
    chars: text.length,
    preview: text.slice(0, Math.max(0, Math.min(settings.preview_chars, budget))),
  };
}

async function policyOf(tool: ToolRoute, ctx: Call): Promise<ToolPolicy | null> {
  try {
    const reply = await ctx.channel.call(tool.capability, "policy", {}, { signal: ctx.signal });
    return reply === undefined || reply === null ? null : (reply as ToolPolicy);
  } catch (error) {
    ctx.channel.log("warn", `tool ${tool.name} policy failed`, { error: message(error) });
    return null;
  }
}

export const definition: Definition = {
  provides: ["tools"],
  hostCalls: [],
  registrations: [],
  injects: [],
  configKeys: ["max_result_chars", "preview_chars", "spill_dir", "spill_max_age_ms", "spill_max_bytes"],

  setup(wiring) {
    settings = {
      max_result_chars: positive(wiring.config.max_result_chars, DEFAULTS.max_result_chars),
      preview_chars: positive(wiring.config.preview_chars, DEFAULTS.preview_chars),
      spill_dir:
        typeof wiring.config.spill_dir === "string" && wiring.config.spill_dir.trim() !== ""
          ? wiring.config.spill_dir
          : defaultSpillDir(),
      spill_max_age_ms: positive(wiring.config.spill_max_age_ms, DEFAULTS.spill_max_age_ms),
      spill_max_bytes: positive(wiring.config.spill_max_bytes, DEFAULTS.spill_max_bytes),
    };
  },

  start(wiring) {
    sync(wiring.capabilities);
    void wiring.channel
      .subscribe(["kernel.capabilities.changed"], (_topic, _seq, payload) => {
        const table = (payload as { capabilities?: Record<string, Route> } | null)?.capabilities;
        if (table === undefined || table === null) return;
        sync(table);
      })
      .then((id) => {
        watch = { channel: wiring.channel, id };
      })
      .catch((error) => {
        wiring.channel.log("warn", "tools could not watch the capability table", { error: message(error) });
      });
  },

  close() {
    const found = watch;
    watch = undefined;
    if (found === undefined) return;
    void found.channel.unsubscribe(found.id).catch(() => undefined);
  },

  methods: {
    register(params, ctx) {
      const capability = String(params?.capability ?? "");
      const name = nameOf(capability);
      if (name === null) throw new CallError(-32602, `not a tool capability: ${capability}`);
      requireRegistration(ctx, capability);
      const current = tools.get(name);
      if (current !== undefined && current.plugin !== ctx.caller) {
        throw new CallError(-32602, `${name} is already registered by ${current.plugin}`);
      }
      return add(tools, capability, ctx.caller);
    },

    unregister(params, ctx) {
      const capability = String(params?.capability ?? "");
      const name = nameOf(capability);
      const current = name === null ? undefined : tools.get(name);
      if (name === null || current === undefined || current.capability !== capability) return { removed: false };
      requireRegistration(ctx, capability);
      tools.delete(name);
      return { removed: true };
    },

    async list(_params, ctx) {
      const listed: unknown[] = [];
      for (const tool of sorted(tools)) {
        try {
          const spec = await ctx.channel.call(tool.capability, "describe", {}, { signal: ctx.signal });
          listed.push({ ...(spec as Record<string, unknown>), capability: tool.capability });
        } catch (error) {
          ctx.channel.log("warn", `tool ${tool.name} describe failed`, { error: message(error) });
        }
      }
      return { tools: listed };
    },

    async call(params, ctx) {
      const name = String(params?.name ?? "");
      const tool = tools.get(name);
      if (!tool) throw new CallError(-32602, `no such tool: ${name}`);
      const result = await ctx.channel.call(tool.capability, "run", params?.args ?? {}, { signal: ctx.signal });
      const budget = budgetOf(await policyOf(tool, ctx));
      if (budget === null) return result;
      const text = render(result);
      return text.length <= budget ? result : spill(text, budget);
    },

    async classify(params, ctx) {
      const name = String(params?.name ?? "");
      const tool = tools.get(name);
      if (!tool) throw new CallError(-32602, `no such tool: ${name}`);
      const policy = await policyOf(tool, ctx);
      if (policy === null) return { safe: false };
      if (policy.concurrency === "always") return { safe: true };
      if (policy.concurrency === "never") return { safe: false };
      try {
        const reply = await ctx.channel.call(tool.capability, "classify", params?.args ?? {}, { signal: ctx.signal });
        return { safe: (reply as { safe?: unknown } | null)?.safe === true };
      } catch {
        return { safe: false };
      }
    },
  },

  async selfCheck() {
    const problems: string[] = [];
    const found = new Map<string, ToolRoute>();
    add(found, "tool.read", "tool-fs");
    add(found, "tool.pwsh", "pwsh-local");
    if (found.size !== 2) problems.push(`registry held ${found.size} tools, expected 2`);
    if (!found.has("pwsh")) problems.push("registry lost tool.pwsh");
    if (!found.has("read")) problems.push("registry lost tool.read");
    if (sorted(found).map((tool) => tool.name).join(",") !== "pwsh,read") {
      problems.push("sorted lost the order");
    }
    if (budgetOf(null) !== DEFAULTS.max_result_chars) problems.push("an undeclared budget did not fall back");
    if (budgetOf({ concurrency: "always", max_result_chars: null }) !== null) {
      problems.push("null did not mean never spill");
    }
    if (budgetOf({ concurrency: "always", max_result_chars: 5 }) !== 5) problems.push("a declared budget was ignored");
    if (render("x") !== "x" || render({ a: 1 }) !== '{"a":1}' || render(undefined) !== "null") {
      problems.push("render drifted");
    }

    const pool = tools;
    const table = { "tool.pwsh": { plugin: "pwsh-local" } };
    add(tools, "tool.pwsh", "pwsh-local");
    reconcile(tools, table);
    if (tools.size !== 1 || !tools.has("pwsh")) problems.push("reconcile dropped a live tool");
    reconcile(tools, {});
    if (tools.size !== 0) problems.push("reconcile kept a tool the table had dropped");
    tools = pool;

    const dir = settings.spill_dir;
    const previous = { age: settings.spill_max_age_ms, bytes: settings.spill_max_bytes };
    settings.spill_dir = join(tmpdir(), `maota-spill-${randomUUID()}`);
    settings.spill_max_age_ms = 60_000;
    settings.spill_max_bytes = 1024;
    try {
      mkdirSync(settings.spill_dir, { recursive: true, mode: 0o700 });
      const fresh = join(settings.spill_dir, "fresh.txt");
      const stale = join(settings.spill_dir, "stale.txt");
      writeFileSync(fresh, "x".repeat(30), { mode: 0o600 });
      writeFileSync(stale, "y".repeat(30), { mode: 0o600 });
      const past = new Date(Date.now() - 120_000);
      utimesSync(stale, past, past);
      sweepSpill();
      if (existsSync(stale)) problems.push("the sweep kept a result past its age");
      if (!existsSync(fresh)) problems.push("the sweep dropped a result inside its age");
      settings.spill_max_bytes = 10;
      sweepSpill();
      if (existsSync(fresh)) problems.push("the sweep did not trim down to the byte cap");

      const spilled = spill("x".repeat(100), 10);
      if (spilled.chars !== 100) problems.push("spill lost the char count");
      if (spilled.preview.length !== 10) problems.push(`spill previewed ${spilled.preview.length} chars`);
      if (!existsSync(spilled.path)) problems.push("spill wrote no file");
      else if (readFileSync(spilled.path, "utf8").length !== 100) problems.push("spill wrote the wrong text");
    } finally {
      rmSync(settings.spill_dir, { recursive: true, force: true });
      settings.spill_dir = dir;
      settings.spill_max_age_ms = previous.age;
      settings.spill_max_bytes = previous.bytes;
    }
    return problems;
  },
};

function requireRegistration(ctx: Call, capability: string): void {
  if (ctx.registration?.service !== "tools" || ctx.registration.capability !== capability) {
    throw new CallError(-32602, `${ctx.caller} did not declare registration of ${capability}`);
  }
}

/// This package is spawned as the dispatcher and imported by nothing else, but
/// a check that imports it to exercise a method must not start a server.
if (isPluginEntry(import.meta.url)) runPlugin(definition);
