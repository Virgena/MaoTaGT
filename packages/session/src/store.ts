/// The public face of a session document: the schema version and id shape, the
/// shapes a document and its listing use, and the operations that read and
/// write one. The file-level details live in `document.ts`, the cross-process
/// lock in `lock.ts`, and the listing index in `index-file.ts`; this module
/// re-exports the names callers have always reached for from here.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CallError } from "@maota/plugin-kit";

import { isPlanEvent, isRetryEvent, validateTodos, viewOf, type RetryEvent, type SessionEvent, type TodosSnapshotEvent, type TodosView } from "./plan.ts";
import {
  compactionRecordOf,
  compactionsOf,
  historyDir,
  removeHistoryDir,
  writeArchiveFile,
  writeArtifactFile,
  type ArtifactRef,
  type CompactionRecord,
} from "./compaction.ts";
import {
  SCHEMA_VERSION,
  THINKING_LEVELS,
  EXECUTION_MODES,
  assertId,
  assertParent,
  encodeDir,
  executionOf,
  pathOf,
  modelRouteOf,
  projectMessages,
  readFileAt,
  sameCwd,
  thinkingOf,
  trimCwd,
  type Limits,
  type SessionFile,
  type SessionMessage,
  type SessionSummary,
} from "./document.ts";
import { withLock } from "./lock.ts";
import { assertOwnership, dropIndex, readIndex, rebuildIndex, summaryOf, upsertIndex } from "./index-file.ts";

export {
  SCHEMA_VERSION,
  SESSION_ID,
  DEFAULT_DIRNAME,
  DEFAULT_MAX_EVENTS,
  THINKING_LEVELS,
  EXECUTION_MODES,
  messageSource,
  projectMessages,
  setWarner,
  defaultMaxPath,
  defaultRoot,
  trimCwd,
  encodeDir,
  sameCwd,
} from "./document.ts";

export type {
  SkillCatalogSource,
  MessageSource,
  SessionMessage,
  SessionFile,
  SessionParent,
  SessionSummary,
  Limits,
  ThinkingLevel,
  ExecutionMode,
  Warner,
  thinkingOf,
  executionOf,
} from "./document.ts";
export type {
  CompactSource,
  ArtifactRef,
  ArchiveRef,
  CompactionRecord,
  CompactionTrigger,
  CompactionKind,
  CompactionStatus,
} from "./compaction.ts";

export { serially, pendingWrites } from "./lock.ts";

export function load(
  root: string,
  id: unknown,
  cwd: unknown,
  limits: Limits,
  now = new Date().toISOString(),
): SessionFile {
  const safeId = assertId(id);
  const workdir = typeof cwd === "string" ? cwd : "";
  let found = readFileAt(pathOf(root, safeId, workdir, limits));
  if (found === null && trimCwd(workdir) !== "") found = adoptLegacy(root, safeId, workdir, limits, now);
  assertOwnership(found, safeId, workdir);
  if (!found) {
    return {
      schema_version: SCHEMA_VERSION,
      id: safeId,
      cwd: trimCwd(workdir),
      title: "",
      created_at: now,
      updated_at: now,
      messages: [],
      timeline: [],
      events: [],
      compactions: [],
      parent: null,
      model_route: null,
      thinking: "off",
      execution: "interactive",
      dangling: false,
    };
  }
  return { ...found, dangling: found.messages.at(-1)?.role === "user", timeline: timelineOf(found) };
}

/// The chat page keeps the whole conversation visible after a compaction, while
/// the model only reads the folded form. Each committed summary archived the
/// messages it folded, so stitching those archives back together puts the full
/// transcript in order with a marker where each fold happened.
function archiveMessages(path: string): SessionMessage[] | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const out: SessionMessage[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      out.push(...projectMessages([parsed], false));
    } catch {
      return null;
    }
  }
  return out;
}

function timelineOf(file: SessionFile): SessionMessage[] {
  const summaries = file.compactions.filter(
    (record) => record.kind === "summary" && record.status === "committed" && record.archive !== undefined,
  );
  if (summaries.length === 0) return file.messages;
  const timeline: SessionMessage[] = [];
  for (const record of summaries) {
    const archived = archiveMessages(record.archive!.path);
    if (archived !== null) {
      for (const message of archived) {
        if (message.source?.kind === "compact" || message.role === "system") continue;
        timeline.push(message);
      }
    }
    const saved = Math.max(0, record.chars_before - record.chars_after);
    timeline.push({
      role: "user",
      name: "compact",
      source: {
        kind: "compact",
        id: record.id,
        folded: record.folded,
        trigger: record.trigger,
        ...(saved > 0 ? { saved_chars: saved } : {}),
      },
    });
  }
  for (const message of file.messages) {
    if (message.source?.kind === "compact" || message.role === "system") continue;
    timeline.push(message);
  }
  return timeline;
}

