/// Loads the interface contributions plugins registered on the host (`ui.*`
/// capabilities registered with the web plugin). Each entry carries a client
/// module whose default export mounts the widget into a slot; a module that
/// cannot load or mount is reported and its slot keeps the official occupant.

import { call } from "./rpc.ts";
import { registerContribution, type MountFn, type SlotName } from "./slotStore.ts";
import {
  planUiPlugins,
  scriptImportProblem,
  signatureOf,
  type UiEntryLike,
} from "./uiPluginPlan.ts";

export interface UiEntry extends UiEntryLike {
  script?: string;
  provider?: string;
}

export interface UiPluginFailure {
  capability: string;
  message: string;
  signature: string;
  active: boolean;
}

export interface UiPluginDiagnostics {
  entries: UiEntry[];
  problems: string[];
  failures: UiPluginFailure[];
  installed: string[];
}

const installed = new Map<string, { signature: string; dispose: () => void }>();
const failed = new Map<string, { signature: string; message: string }>();
const diagnosticsListeners = new Set<() => void>();
let diagnostics: UiPluginDiagnostics = { entries: [], problems: [], failures: [], installed: [] };
let inFlight: Promise<void> | null = null;
let queued = false;
let queuedForce = false;

function publish(next: UiPluginDiagnostics): void {
  diagnostics = next;
  for (const listener of [...diagnosticsListeners]) listener();
}

export function subscribeUiDiagnostics(listener: () => void): () => void {
  diagnosticsListeners.add(listener);
  return () => {
    diagnosticsListeners.delete(listener);
  };
}

export function uiPluginDiagnostics(): UiPluginDiagnostics {
  return diagnostics;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function remove(capability: string): void {
  const found = installed.get(capability);
  if (found === undefined) return;
  installed.delete(capability);
  try {
    found.dispose();
  } catch {
    // The contribution is gone from the registry either way.
  }
}

async function install(entry: UiEntry, signature: string): Promise<string | null> {
  const script = typeof entry.script === "string" ? entry.script.trim() : "";
  if (script === "") {
    remove(entry.capability);
    failed.delete(entry.capability);
    return null;
  }
  const problem = scriptImportProblem(script);
  if (problem !== null) return problem;
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  try {
    const module = (await import(/* @vite-ignore */ url)) as { default?: unknown };
    const mount = module.default;
    if (typeof mount !== "function") return "client module has no default mount function";
    const previous = installed.get(entry.capability);
    const dispose = registerContribution(entry.slot as SlotName, {
      id: entry.id,
      plugin: entry.capability,
      ...(entry.priority === undefined ? {} : { priority: entry.priority }),
      ...(entry.order === undefined ? {} : { order: entry.order }),
      mount: mount as MountFn,
    });
    if (previous !== undefined) {
      try {
        previous.dispose();
      } catch {
        // the new contribution already owns the cell
      }
    }
    installed.set(entry.capability, { signature, dispose });
    failed.delete(entry.capability);
    return null;
  } catch (error) {
    return messageOf(error);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function runSync(force: boolean): Promise<void> {
  let reply: { entries?: unknown; problems?: unknown };
  try {
    reply = await call<{ entries?: unknown; problems?: unknown }>("ui.list");
  } catch (error) {
    publish({ ...diagnostics, problems: [`ui.list failed: ${messageOf(error)}`] });
    return;
  }
  const rawEntries = Array.isArray(reply.entries) ? reply.entries : [];
  const problems = Array.isArray(reply.problems)
    ? reply.problems.filter((item): item is string => typeof item === "string")
    : [];
  const entries: UiEntry[] = [];
  for (const raw of rawEntries) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const item = raw as Partial<UiEntry>;
    entries.push({
      capability: typeof item.capability === "string" ? item.capability : "",
      slot: typeof item.slot === "string" ? item.slot : "",
      id: typeof item.id === "string" ? item.id : "",
      ...(typeof item.priority === "number" ? { priority: item.priority } : {}),
      ...(typeof item.order === "number" ? { order: item.order } : {}),
      ...(typeof item.title === "string" ? { title: item.title } : {}),
      ...(typeof item.script === "string" ? { script: item.script } : {}),
      ...(typeof item.provider === "string" ? { provider: item.provider } : {}),
    });
  }

  const plan = planUiPlugins({
    entries,
    installed: new Map([...installed].map(([capability, record]) => [capability, record.signature])),
    failed,
    force,
  });
  for (const capability of plan.remove) {
    remove(capability);
    failed.delete(capability);
  }
  for (const rejection of plan.rejections) {
    const capability = rejection.entry.capability || "(unknown)";
    failed.set(rejection.entry.capability, { signature: rejection.signature, message: rejection.message });
    problems.push(`${capability}: ${rejection.message}`);
  }
  for (const entry of plan.install) {
    const signature = signatureOf(entry);
    const problem = await install(entry, signature);
    if (problem !== null) {
      failed.set(entry.capability, { signature, message: problem });
      problems.push(`${entry.capability}: ${problem}`);
    }
  }
  const uniqueProblems = [...new Set(problems)];
  const failures: UiPluginFailure[] = [...failed.entries()].map(([capability, item]) => ({
    capability,
    message: item.message,
    signature: item.signature,
    active: installed.has(capability),
  }));
  publish({
    entries,
    problems: uniqueProblems,
    failures,
    installed: [...installed.keys()].sort(),
  });
}

export function syncUiPlugins(options: { force?: boolean } = {}): Promise<void> {
  const force = options.force === true;
  if (inFlight !== null) {
    queued = true;
    queuedForce = queuedForce || force;
    return inFlight;
  }
  inFlight = (async () => {
    try {
      let first = true;
      let currentForce = force;
      do {
        queued = false;
        const runForce = first ? currentForce : queuedForce;
        currentForce = queuedForce;
        queuedForce = false;
        first = false;
        await runSync(runForce);
      } while (queued);
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function retryUiPlugins(): Promise<void> {
  return syncUiPlugins({ force: true });
}
