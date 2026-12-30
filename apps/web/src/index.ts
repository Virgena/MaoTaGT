import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CallError, runPlugin, type Channel, type Definition, type Route } from "@maota/plugin-kit";

import { createBridge, type Bridge } from "./bridge.ts";
import { pickDirectory } from "./dirs.ts";
import { exportPlugin, importLocalPlugin, importPlugin, listPlugins, savePluginConfig, savePluginEnabled } from "./plugins.ts";
import type { AppInfo, HostCatalog } from "./protocol.ts";
import { fetchUpdates } from "./releases.ts";
import { isWebSlot } from "./slots.ts";

const UI = fileURLToPath(new URL("../ui/", import.meta.url));
const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const VITE_CONFIG = fileURLToPath(new URL("../vite.config.ts", import.meta.url));

/// The web app's own build number, for the about panel: it says which app this
/// is, not which capability it implements.
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: unknown };
const VERSION = typeof manifest.version === "string" ? manifest.version : "";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

type Middleware = (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => void;

interface Settings {
  port: number;
  host: string;
  dev: boolean;
  open: boolean;
  token: string;
}


function settingsFrom(config: Record<string, unknown>, env: string | undefined, envPort = process.env.MAOTA_WEB_PORT): Settings {
  const port = Number(config.port);
  const envNumber = Number(envPort);
  const envWins =
    envPort !== undefined &&
    envPort.trim() !== "" &&
    Number.isInteger(envNumber) &&
    envNumber >= 0 &&
    envNumber <= 65535;
  return {
    port: envWins ? envNumber : Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 8341,
    host: typeof config.host === "string" && config.host.trim() !== "" ? config.host : "127.0.0.1",
    dev: typeof config.dev === "boolean" ? config.dev : env !== "production",
    open: typeof config.open === "boolean" ? config.open : false,
    token: process.env.MAOTA_WEB_TOKEN?.trim() ?? "",
  };
}

let settings = settingsFrom({}, process.env.NODE_ENV);
let bridge!: Bridge;
let server!: Server;
let dev: { middlewares: Middleware; close(): Promise<void> } | null = null;
let capabilities: Record<string, Route> = {};
let channel: Channel | null = null;

interface UiContribution {
  capability: string;
  provider: string;
}

const uiContributions = new Map<string, UiContribution>();

function codeOf(error: unknown): number {
  return error instanceof CallError ? error.code : -32603;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function url(): string {
  const address = server.address();
  if (typeof address === "string") return address;
  const port = typeof address === "object" && address !== null ? address.port : settings.port;
  return `http://${settings.host}:${port}`;
}

function desktopPipe(): string {
  return process.env.MAOTA_WEB_PIPE?.trim() ?? "";
}

/// The words every plugin contributed, asked of the i18n store when there is
/// one. A profile without the store still serves the interface: the app's own
/// copy is compiled in, so the reply is null and nothing is missing that the
/// app did not already have.
async function catalog(): Promise<HostCatalog | null> {
  if (channel === null || capabilities["i18n"] === undefined) return null;
  try {
    const reply = (await channel.call("i18n", "catalog", {})) as Partial<HostCatalog> | null;
    if (reply === null || typeof reply !== "object") return null;
    return {
      locale: typeof reply.locale === "string" ? reply.locale : "",
      languages: Array.isArray(reply.languages) ? reply.languages : [],
      namespaces: Array.isArray(reply.namespaces) ? reply.namespaces : [],
      catalog: reply.catalog ?? {},
      problems: Array.isArray(reply.problems) ? reply.problems : [],
    };
  } catch (error) {
    channel.log("warn", `web: could not read the i18n catalog because ${messageOf(error)}`);
    return null;
  }
}

async function info(): Promise<AppInfo> {
  return {
    version: VERSION,
    url: url(),
    listening: server.listening,
    dev: settings.dev,
    capabilities,
    i18n: await catalog(),
    ...(await bridge.facts()),
  };
}

function openBrowser(target: string, channel: Channel): void {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", target]]
      : process.platform === "darwin"
        ? ["open", [target]]
        : ["xdg-open", [target]];
  try {
    const launcher = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    launcher.on("error", (error: Error) => failure(error.message));
    launcher.unref();
  } catch (error) {
    failure(messageOf(error));
  }

  function failure(reason: string): void {
    channel.log("warn", `web: could not open the default browser because ${reason}; open the URL printed above`);
  }
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  if (pathname === "/rpc" || pathname === "/events") {
    if (!authorized(request)) {
      write(response, 401, "application/json; charset=utf-8", JSON.stringify({ error: { code: -32001, message: "unauthorized" } }));
      return;
    }
  }
  if (pathname === "/rpc") return await rpc(request, response);
  if (pathname === "/events") return events(request, response);
  if (dev !== null && (await middleware(dev.middlewares, request, response))) return;
  await sendStatic(response, pathname);
}

/// A desktop launch sets a per-launch token, so another local page cannot call
/// the RPC surface while the app is open. A plain `maota serve` has no token
/// and keeps its existing loopback behaviour.
function authorized(request: IncomingMessage): boolean {
  if (settings.token === "") return true;
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.searchParams.get("token") === settings.token) return true;
  return request.headers.authorization === `Bearer ${settings.token}`;
}

async function rpc(request: IncomingMessage, response: ServerResponse): Promise<void> {
  let payload: { method?: unknown; params?: unknown };
  try {
    payload = JSON.parse(await readBody(request)) as { method?: unknown; params?: unknown };
  } catch {
    json(response, { error: { code: -32700, message: "the request is not valid JSON" } });
    return;
  }
  try {
    const method = String(payload.method ?? "");
    const params = (payload.params ?? {}) as Record<string, unknown>;
    const result =
      method === "app.info"
        ? await info()
        : method === "app.updates"
          ? await fetchUpdates(VERSION)
          : method === "workspace.pick"
          ? await pickDirectory(params.default_path)
          : method === "ui.list"
            ? await listUiContributions(channel)
            : method === "ui.call"
              ? await callUiContribution(params)
              : method === "plugins.list"
                ? { plugins: await listPlugins() }
                : method === "plugins.save_config"
                  ? await savePluginConfig(
                      typeof params.id === "string" ? params.id : "",
                      isRecordValue(params.patch) ? params.patch : {},
                      Array.isArray(params.remove)
                        ? params.remove.filter((item): item is string => typeof item === "string")
                        : [],
                    )
                  : method === "plugins.set_enabled"
                    ? await savePluginEnabled(
                        typeof params.id === "string" ? params.id : "",
                        params.enabled === true,
                      )
                    : method === "plugins.import"
                      ? await importPlugin(typeof params.source === "string" ? params.source : "")
                      : method === "plugins.import_local"
                        ? await importLocalPlugin({
                            ...(typeof params.path === "string" ? { path: params.path } : {}),
                            ...(typeof params.filename === "string" ? { filename: params.filename } : {}),
                            ...(typeof params.data === "string" ? { data: params.data } : {}),
                          })
                        : method === "plugins.export"
                          ? await exportPlugin(typeof params.id === "string" ? params.id : "")
                          : await bridge.handle(method, params);
    json(response, { result: result ?? null });
  } catch (error) {
    json(response, { error: { code: codeOf(error), message: messageOf(error) } });
  }
}

interface UiDescription {
  slot: string;
  id: string;
  priority?: number;
  order?: number;
  title?: string;
  script?: string;
}

function readUiDescription(raw: unknown): { description: UiDescription | null; problem: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  const input = raw as Record<string, unknown>;
  if (typeof input.slot !== "string" || input.slot.trim() === "") {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  if (typeof input.id !== "string" || input.id.trim() === "") {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  if (input.priority !== undefined && typeof input.priority !== "number") {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  if (input.order !== undefined && typeof input.order !== "number") {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  if (input.title !== undefined && typeof input.title !== "string") {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  if (input.script !== undefined && typeof input.script !== "string") {
    return { description: null, problem: "describe returned an unreadable contribution" };
  }
  if (!isWebSlot(input.slot)) {
    return { description: null, problem: `unknown slot ${JSON.stringify(input.slot)}` };
  }
  return {
    description: {
      slot: input.slot,
      id: input.id,
      ...(input.priority === undefined ? {} : { priority: input.priority }),
      ...(input.order === undefined ? {} : { order: input.order }),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.script === undefined ? {} : { script: input.script }),
    },
    problem: "",
  };
}

async function listUiContributions(source: Channel | null): Promise<{
  entries: Array<UiDescription & { capability: string; provider: string }>;
  problems: string[];
}> {
  if (source === null) return { entries: [], problems: ["the web plugin is not started"] };
  const entries: Array<UiDescription & { capability: string; provider: string }> = [];
  const problems: string[] = [];
  for (const [capability, meta] of uiContributions) {
    try {
      const raw = await source.call(capability, "describe", {});
      const parsed = readUiDescription(raw);
      if (parsed.description === null) {
        problems.push(`${capability}: ${parsed.problem}`);
        continue;
      }
      entries.push({ ...parsed.description, capability, provider: meta.provider });
    } catch (error) {
      problems.push(`${capability}: ${messageOf(error)}`);
    }
  }
  entries.sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.capability.localeCompare(right.capability));
  return { entries, problems };
}

async function callUiContribution(params: Record<string, unknown>): Promise<unknown> {
  const capability = typeof params.capability === "string" ? params.capability : "";
  if (!uiContributions.has(capability)) {
    throw new CallError(-32602, `no such UI contribution: ${JSON.stringify(capability)}`);
  }
  if (channel === null) throw new CallError(-32011, "the plugin host is not running");
  return await channel.call(capability, "call", params.params ?? {});
}

function events(request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.write(":connected\n\n");
  const off = bridge.onEvent((event) => response.write(`data: ${JSON.stringify(event)}\n\n`));
  const ping = setInterval(() => response.write(":ping\n\n"), 15_000);
  request.on("close", () => {
    clearInterval(ping);
    off();
  });
}

function middleware(middlewares: Middleware, request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (value: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    response.once("finish", () => settle(true));
    middlewares(request, response, (error?: unknown) => {
      if (error) {
        if (!settled) {
          settled = true;
          reject(error);
        }
        return;
      }
      settle(false);
    });
  });
}

async function sendStatic(response: ServerResponse, pathname: string): Promise<void> {
  const rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  const name = rel === "" ? "index.html" : rel;
  if (!name.includes("..")) {
    const body = await readFile(join(DIST, name)).catch(() => null);
    if (body) return write(response, 200, TYPES[extname(name)] ?? "application/octet-stream", body);
  }
  const home = await readFile(join(DIST, "index.html")).catch(() => null);
  if (!home) {
    return write(
      response,
      404,
      "text/plain; charset=utf-8",
      Buffer.from("The interface hasn't been built yet: run `pnpm build`, or open the source code for `config.dev`.\n"),
    );
  }
  write(response, 200, TYPES[".html"] ?? "text/html; charset=utf-8", home);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function listenOnce(pipe: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const onError = (): void => {
      server.off("listening", onListening);
      resolve(false);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve(true);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    if (pipe !== "") server.listen(pipe);
    else server.listen(settings.port, settings.host);
  });
}

function json(response: ServerResponse, payload: unknown): void {
  write(response, 200, "application/json; charset=utf-8", JSON.stringify(payload));
}

function write(response: ServerResponse, status: number, contentType: string, body: Buffer | string): void {
  response.writeHead(status, { "content-type": contentType, "content-length": Buffer.byteLength(body) });
  response.end(body);
}

export const definition: Definition = {
  provides: ["web"],
  hostCalls: ["web"],
  registrations: [],
  injects: [
    { capability: "session" },
    { capability: "agent.loop" },
    { capability: "agent.runner", optional: true },
    { capability: "permission", optional: true },
    { capability: "i18n", optional: true },
    { capability: "settings" },
    { capability: "workspace" },
  ],
  configKeys: ["port", "host", "dev", "open"],

  async setup(wiring) {
    settings = settingsFrom(wiring.config, process.env.NODE_ENV);

    server = createServer((request, response) => {
      void handle(request, response).catch((error: unknown) => {
        if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        response.end(messageOf(error));
      });
    });
    server.on("error", (error: Error) => wiring.channel.log("error", `web: ${messageOf(error)}`));

    if (!settings.dev) return;
    try {
      const vite = await import("vite");
      // Vite's own HMR WebSocket server would take a fixed port (24678), which
      // collides whenever a second dev instance runs. Attaching it to this
      // server keeps HMR on the instance's own listening port (or pipe).
      dev = await vite.createServer({
        configFile: VITE_CONFIG,
        server: { middlewareMode: true, hmr: { server } },
      });
      wiring.channel.log("info", `web: serving the UI through Vite from ${UI}`);
    } catch (error) {
      dev = null;
      wiring.channel.log("warn", `web: vite did not start (are the apps/web dependencies installed?): ${messageOf(error)}`);
    }
  },

  async start(wiring) {
    capabilities = wiring.capabilities ?? {};
    channel = wiring.channel;
    bridge = createBridge(channel, capabilities);
    await bridge.open();
    const pipe = desktopPipe();
    let listening = await listenOnce(pipe);
    // Two instances on one machine are normal (a desktop window and a terminal,
    // or two checkouts). Only an explicitly configured port is left to fail
    // loudly; the default port moves to a free one and the printed URL carries
    // the truth.
    if (!listening && pipe === "" && settings.port !== 0 && !wiring.config.port) {
      wiring.channel.log("warn", `web: port ${settings.port} is in use; trying a free port instead`);
      settings.port = 0;
      listening = await listenOnce("");
    }
    if (!listening) {
      wiring.channel.log(
        "warn",
        pipe !== ""
          ? `web: could not listen on pipe ${pipe}`
          : `web: could not listen on ${settings.host}:${settings.port}`,
      );
      return;
    }
    wiring.channel.log("info", `MaoTa web: ${url()}`);
    if (pipe !== "") return;

    const ssh = process.env.SSH_CONNECTION !== undefined || process.env.SSH_TTY !== undefined;
    if (!settings.open || ssh || (dev === null && !existsSync(join(DIST, "index.html")))) return;
    wiring.channel.log("info", "MaoTa web: opening the default browser; set open = true in [plugins.web.config] to keep this on");
    openBrowser(url(), wiring.channel);
  },

  methods: {
    info,

    /// A plugin contributes interface content by declaring an `ui.<name>`
    /// capability registered with this service and implementing `describe`
    /// (where the entry goes and the client module to run) and `call` (what
    /// its widget can ask the host).
    register(params, ctx) {
      const capability = String(params?.capability ?? "");
      if (!capability.startsWith("ui.")) {
        throw new CallError(-32602, `not a UI contribution capability: ${capability}`);
      }
      if (ctx.registration?.service !== "web" || ctx.registration.capability !== capability) {
        throw new CallError(-32602, `${ctx.caller} did not declare registration of ${capability}`);
      }
      const current = uiContributions.get(capability);
      if (current !== undefined && current.provider !== ctx.caller) {
        throw new CallError(-32602, `${capability} is already registered by ${current.provider}`);
      }
      uiContributions.set(capability, { capability, provider: ctx.caller });
      return { registered: true };
    },

    unregister(params, ctx) {
      const capability = String(params?.capability ?? "");
      const current = uiContributions.get(capability);
      if (current === undefined || current.provider !== ctx.caller) return { removed: false };
      if (ctx.registration?.service !== "web" || ctx.registration.capability !== capability) {
        throw new CallError(-32602, `${ctx.caller} did not declare registration of ${capability}`);
      }
      uiContributions.delete(capability);
      return { removed: true };
    },

    async list(_params, ctx) {
      return await listUiContributions(ctx.channel);
    },
  },

  async close() {
    bridge.close();
    server.closeAllConnections();
    server.close();
    await dev?.close();
  },

  selfCheck() {
    const problems: string[] = [];
    const token = process.env.MAOTA_WEB_TOKEN?.trim() ?? "";
    const cases: Array<[Record<string, unknown>, string | undefined, string | undefined, Settings]> = [
      [{}, undefined, undefined, { port: 8341, host: "127.0.0.1", dev: true, open: false, token }],
      [{}, "production", undefined, { port: 8341, host: "127.0.0.1", dev: false, open: false, token }],
      [{ dev: true }, "production", undefined, { port: 8341, host: "127.0.0.1", dev: true, open: false, token }],
      [{ port: 0 }, undefined, undefined, { port: 0, host: "127.0.0.1", dev: true, open: false, token }],
      [{ port: "abc" }, undefined, undefined, { port: 8341, host: "127.0.0.1", dev: true, open: false, token }],
      [{ port: 70000 }, undefined, undefined, { port: 8341, host: "127.0.0.1", dev: true, open: false, token }],
      [{ host: " ", port: 8080 }, undefined, undefined, { port: 8080, host: "127.0.0.1", dev: true, open: false, token }],
      [{ host: "0.0.0.0" }, undefined, undefined, { port: 8341, host: "0.0.0.0", dev: true, open: false, token }],
      [{ open: true }, undefined, undefined, { port: 8341, host: "127.0.0.1", dev: true, open: true, token }],
      [{ port: 8341 }, "production", "0", { port: 0, host: "127.0.0.1", dev: false, open: false, token }],
      [{ port: 8341 }, "production", "abc", { port: 8341, host: "127.0.0.1", dev: false, open: false, token }],
    ];
    for (const [config, env, envPort, want] of cases) {
      const got = settingsFrom(config, env, envPort);
      if (JSON.stringify(got) !== JSON.stringify(want)) {
        problems.push(`settingsFrom(${JSON.stringify(config)}, ${env}, ${String(envPort)}) = ${JSON.stringify(got)}`);
      }
    }
    if (!/^\d+\.\d+\.\d+/.test(VERSION)) problems.push(`version in package.json is ${JSON.stringify(VERSION)}`);
    return problems;
  },
};

runPlugin(definition);