export interface SaveInput {
  id: unknown;
  cwd: unknown;
  title?: unknown;
  messages: unknown;
  compactions?: unknown;
  parent?: unknown;
  model_route?: unknown;
  thinking?: unknown;
  execution?: unknown;
}

/// A document keeps the events that built its plan, which without a ceiling
/// means every write of the same plan stays in the file forever. Past the
/// ceiling the older ones are folded into one snapshot that still projects the
/// last list written, while the newest ones stay as they were. A retry event
/// carries no plan, so it is never folded into the snapshot: the newest ones
/// are kept as the trail a crash report reads.
function foldEvents(file: SessionFile, max: number): SessionFile {
  const ceiling = Math.max(2, max);
  if (file.events.length <= ceiling) return file;
  const plan = file.events.filter(isPlanEvent);
  const last = plan.at(-1);
  const snapshot: TodosSnapshotEvent = {
    kind: "todos.snapshot",
    at: last?.at ?? file.updated_at,
    todos: last?.todos ?? [],
  };
  return {
    ...file,
    events: [
      snapshot,
      ...plan.slice(-(ceiling - 1)),
      ...file.events.filter(isRetryEvent).slice(-(ceiling - 1)),
    ],
  };
}

function writeDocument(path: string, dir: string, id: string, file: SessionFile, limits: Limits): SessionFile {
  const folded = foldEvents(file, limits.max_events);
  const body = JSON.stringify(folded);
  if (Buffer.byteLength(body, "utf8") > limits.max_bytes) {
    throw new CallError(-32602, `session ${id} is over the ${limits.max_bytes} byte cap; start a new session`);
  }
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${id}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, body, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  return folded;
}

export function save(root: string, input: SaveInput, limits: Limits, now = new Date().toISOString()): SessionFile {
  const id = assertId(input.id);
  const workdir = typeof input.cwd === "string" ? input.cwd : "";
  if (trimCwd(workdir) !== "") adoptLegacy(root, id, workdir, limits, now);
  const path = pathOf(root, id, workdir, limits);
  const written = withLock(path, () => {
    const found = readFileAt(path);
    assertOwnership(found, id, workdir);

    const messages = projectMessages(input.messages, true);
    const requestedThinking = input.thinking === undefined ? undefined : thinkingOf(input.thinking);
    if (input.thinking !== undefined && requestedThinking === null) {
      throw new CallError(-32602, `thinking must be one of ${THINKING_LEVELS.join(", ")}`);
    }
    const requestedExecution = input.execution === undefined ? undefined : executionOf(input.execution);
    if (input.execution !== undefined && requestedExecution === null) {
      throw new CallError(-32602, `execution must be one of ${EXECUTION_MODES.join(", ")}`);
    }
    const compactions = input.compactions === undefined
      ? (found?.compactions ?? [])
      : (compactionsOf(input.compactions, true) ?? []);
    const file: SessionFile = {
      schema_version: SCHEMA_VERSION,
      id,
      cwd: trimCwd(workdir),
      title: typeof input.title === "string" && input.title !== "" ? input.title : (found?.title ?? ""),
      created_at: found?.created_at ?? now,
      updated_at: now,
      messages,
      events: found?.events ?? [],
      compactions,
      parent: assertParent(input.parent) ?? found?.parent ?? null,
      model_route: modelRouteOf(input.model_route) ?? found?.model_route ?? null,
      thinking: requestedThinking ?? found?.thinking ?? "off",
      execution: requestedExecution ?? found?.execution ?? "interactive",
      dangling: messages.at(-1)?.role === "user",
    };

    return writeDocument(path, join(root, encodeDir(workdir)), id, file, limits);
  });
  upsertIndex(root, summaryOf(written));
  return written;
}

function rebaseHistory(path: string, from: string, to: string): string {
  if (from === to || !path.startsWith(from)) return path;
  const rest = path.slice(from.length).replace(/^[\\/]+/, "");
  return join(to, rest);
}

