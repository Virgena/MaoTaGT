import { runPlugin, type Definition } from "@maota/plugin-kit";
import {
  appendEvent,
  appendTodos,
  childrenOf,
  commitCompaction,
  saveArtifact,
  DEFAULT_MAX_EVENTS,
  defaultMaxPath,
  defaultRoot,
  encodeDir,
  eventsOf,
  list,
  load,
  remove,
  save,
  serially,
  setExecution,
  setWarner,
  setThinking,
  todosOf,
  type Limits,
} from "./store.ts";
import { retryEventOf } from "./plan.ts";
import { runSelfCheck } from "./selfcheck.ts";

const MIB = 1024 * 1024;

let settings: { root: string; limits: Limits } = {
  root: defaultRoot(),
  limits: { max_bytes: 50 * MIB, max_path: defaultMaxPath(), max_events: DEFAULT_MAX_EVENTS },
};

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function keyOf(params: unknown): string {
  const input = (params ?? {}) as { id?: unknown; cwd?: unknown };
  return `session:${encodeDir(typeof input.cwd === "string" ? input.cwd : "")}:${String(input.id ?? "")}`;
}

export const definition: Definition = {
  provides: ["session"],
  hostCalls: [],
  registrations: [],
  injects: [],
  configKeys: ["dir", "max_bytes", "max_path", "max_events"],

  setup(wiring) {
    const configured = wiring.config.dir;
    settings = {
      root: typeof configured === "string" && configured.trim() !== "" ? configured : defaultRoot(),
      limits: {
        max_bytes: positive(wiring.config.max_bytes, 50 * MIB),
        max_path: positive(wiring.config.max_path, defaultMaxPath()),
        max_events: positive(wiring.config.max_events, DEFAULT_MAX_EVENTS),
      },
    };
  },

  start(wiring) {
    setWarner((message, data) => wiring.channel.log("warn", message, data));
  },

  methods: {
    list() {
      return { dir: settings.root, sessions: list(settings.root) };
    },

    load(params) {
      return serially(keyOf(params), () => load(settings.root, params?.id, params?.cwd, settings.limits));
    },

    async save(params, ctx) {
      const saved = await serially(keyOf(params), () =>
        save(
          settings.root,
          {
            id: params?.id,
            cwd: params?.cwd,
            title: params?.title,
            messages: params?.messages,
            compactions: params?.compactions,
            parent: params?.parent,
            model_route: params?.model_route,
            thinking: params?.thinking,
            execution: params?.execution,
          },
          settings.limits,
        ),
      );
      await ctx.channel.publish("session.saved", { id: saved.id, cwd: saved.cwd, updated_at: saved.updated_at }).catch(() => undefined);
      return saved;
    },

    set_thinking(params) {
      return serially(keyOf(params), () =>
        setThinking(settings.root, {
          id: params?.id,
          cwd: params?.cwd,
          thinking: params?.thinking,
        }, settings.limits),
      );
    },

    set_execution(params) {
      return serially(keyOf(params), () =>
        setExecution(settings.root, {
          id: params?.id,
          cwd: params?.cwd,
          execution: params?.execution,
        }, settings.limits),
      );
    },

    save_artifact(params) {
      return serially(keyOf(params), () =>
        saveArtifact(settings.root, {
          id: params?.id,
          cwd: params?.cwd,
          name: params?.name,
          content: params?.content,
        }),
      );
    },

    commit_compaction(params) {
      return serially(keyOf(params), () =>
        commitCompaction(
          settings.root,
          {
            id: params?.id,
            cwd: params?.cwd,
            title: params?.title,
            messages: params?.messages,
            parent: params?.parent,
            record: params?.record,
            archive: params?.archive,
          },
          settings.limits,
        ),
      );
    },
    children(params) {
      return serially(keyOf(params), () => ({
        children: childrenOf(settings.root, params?.id, params?.cwd, settings.limits),
      }));
    },

    todos(params) {
      return serially(keyOf(params), () =>
        todosOf(settings.root, params?.id, params?.cwd, settings.limits),
      );
    },

    events(params) {
      return serially(keyOf(params), () =>
        eventsOf(settings.root, params?.id, params?.cwd, settings.limits),
      );
    },

    save_todos(params) {
      return serially(keyOf(params), () =>
        appendTodos(
          settings.root,
          { id: params?.id, cwd: params?.cwd, todos: params?.todos },
          settings.limits,
        ),
      );
    },

    append_event(params) {
      return serially(keyOf(params), () =>
        appendEvent(
          settings.root,
          { id: params?.id, cwd: params?.cwd, event: retryEventOf(params?.event) },
          settings.limits,
        ),
      );
    },

    delete(params, ctx) {
      return serially(keyOf(params), async () => {
        const deleted = remove(settings.root, params?.id, params?.cwd, settings.limits);
        if (deleted) {
          await ctx.channel.publish("session.deleted", { id: String(params?.id ?? ""), cwd: String(params?.cwd ?? "") });
        }
        return { deleted };
      });
    },
  },
  selfCheck() {
    return runSelfCheck();
  },
};

runPlugin(definition);
