import { isWebSlot } from "../../../src/slots.ts";

export interface UiEntryLike {
  capability: string;
  slot: string;
  id: string;
  priority?: number;
  order?: number;
  title?: string;
  script?: string;
  provider?: string;
}

export interface UiPlanFailure {
  signature: string;
  message: string;
}

export interface UiPlanInput {
  entries: readonly UiEntryLike[];
  installed: ReadonlyMap<string, string>;
  failed: ReadonlyMap<string, UiPlanFailure>;
  force: boolean;
}

export interface UiPlanRejection {
  entry: UiEntryLike;
  signature: string;
  message: string;
}

export interface UiPlan {
  remove: string[];
  install: UiEntryLike[];
  rejections: UiPlanRejection[];
}

export function signatureOf(entry: UiEntryLike): string {
  return JSON.stringify([entry.slot, entry.id, entry.priority ?? 0, entry.order ?? 0, entry.script ?? ""]);
}

const ABSOLUTE = /^(?:data|https?|blob):/i;

export function scriptImportProblem(script: string): string | null {
  const staticImport = /(?:^|[\n;])\s*(?:import|export)\s+(?:[^"'`()]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of script.matchAll(staticImport)) {
    return `client script must be self-contained; static import of ${JSON.stringify(match[1] ?? "")} is not supported`;
  }
  const dynamicImport = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of script.matchAll(dynamicImport)) {
    const specifier = match[1] ?? "";
    if (!ABSOLUTE.test(specifier)) {
      return `client script cannot dynamically import ${JSON.stringify(specifier)}; use data:, http(s): or blob: URLs`;
    }
  }
  return null;
}

export function planUiPlugins(input: UiPlanInput): UiPlan {
  const listed = new Map<string, UiEntryLike>();
  const rejections: UiPlanRejection[] = [];
  for (const entry of input.entries) {
    if (
      typeof entry?.capability !== "string" ||
      entry.capability === "" ||
      typeof entry.id !== "string" ||
      entry.id === "" ||
      typeof entry.slot !== "string" ||
      entry.slot === ""
    ) {
      rejections.push({
        entry,
        signature: signatureOf(entry),
        message: "a contribution needs capability, id and slot",
      });
      continue;
    }
    if (!isWebSlot(entry.slot)) {
      rejections.push({
        entry,
        signature: signatureOf(entry),
        message: `unknown slot ${JSON.stringify(entry.slot)}`,
      });
      continue;
    }
    listed.set(entry.capability, entry);
  }

  const remove: string[] = [];
  for (const capability of input.installed.keys()) {
    const entry = listed.get(capability);
    if (entry === undefined || (entry.script ?? "").trim() === "") remove.push(capability);
  }

  const install: UiEntryLike[] = [];
  for (const [capability, entry] of listed) {
    const script = (entry.script ?? "").trim();
    if (script === "") continue;
    const signature = signatureOf(entry);
    const problem = scriptImportProblem(script);
    if (problem !== null) {
      rejections.push({ entry, signature, message: problem });
      continue;
    }
    if (input.installed.get(capability) === signature) continue;
    const failure = input.failed.get(capability);
    if (failure !== undefined && failure.signature === signature && !input.force) continue;
    install.push(entry);
  }
  return { remove, install, rejections };
}