function rewriteMoved(file: SessionFile, to: string, fromHistory: string, toHistory: string): SessionFile {
  return {
    ...file,
    schema_version: SCHEMA_VERSION,
    cwd: trimCwd(to),
    ...(file.parent === null ? {} : { parent: { ...file.parent, cwd: trimCwd(to) } }),
    compactions: file.compactions.map((record) => ({
      ...record,
      artifacts: record.artifacts.map((artifact) => ({
        ...artifact,
        path: rebaseHistory(artifact.path, fromHistory, toHistory),
      })),
      ...(record.archive === undefined
        ? {}
        : { archive: { ...record.archive, path: rebaseHistory(record.archive.path, fromHistory, toHistory) } }),
    })),
  };
}

function legacyChildren(root: string, parentId: string, cwd: string): string[] {
  let names: string[];
  try {
    names = readdirSync(join(root, encodeDir(cwd)));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    const found = readFileAt(join(root, encodeDir(cwd), name));
    if (found === null || found.parent === null) continue;
    if (found.parent.id === parentId && sameCwd(found.parent.cwd, cwd)) out.push(found.id);
  }
  return out;
}

function rehomeTree(
  root: string,
  id: string,
  from: string,
  to: string,
  limits: Limits,
  now: string,
  visited: Set<string>,
): SessionFile {
  if (visited.has(id)) throw new CallError(-32602, `session ${id} is its own ancestor`);
  visited.add(id);
  const fromPath = pathOf(root, id, from, limits);
  const toPath = pathOf(root, id, to, limits);
  const fromHistory = historyDir(root, encodeDir(from), id);
  const toHistory = historyDir(root, encodeDir(to), id);
  const moved = withLock(fromPath, () => {
    const found = readFileAt(fromPath);
    if (found === null) throw new CallError(-32602, `no session ${id} in ${JSON.stringify(from)} to move`);
    if (!sameCwd(String(found.cwd ?? ""), from)) {
      throw new CallError(
        -32602,
        `session ${id} belongs to ${JSON.stringify(found.cwd)}, not ${JSON.stringify(from)}; pick another id`,
      );
    }
    if (existsSync(toPath)) {
      throw new CallError(-32602, `session ${id} already exists in ${JSON.stringify(to)}; pick another id`);
    }
    const rewritten = rewriteMoved(found, to, fromHistory, toHistory);
    mkdirSync(join(root, encodeDir(to)), { recursive: true });
    if (fromHistory !== toHistory && existsSync(fromHistory) && !existsSync(toHistory)) {
      renameSync(fromHistory, toHistory);
    }
    writeDocument(toPath, join(root, encodeDir(to)), id, rewritten, limits);
    rmSync(fromPath, { force: true });
    return rewritten;
  });
  for (const child of legacyChildren(root, id, from)) {
    const movedChild = rehomeTree(root, child, from, to, limits, now, visited);
    dropIndex(root, child, from);
    upsertIndex(root, summaryOf(movedChild));
  }
  return moved;
}

/// Moves one session (and the subagent sessions under it) from one working
/// directory to another, rewriting the working directory and any history paths
/// the move invalidated. A session that predates workspaces has `cwd: ""`;
/// opening it under the default project adopts it once instead of hiding it.
export function rehome(
  root: string,
  id: unknown,
  fromCwd: unknown,
  toCwd: unknown,
  limits: Limits,
  now = new Date().toISOString(),
): SessionFile {
  const safeId = assertId(id);
  const from = typeof fromCwd === "string" ? fromCwd : "";
  const to = typeof toCwd === "string" ? toCwd : "";
  if (trimCwd(to) === "") throw new CallError(-32602, "the target working directory must not be empty");
  if (sameCwd(from, to)) return load(root, safeId, to, limits, now);
  const moved = rehomeTree(root, safeId, from, to, limits, now, new Set());
  dropIndex(root, safeId, from);
  upsertIndex(root, summaryOf(moved));
  return moved;
}

/// A stored session with no working directory is adopted by the first real one
/// that opens or writes it. Returns the moved document, or null when there is
/// nothing legacy to adopt or the target already holds a session.
export function adoptLegacy(
  root: string,
  id: unknown,
  cwd: unknown,
  limits: Limits,
  now = new Date().toISOString(),
): SessionFile | null {
  const safeId = assertId(id);
  const target = typeof cwd === "string" ? cwd : "";
  if (trimCwd(target) === "") return null;
  const targetPath = pathOf(root, safeId, target, limits);
  if (existsSync(targetPath)) return null;
  const legacyPath = pathOf(root, safeId, "", limits);
  if (!existsSync(legacyPath)) return null;
  const legacy = readFileAt(legacyPath);
  if (legacy === null || !sameCwd(String(legacy.cwd ?? ""), "")) return null;
  return rehome(root, safeId, "", target, limits, now);
}

