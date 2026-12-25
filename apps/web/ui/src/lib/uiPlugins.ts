/// Loads the interface contributions plugins registered on the host (`ui.*`
/// capabilities registered with the web plugin). Each entry carries a client
/// module whose default export mounts the widget into a slot; a module that
/// cannot load or mount is reported and its slot keeps the official occupant.

import { call } from "./rpc.ts";
import { registerContribution, type MountFn, type SlotName } from "./slots.tsx";

export interface UiEntry {
  capability: string;
  slot: string;
  id: string;
  priority?: number;
  order?: number;
  title?: string;
  provider?: string;
  script?: string;
}

const KNOWN_SLOTS = new Set<string>(["composer.card", "composer.tools", "composer.actions"]);

interface Installed {
  dispose: () => void;
}

const installed = new Map<string, Installed>();
const signatures = new Map<string, string>();
let inFlight: Promise<void> | null = null;
let queued = false;

function signatureOf(entry: UiEntry): string {
  return JSON.stringify([entry.slot, entry.id, entry.priority ?? 0, entry.order ?? 0, entry.script ?? ""]);
}

function remove(capability: string): void {
  const found = installed.get(capability);
  if (found === undefined) return;
  installed.delete(capability);
  signatures.delete(capability);
  try {
    found.dispose();
  } catch {
    // The contribution is gone from the registry either way.
  }
}

async function install(entry: UiEntry): Promise<void> {
  const script = typeof entry.script === "string" ? entry.script : "";
  if (script.trim() === "") return;
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  try {
    const module = (await import(/* @vite-ignore */ url)) as { default?: unknown };
    const mount = module.default;
    if (typeof mount !== "function") {
      console.warn(`MaoTa UI: ${entry.capability} client module has no default mount function`);
      return;
    }
    remove(entry.capability);
    const dispose = registerContribution(entry.slot as SlotName, {
      id: entry.id,
      plugin: entry.capability,
      ...(entry.priority === undefined ? {} : { priority: entry.priority }),
      ...(entry.order === undefined ? {} : { order: entry.order }),
      mount: mount as MountFn,
    });
    installed.set(entry.capability, { dispose });
  } catch (error) {
    console.warn(
      `MaoTa UI: ${entry.capability} failed to load and its slot falls back to the official occupant: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function sync(): Promise<void> {
  let entries: UiEntry[];
  try {
    const reply = await call<{ entries?: unknown }>("ui.list");
    entries = Array.isArray(reply.entries) ? (reply.entries as UiEntry[]) : [];
  } catch {
    return;
  }
  const listed = entries.filter(
    (entry) =>
      typeof entry?.capability === "string" &&
      entry.capability !== "" &&
      typeof entry.id === "string" &&
      entry.id !== "" &&
      typeof entry.slot === "string" &&
      KNOWN_SLOTS.has(entry.slot),
  );
  const live = new Set(listed.map((entry) => entry.capability));
  for (const capability of [...installed.keys()]) {
    if (!live.has(capability)) remove(capability);
  }
  for (const capability of [...signatures.keys()]) {
    if (!live.has(capability)) signatures.delete(capability);
  }
  for (const entry of listed) {
    const signature = signatureOf(entry);
    if (signatures.get(entry.capability) === signature) continue;
    signatures.set(entry.capability, signature);
    await install(entry);
  }
}

/// Reads the host list and brings the page in line with it. Overlapping calls
/// collapse into one rerun so the last list always wins.
export function syncUiPlugins(): Promise<void> {
  if (inFlight !== null) {
    queued = true;
    return inFlight;
  }
  inFlight = (async () => {
    try {
      do {
        queued = false;
        await sync();
      } while (queued);
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
