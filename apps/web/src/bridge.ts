import { randomUUID } from "node:crypto";

import { CallError, type Channel, type InboundStream } from "@maota/plugin-kit";
import { renderSkillContent, type SkillDefinition } from "@maota/skill";

import { defaultProjectDir } from "./dirs.ts";
import type {
  BridgeFacts,
  GitStatusView,
  GitWorktreeView,
  HostEvent,
  HostFailure,
  SessionFile,
  SettingsView,
  SubagentRef,
  WorkspaceView,
} from "./protocol.ts";

interface LoopEvent {
  type?: string;
  text?: string;
  step?: number;
  tool?: string;
  id?: string;
  args?: unknown;
  ok?: boolean;
  output?: unknown;
  steps?: number;
  reason?: string;
  output_tokens?: number;
  duration_ms?: number;
  failure?: HostFailure;
}

interface Turn {
  session_id: string;
  abort: AbortController;
  stream: InboundStream | null;
  cancelled: boolean;
}

export interface Bridge {
  facts(): Promise<BridgeFacts>;
  handle(method: string, params: Record<string, unknown>): Promise<unknown>;
  onEvent(listener: (event: HostEvent) => void): () => void;
  open(): Promise<void>;
  close(): void;
}

/// A person typing `/name` (or picking a skill from the web menu) names a
/// skill directly. The skill's body replaces the token before the turn is
/// sent, the same block the model tool returns, so a conditional skill can
/// still be invoked by hand and a skill that is closed to the user is left
/// exactly as typed.
export async function expandUserSkills(channel: Channel, input: string, cwd: string): Promise<string> {
  const pattern = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=$|[\s.,;:!?])/g;
  const names = new Set<string>();
  for (const match of input.matchAll(pattern)) {
    const name = match[2];
    if (name !== undefined) names.add(name);
  }
  if (names.size === 0) return input;
  let listed: unknown;
  try {
    listed = await channel.call("skill", "list", { cwd, touched: [], explicit: true });
  } catch {
    return input;
  }
  const skills = Array.isArray((listed as { skills?: unknown } | null)?.skills)
    ? ((listed as { skills: Array<{ name?: unknown; invocation?: { userInvocable?: unknown } }> }).skills)
    : [];
  const blocks = new Map<string, string>();
  for (const name of names) {
    const summary = skills.find((skill) => skill.name === name);
    if (summary === undefined || summary.invocation?.userInvocable !== true) continue;
    try {
      const reply = (await channel.call("skill", "load", {
        name,
        cwd,
        touched: [],
        explicit: true,
      })) as { skill?: Partial<SkillDefinition> & { content?: unknown } } | null;
      const skill = reply?.skill;
      if (skill === null || skill === undefined || typeof skill.content !== "string") continue;
      if (typeof skill.name !== "string" || typeof skill.description !== "string" || typeof skill.source !== "string") {
        continue;
      }
      blocks.set(
        name,
        renderSkillContent({
          name: skill.name,
          description: skill.description,
          source: skill.source,
          provider: typeof skill.provider === "string" ? skill.provider : "",
          invocation: skill.invocation ?? { modelInvocable: true, userInvocable: true },
          active: true,
          content: skill.content,
          ...(skill.resourceBase === undefined ? {} : { resourceBase: skill.resourceBase }),
        }),
      );
    } catch {
      // The token stays as typed, so the message is still sent as written.
    }
  }
  if (blocks.size === 0) return input;
  return input.replace(pattern, (whole, lead: string, name: string) => {
    const block = blocks.get(name);
    if (block === undefined) return whole;
    return `${lead}${block}`;
  });
}