export interface SaveArtifactInput {
  id: unknown;
  cwd: unknown;
  name: unknown;
  content: unknown;
}

export function saveArtifact(root: string, input: SaveArtifactInput): ArtifactRef {
  const id = assertId(input.id);
  const workdir = typeof input.cwd === "string" ? input.cwd : "";
  if (typeof input.content !== "string") {
    throw new CallError(-32602, "artifact content must be a string");
  }
  const name = typeof input.name === "string" && input.name !== "" ? input.name : "artifact";
  return writeArtifactFile(historyDir(root, encodeDir(workdir), id), name, input.content);
}

export interface CommitCompactionInput {
  id: unknown;
  cwd: unknown;
  title?: unknown;
  messages: unknown;
  parent?: unknown;
  record: unknown;
  archive?: { messages: unknown };
}

export function commitCompaction(
  root: string,
  input: CommitCompactionInput,
  limits: Limits,
  now = new Date().toISOString(),
): SessionFile {
  const id = assertId(input.id);
  const workdir = typeof input.cwd === "string" ? input.cwd : "";
  if (trimCwd(workdir) !== "") adoptLegacy(root, id, workdir, limits, now);
  const path = pathOf(root, id, workdir, limits);
  const requested = compactionRecordOf(input.record, true) as CompactionRecord;
  const archiveMessages = input.archive === undefined
    ? null
    : projectMessages(input.archive.messages, true);
  const written = withLock(path, () => {
    const found = readFileAt(path);
    assertOwnership(found, id, workdir);
    const messages = projectMessages(input.messages, true);
    const dir = historyDir(root, encodeDir(workdir), id);
    const archive = archiveMessages === null || archiveMessages.length === 0
      ? requested.archive
      : writeArchiveFile(
          dir,
          requested.id,
          archiveMessages.map((message) => JSON.stringify(message)).join("\n") + "\n",
          archiveMessages.length,
        );
    const record: CompactionRecord = {
      ...requested,
      ...(archive === undefined ? {} : { archive }),
    };
    const file: SessionFile = {
      schema_version: SCHEMA_VERSION,
      id,
      cwd: trimCwd(workdir),
      title: typeof input.title === "string" && input.title !== "" ? input.title : (found?.title ?? ""),
      created_at: found?.created_at ?? now,
      updated_at: record.at,
      messages,
      events: found?.events ?? [],
      compactions: [...(found?.compactions ?? []), record],
      parent: assertParent(input.parent) ?? found?.parent ?? null,
      model_route: found?.model_route ?? null,
      thinking: found?.thinking ?? "off",
      execution: found?.execution ?? "interactive",
      dangling: messages.at(-1)?.role === "user",
    };
    return writeDocument(path, join(root, encodeDir(workdir)), id, file, limits);
  });
  upsertIndex(root, summaryOf(written));
  return written;
}
export function write(root: string, id: unknown, cwd: unknown, file: SessionFile, limits: Limits): SessionFile {
  const safeId = assertId(id);
  const workdir = typeof cwd === "string" ? cwd : "";
  if (trimCwd(workdir) !== "") adoptLegacy(root, safeId, workdir, limits);
  const path = pathOf(root, safeId, workdir, limits);
  const written = withLock(path, () => {
    assertOwnership(readFileAt(path), safeId, workdir);
    return writeDocument(path, join(root, encodeDir(workdir)), safeId, file, limits);
  });
  upsertIndex(root, summaryOf(written));
  return written;
}

export function setThinking(
  root: string,
  input: { id: unknown; cwd: unknown; thinking: unknown },
  limits: Limits,
  now = new Date().toISOString(),
): SessionFile {
  const thinking = thinkingOf(input.thinking);
  if (thinking === null) {
    throw new CallError(-32602, `thinking must be one of ${THINKING_LEVELS.join(", ")}`);
  }
  const found = load(root, input.id, input.cwd, limits, now);
  if (found.thinking === thinking) return found;
  return write(root, input.id, input.cwd, { ...found, updated_at: now, thinking }, limits);
}

export function setExecution(
  root: string,
  input: { id: unknown; cwd: unknown; execution: unknown },
  limits: Limits,
  now = new Date().toISOString(),
): SessionFile {
  const execution = executionOf(input.execution);
  if (execution === null) {
    throw new CallError(-32602, `execution must be one of ${EXECUTION_MODES.join(", ")}`);
  }
  const found = load(root, input.id, input.cwd, limits, now);
  if (found.execution === execution) return found;
  return write(root, input.id, input.cwd, { ...found, updated_at: now, execution }, limits);
}

export function todosOf(
  root: string,
  id: unknown,
  cwd: unknown,
  limits: Limits,
  now = new Date().toISOString(),
): TodosView {
  return viewOf(load(root, id, cwd, limits, now).events);
}

export function appendTodos(
  root: string,
  input: { id: unknown; cwd: unknown; todos: unknown },
  limits: Limits,
  now = new Date().toISOString(),
): TodosView {
  const todos = validateTodos(input.todos);
  const found = load(root, input.id, input.cwd, limits, now);
  const written: SessionFile = {
    ...found,
    schema_version: SCHEMA_VERSION,
    updated_at: now,
    events: [...found.events, { kind: "todos.write", at: now, todos }],
  };
  const stored = write(root, input.id, input.cwd, written, limits);
  return viewOf(stored.events);
}

export function appendEvent(
  root: string,
  input: { id: unknown; cwd: unknown; event: RetryEvent },
  limits: Limits,
): RetryEvent {
  const found = load(root, input.id, input.cwd, limits);
  const written: SessionFile = {
    ...found,
    schema_version: SCHEMA_VERSION,
    updated_at: input.event.at,
    events: [...found.events, input.event],
  };
  write(root, input.id, input.cwd, written, limits);
  return input.event;
}

/// The durable trail a post-mortem reads: the plan events projected as before,
/// plus the request replacements in the order they were scheduled.
export function eventsOf(
  root: string,
  id: unknown,
  cwd: unknown,
  limits: Limits,
): { events: SessionEvent[]; retries: RetryEvent[]; todos: TodosView } {
  const events = load(root, id, cwd, limits).events;
  return { events, retries: events.filter(isRetryEvent), todos: viewOf(events) };
}

export function remove(root: string, id: unknown, cwd: unknown, limits: Limits): boolean {
  const safeId = assertId(id);
  const workdir = typeof cwd === "string" ? cwd : "";
  if (trimCwd(workdir) !== "") adoptLegacy(root, safeId, workdir, limits);
  const path = pathOf(root, safeId, workdir, limits);
  const removed = withLock(path, () => {
    assertOwnership(readFileAt(path), safeId, workdir);
    try {
      rmSync(path);
      return true;
    } catch {
      return false;
    }
  });
  if (removed) {
    dropIndex(root, safeId, workdir);
    removeHistoryDir(historyDir(root, encodeDir(workdir), safeId));
  }
  return removed;
}

export function list(root: string): SessionSummary[] {
  const found = readIndex(root) ?? rebuildIndex(root);
  return [...found].sort((left, right) => right.updated_at.localeCompare(left.updated_at));
}

/// The subagents one session spawned, in the order they were created. They sit
/// in the parent's own folder, because a child is handed the parent's working
/// directory and never writes outside it.
const ADOPTION_LIMITS: Limits = {
  max_bytes: Number.MAX_SAFE_INTEGER,
  max_path: Number.MAX_SAFE_INTEGER,
  max_events: Number.MAX_SAFE_INTEGER,
};

export function childrenOf(root: string, id: unknown, cwd: unknown, limits?: Limits): SessionSummary[] {
  const safeId = assertId(id);
  const workdir = typeof cwd === "string" ? cwd : "";
  if (trimCwd(workdir) !== "") adoptLegacy(root, safeId, workdir, limits ?? ADOPTION_LIMITS);
  const dir = join(root, encodeDir(workdir));
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return [];
  }
  const found: SessionSummary[] = [];
  for (const file of files) {
    if (!file.endsWith(".json") || file.startsWith(".")) continue;
    const parsed = readFileAt(join(dir, file));
    if (parsed === null || parsed.parent === null || parsed.parent.id !== safeId) continue;
    found.push({
      id: String(parsed.id),
      cwd: String(parsed.cwd ?? ""),
      title: String(parsed.title ?? ""),
      created_at: String(parsed.created_at ?? ""),
      updated_at: String(parsed.updated_at ?? ""),
      parent: parsed.parent,
    });
  }
  return found.sort(
    (left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id),
  );
}