export function createBridge(channel: Channel, capabilities: Record<string, unknown>): Bridge {
  const turns = new Map<string, Turn>();
  const live = new Map<string, HostEvent[]>();
  const listeners = new Set<(event: HostEvent) => void>();
  let subscription: string | null = null;

  const emit = (event: HostEvent): void => {
    const turnId = event.turn_id;
    if (turnId !== undefined && turnId !== "") {
      if (event.event === "turn.start") {
        live.set(turnId, [event]);
      } else if (event.event === "turn.done" || event.event === "turn.cancelled" || event.event === "turn.error") {
        live.delete(turnId);
      } else {
        const history = live.get(turnId);
        if (history !== undefined) history.push(event);
      }
    }
    for (const listener of listeners) listener(event);
  };

  /// The capability table belongs to the wiring, which is filled at start.
  /// Replacing its contents in place keeps the page's `app.info` view current
  /// when a plugin is hot-unloaded or hot-enabled.
  const applyCapabilities = (next: unknown): void => {
    if (typeof next !== "object" || next === null || Array.isArray(next)) return;
    const source = next as Record<string, unknown>;
    for (const key of Object.keys(capabilities)) delete capabilities[key];
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === "object" && value !== null && typeof (value as { plugin?: unknown }).plugin === "string") {
        capabilities[key] = value;
      }
    }
  };

  /// The two permission topics become the two events the page understands. A
  /// page that missed one rebuilds from `permission.pending`, so a lost event
  /// only costs a repaint.
  function forwardPermission(topic: string, payload: unknown): HostEvent | null {
    const event = (payload ?? {}) as {
      id?: unknown;
      session_id?: unknown;
      tool?: unknown;
      call_id?: unknown;
      reason?: unknown;
      outcome?: unknown;
      subagent?: unknown;
    };
    const request_id = String(event.id ?? "");
    if (request_id === "") return null;
    if (topic === "permission.requested") {
      return {
        event: "permission.request",
        request_id,
        session_id: String(event.session_id ?? ""),
        tool: String(event.tool ?? ""),
        ...(event.call_id === undefined ? {} : { call_id: String(event.call_id) }),
        ...(event.reason === undefined ? {} : { reason: String(event.reason) }),
        ...(event.subagent === undefined ? {} : { subagent: event.subagent as SubagentRef }),
      };
    }
    if (topic === "permission.settled") {
      return { event: "permission.settled", request_id, outcome: String(event.outcome ?? "") };
    }
    return null;
  }

  /// A subagent has no turn of its own: its events belong to the turn running
  /// its parent session, which is the only turn the page keys anything by. An
  /// event that arrives with no such turn is dropped, and nothing breaks: the
  /// answer itself still comes back as the result of the `task` call.
  function forwardSubagent(topic: string, payload: unknown): HostEvent | null {
    const event = (payload ?? {}) as Record<string, unknown>;
    const parent = typeof event.parent_session_id === "string" ? event.parent_session_id : "";
    const turnId = parent === "" ? null : turnIdOf(parent);
    if (turnId === null) return null;
    return {
      event: `subagent.${topic.slice("agent.subagent.".length)}`,
      turn_id: turnId,
      subagent_id: typeof event.subagent_id === "string" ? event.subagent_id : "",
      parent_call_id: typeof event.parent_call_id === "string" ? event.parent_call_id : "",
      type: typeof event.type === "string" ? event.type : "",
      description: typeof event.description === "string" ? event.description : "",
      ...(typeof event.id === "string" ? { id: event.id } : {}),
      ...(typeof event.tool === "string" ? { tool: event.tool } : {}),
      ...(event.args === undefined ? {} : { args: event.args }),
      ...(typeof event.ok === "boolean" ? { ok: event.ok } : {}),
      ...(event.output === undefined ? {} : { output: event.output }),
      ...(typeof event.step === "number" ? { step: event.step } : {}),
      ...(typeof event.steps === "number" ? { steps: event.steps } : {}),
      ...(typeof event.reason === "string" ? { reason: event.reason } : {}),
    };
  }

  /// One aggregate row: a crashed host degrades every plugin at once, and the page says so once.
  function forwardHost(payload: unknown): HostEvent {
    const event = (payload ?? {}) as Record<string, unknown>;
    return {
      event: "host.status",
      host_state: typeof event.state === "string" ? event.state : "ready",
      host_ready: typeof event.ready === "number" ? event.ready : 0,
      host_total: typeof event.total === "number" ? event.total : 0,
      ...(typeof event.plugin === "string" ? { host_plugin: event.plugin } : {}),
    };
  }

  function forwardCompact(topic: string, payload: unknown): HostEvent {    const event = (payload ?? {}) as Record<string, unknown>;
    return {
      event: "compact." + topic.slice("agent.compact.".length),
      session_id: typeof event.session_id === "string" ? event.session_id : "",
      trigger: typeof event.trigger === "string" ? event.trigger : "",
      folded: typeof event.folded === "number" ? event.folded : 0,
      chars_before: typeof event.chars_before === "number" ? event.chars_before : 0,
      chars_after: typeof event.chars_after === "number" ? event.chars_after : 0,
      ...(typeof event.status === "string" ? { status: event.status } : {}),
      ...(typeof event.error === "string" ? { error: event.error } : {}),
    };
  }

  function cwdOf(params: Record<string, unknown>): string {
    return typeof params.cwd === "string" ? params.cwd : "";
  }

  function sessionOf(params: Record<string, unknown>): string {
    return typeof params.session_id === "string" ? params.session_id : "";
  }

  function busy(sessionId: string): Turn | null {
    for (const turn of turns.values()) if (turn.session_id === sessionId) return turn;
    return null;
  }

  function turnIdOf(sessionId: string): string | null {
    for (const [turnId, turn] of turns) if (turn.session_id === sessionId) return turnId;
    return null;
  }

  function forward(turnId: string, data: unknown): boolean {
    const event = (data ?? {}) as LoopEvent;
    switch (event.type) {
      case "text":
        emit({ event: "text", turn_id: turnId, text: String(event.text ?? "") });
        return false;
      case "reasoning":
        emit({ event: "reasoning", turn_id: turnId, text: String(event.text ?? "") });
        return false;
      case "step":
        emit({ event: "step", turn_id: turnId, step: Number(event.step ?? 0) });
        return false;
      case "tool_call":
        emit({ event: "tool_call", turn_id: turnId, tool: String(event.tool ?? ""), id: String(event.id ?? ""), args: event.args });
        return false;
      case "tool_result":
        emit({
          event: "tool_result",
          turn_id: turnId,
          id: String(event.id ?? ""),
          tool: String(event.tool ?? ""),
          ok: event.ok !== false,
          output: event.output,
        });
        return false;
      case "retract":
        // An attempt that is being replaced is announced rather than silently
        // overwritten, so the page can take back what it already showed.
        emit({ event: "retract", turn_id: turnId, reason: String(event.reason ?? "") });
        return false;
      case "usage":
        emit({
          event: "usage",
          turn_id: turnId,
          output_tokens: typeof event.output_tokens === "number" ? event.output_tokens : 0,
          duration_ms: typeof event.duration_ms === "number" ? event.duration_ms : 0,
        });
        return false;
      case "done":
        emit({
          event: "turn.done",
          turn_id: turnId,
          steps: Number(event.steps ?? 0),
          text: String(event.text ?? ""),
          ...(typeof event.reason === "string" ? { reason: event.reason } : {}),
          ...(event.failure === undefined ? {} : { failure: event.failure }),
        });
        return true;
      default:
        return false;
    }
  }

  async function run(turnId: string, turn: Turn, params: Record<string, unknown>): Promise<void> {
    try {
      const usesRunner = capabilities["agent.runner"] !== undefined;
      const stream = usesRunner
        ? await channel.stream("agent.runner", "send", { ...params, source: { kind: "user" } }, { signal: turn.abort.signal })
        : await channel.stream("agent.loop", "run", params, { signal: turn.abort.signal });
      turn.stream = stream;
      if (turn.cancelled) {
        stream.cancel();
        return;
      }
      for await (const data of stream) {
        if (turn.cancelled) break;
        if (forward(turnId, data)) return;
      }
      if (!turn.cancelled) {
        emit({ event: "turn.error", turn_id: turnId, code: -32603, message: "the agent never sent a closing event; this turn was cut off" });
      }
    } catch (error) {
      if (!turn.cancelled) {
        emit({
          event: "turn.error",
          turn_id: turnId,
          code: error instanceof CallError ? error.code : -32603,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      turns.delete(turnId);
    }
  }

  async function send(params: Record<string, unknown>): Promise<{ turn_id: string }> {
    const session_id = typeof params.session_id === "string" ? params.session_id : "";
    if (session_id === "") throw new CallError(-32602, "chat.send: session_id is required");
    const requested = typeof params.input === "string" ? params.input : "";
    if (requested.trim() === "") throw new CallError(-32602, "chat.send: input is empty");

    const running = busy(session_id);
    if (running) {
      throw new CallError(
        -32602,
        running.cancelled ? `Session ${session_id} is still wrapping up the previous turn; please wait a moment` : `Session ${session_id} already has a running round; stop it first`,
      );
    }

    const cwd = typeof params.cwd === "string" ? params.cwd : "";
    const turn_id = randomUUID();
    const turn: Turn = { session_id, abort: new AbortController(), stream: null, cancelled: false };
    turns.set(turn_id, turn);
    let input: string;
    try {
      input = await expandUserSkills(channel, requested, cwd);
    } catch (error) {
      turns.delete(turn_id);
      throw error;
    }
    emit({ event: "turn.start", turn_id, session_id });
    void run(turn_id, turn, {
      session_id,
      cwd,
      input,
      thinking: typeof params.thinking === "string" && params.thinking !== "" ? params.thinking : "off",
      ...(params.route !== null && typeof params.route === "object" && !Array.isArray(params.route) ? { route: params.route } : {}),
      ...(typeof params.execution === "string" && params.execution !== "" ? { execution: params.execution } : {}),
      ...(params.permission === "ask" || params.permission === "auto" || params.permission === "full"
        ? { permission: params.permission }
        : {}),
      ...(typeof params.max_steps === "number" && Number.isInteger(params.max_steps) && params.max_steps > 0
        ? { max_steps: params.max_steps }
        : {}),
    });
    return { turn_id };
  }

  /// A turn that stopped at its step ceiling already left the note the model
  /// needs in its history, so resuming it adds no new user message.
  async function continueTurn(params: Record<string, unknown>): Promise<{ turn_id: string }> {
    const session_id = typeof params.session_id === "string" ? params.session_id : "";
    if (session_id === "") throw new CallError(-32602, "chat.continue: session_id is required");
    const running = busy(session_id);
    if (running) {
      throw new CallError(
        -32602,
        running.cancelled ? `Session ${session_id} is still wrapping up the previous turn; please wait a moment` : `Session ${session_id} already has a running round; stop it first`,
      );
    }
    const turn_id = randomUUID();
    const turn: Turn = { session_id, abort: new AbortController(), stream: null, cancelled: false };
    turns.set(turn_id, turn);
    emit({ event: "turn.start", turn_id, session_id });
    void run(turn_id, turn, {
      session_id,
      cwd: typeof params.cwd === "string" ? params.cwd : "",
      input: "",
      continue: true,
      thinking: typeof params.thinking === "string" && params.thinking !== "" ? params.thinking : "off",
      ...(params.route !== null && typeof params.route === "object" && !Array.isArray(params.route) ? { route: params.route } : {}),
      ...(typeof params.execution === "string" && params.execution !== "" ? { execution: params.execution } : {}),
      ...(params.permission === "ask" || params.permission === "auto" || params.permission === "full"
        ? { permission: params.permission }
        : {}),
      ...(typeof params.max_steps === "number" && Number.isInteger(params.max_steps) && params.max_steps > 0
        ? { max_steps: params.max_steps }
        : {}),
    });
    return { turn_id };
  }

  function cancel(params: Record<string, unknown>): { cancelled: boolean } {
    const turnId = typeof params.turn_id === "string" ? params.turn_id : "";
    const turn = turns.get(turnId);
    if (!turn) throw new CallError(-32602, `unknown turn_id: ${JSON.stringify(turnId)}`);
    if (!turn.cancelled) {
      turn.cancelled = true;
      turn.abort.abort();
      turn.stream?.cancel();
      emit({ event: "turn.cancelled", turn_id: turnId });
    }
    return { cancelled: true };
  }

  return {
    async facts(): Promise<BridgeFacts> {
      const listed = await channel
        .call("session", "list", {})
        .then((reply) => (reply as { dir?: unknown } | null)?.dir)
        .catch(() => null);
      const agent = await channel
        .call("agent.loop", "info", {})
        .then((reply) => reply as { levels?: string[]; thinking?: unknown } | null)
        .catch(() => null);
      const keyed = await channel
        .call("api", "key", {})
        .then((reply) => (reply as { has_key?: unknown } | null)?.has_key)
        .catch(() => null);
      const models = await channel
        .call("model", "list", {})
        .then((reply) => reply as BridgeFacts["models"])
        .catch(() => null);
      let defaultProject: string | null = null;
      try {
        defaultProject = defaultProjectDir();
      } catch {
        defaultProject = null;
      }
      return {
        sessions_dir: typeof listed === "string" ? listed : null,
        default_project: defaultProject,
        levels: agent?.levels ?? [],
        thinking: (agent?.thinking as BridgeFacts["thinking"]) ?? null,
        has_key: typeof keyed === "boolean" ? keyed : null,
        models,
      };
    },

    async handle(method: string, params: Record<string, unknown>): Promise<unknown> {
      switch (method) {
        case "sessions.list": {
          // The index carries a session's subagents too, each with the call that
          // started it. A sidebar lists conversations, so those are left out here
          // and read per session through `sessions.children`.
          const all = (await channel.call("session", "list", {})) as {
            sessions?: Array<{ parent?: unknown }>;
          } | null;
          return {
            ...(all ?? {}),
            sessions: (all?.sessions ?? []).filter((entry) => entry.parent === undefined || entry.parent === null),
          };
        }
        case "sessions.load":
          return await channel.call("session", "load", {
            id: params.id,
            cwd: typeof params.cwd === "string" ? params.cwd : "",
          });
        case "sessions.children":
          return await channel.call("session", "children", { id: params.id, cwd: cwdOf(params) });
        case "sessions.set_thinking":
          return await channel.call("session", "set_thinking", {
            id: params.id,
            cwd: cwdOf(params),
            thinking: params.thinking,
          });
        case "sessions.set_execution":
          return await channel.call("session", "set_execution", {
            id: params.id,
            cwd: cwdOf(params),
            execution: params.execution,
          });
        case "settings.get":
          return await channel.call("settings", "get", {});
        case "settings.update":
          return await channel.call("settings", "update", {
            patch: params.patch,
            expected_revision: params.expected_revision,
          });
        case "workspace.get":
          return await channel.call("workspace", "get", {});
        case "workspace.register":
          return await channel.call("workspace", "register", {
            path: params.path,
            ...(params.name === undefined ? {} : { name: params.name }),
            expected_revision: params.expected_revision,
          });
        case "workspace.rename":
          return await channel.call("workspace", "rename", {
            path: params.path,
            name: params.name,
            expected_revision: params.expected_revision,
          });
        case "workspace.remove":
          return await channel.call("workspace", "remove", {
            path: params.path,
            expected_revision: params.expected_revision,
          });
        case "workspace.set_project_pin":
          return await channel.call("workspace", "set_project_pin", {
            path: params.path,
            pinned: params.pinned,
            expected_revision: params.expected_revision,
          });
        case "workspace.set_folders":
          return await channel.call("workspace", "set_folders", {
            path: params.path,
            folders: params.folders,
            expected_revision: params.expected_revision,
          });
        case "workspace.set_pin":
          return await channel.call("workspace", "set_pin", {
            session_id: params.session_id,
            pinned: params.pinned,
            expected_revision: params.expected_revision,
          });
        case "workspace.set_archive":
          return await channel.call("workspace", "set_archive", {
            session_id: params.session_id,
            archived: params.archived,
            expected_revision: params.expected_revision,
          });
        case "git.status":
          return await channel.call("git", "status", { cwd: cwdOf(params) }) as GitStatusView;
        case "git.switch_branch":
          return await channel.call("git", "switch_branch", {
            cwd: cwdOf(params),
            branch: params.branch,
          }) as GitStatusView;
        case "git.create_worktree":
          return await channel.call("git", "create_worktree", {
            cwd: cwdOf(params),
            branch: params.branch,
            path: params.path,
            base: params.base,
          }) as GitWorktreeView;
        case "skills.list":
          return await channel.call("skill", "list", {
            cwd: cwdOf(params),
            ...(params.explicit === true ? { explicit: true } : {}),
          });
        case "skills.load":
          return await channel.call("skill", "load", {
            name: typeof params.name === "string" ? params.name : "",
            cwd: cwdOf(params),
            touched: [],
            explicit: true,
          });
        case "settings.set_key":
          return await channel.call("api", "key_set", {
            api_key: typeof params.api_key === "string" ? params.api_key : "",
          });
        case "models.list":
          return await channel.call("model", "list", {});
        case "models.discover":
          return await channel.call("model", "discover", params);
        case "models.save_provider":
          return await channel.call("model", "save_provider", params);
        case "models.delete_provider":
          return await channel.call("model", "delete_provider", params);
        case "models.save_model":
          return await channel.call("model", "save_model", params);
        case "models.delete_model":
          return await channel.call("model", "delete_model", params);
        case "models.set_default":
          return await channel.call("model", "set_default", params);
        case "permission.get":
          return await channel.call("permission", "policy", { session_id: sessionOf(params), cwd: cwdOf(params) });
        case "permission.set":
          return await channel.call("permission", "set_policy", {
            session_id: sessionOf(params),
            cwd: cwdOf(params),
            mode: params.mode,
          });
        case "permission.answer":
          return await channel.call("permission", "answer", { id: params.id, decision: params.decision });
        case "permission.pending": {
          const session_id = sessionOf(params);
          const reply = await channel.call(
            "permission",
            "pending",
            session_id === "" ? {} : { session_id },
          );
          return reply;
        }
        case "jobs.list":
          return await channel.call("jobs", "list", { owner: sessionOf(params) });
        case "jobs.kill":
          return await channel.call("jobs", "kill", {
            id: params.id,
            owner: sessionOf(params),
            ...(typeof params.reason === "string" ? { reason: params.reason } : {}),
          });
        case "schedules.list":
          return await channel.call("schedule", "list", {});
        case "schedules.create":
          return await channel.call("schedule", "create", {
            title: params.title,
            mode: params.mode,
            prompt: params.prompt,
            schedule_kind: params.schedule_kind,
            cron: params.cron,
            timezone: params.timezone,
            permission: params.permission,
            ...(params.route === undefined ? {} : { route: params.route }),
            ...(params.execution === undefined ? {} : { execution: params.execution }),
            source_session_id: sessionOf(params),
            source_cwd: cwdOf(params),
          });
        case "schedules.update":
          return await channel.call("schedule", "update", {
            id: params.id,
            enabled: params.enabled,
          });
        case "schedules.delete":
          return await channel.call("schedule", "delete", { id: params.id });
        case "schedules.run":
          return await channel.call("schedule", "run_now", { id: params.id });
        case "chat.send":
          return await send(params);
        case "chat.continue":
          return await continueTurn(params);
        case "chat.context":
          return await channel.call("agent.loop", "context", {
            session_id: sessionOf(params),
            cwd: cwdOf(params),
            ...(typeof params.model === "string" ? { model: params.model } : {}),
          });
        case "chat.compact":
          return await channel.call("agent.loop", "compact", {
            session_id: sessionOf(params),
            cwd: cwdOf(params),
            ...(typeof params.model === "string" ? { model: params.model } : {}),
          });
        case "chat.cancel":
          return cancel(params);
        default:
          throw new CallError(-32601, `unknown method: ${method}`);
      }
    },

    async open(): Promise<void> {
      try {
        subscription = await channel.subscribe(
          ["permission.requested", "permission.settled", "agent.subagent.*", "agent.compact.*", "jobs.registered", "jobs.progress", "jobs.settled", "jobs.removed", "agent.turn.*", "session.saved", "settings.changed", "workspace.changed", "kernel.config.reloaded", "kernel.host.status", "kernel.capabilities.changed", "kernel.plugin.started", "kernel.plugin.stopped", "kernel.plugin.fallback", "kernel.plugin.rolled_back", "kernel.plugin.blocked", "kernel.plugin.degraded", "kernel.plugin.conflict"],
          (topic, _seq, payload) => {
            if (topic === "kernel.capabilities.changed") {
              const changed = (payload ?? {}) as { capabilities?: unknown };
              applyCapabilities(changed.capabilities);
              emit({ event: "ui.changed" });
              return;
            }
            if (topic.startsWith("kernel.plugin.") || topic === "kernel.config.reloaded") {
              emit({ event: "ui.changed" });
              return;
            }
            if (topic === "kernel.host.status") return emit(forwardHost(payload));
            if (topic === "session.saved") {
              const saved = (payload ?? {}) as Record<string, unknown>;
              emit({
                event: "session.saved",
                session_id: typeof saved.id === "string" ? saved.id : "",
                cwd: typeof saved.cwd === "string" ? saved.cwd : "",
              });
              return;
            }
            if (topic === "settings.changed") {
              emit({ event: "settings.changed", settings: payload as SettingsView });
              return;
            }
            if (topic === "workspace.changed") {
              emit({ event: "workspace.changed", workspace: payload as WorkspaceView });
              return;
            }
            const event = topic.startsWith("agent.subagent.")
              ? forwardSubagent(topic, payload)
              : topic.startsWith("agent.compact.")
                ? forwardCompact(topic, payload)
                : forwardPermission(topic, payload);
            if (event !== null) emit(event);
          },
          { replay: true },
        );
      } catch (error) {
        channel.log("warn", `web: could not subscribe to the permission topics: ${messageOf(error)}`);
      }
      try {
        await channel.call("permission", "register_answerer", {});
      } catch (error) {
        channel.log("warn", `web: no permission capability to answer for: ${messageOf(error)}`);
      }
    },

    onEvent(listener: (event: HostEvent) => void): () => void {
      listeners.add(listener);
      for (const history of live.values()) {
        for (const event of history.slice()) listener(event);
      }
      return () => {
        listeners.delete(listener);
      };
    },

    close(): void {
      if (subscription !== null) void channel.unsubscribe(subscription).catch(() => undefined);
      void channel.call("permission", "unregister_answerer", {}).catch(() => undefined);
      for (const [turnId, turn] of turns) {
        turn.cancelled = true;
        turn.abort.abort();
        turn.stream?.cancel();
        turns.delete(turnId);
      }
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type { SessionFile };
