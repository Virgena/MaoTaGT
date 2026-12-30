import { CallError } from "@maota/plugin-kit";

export const EXECUTION_MODES = ["interactive", "step", "plan", "autopilot"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

const PLAN_TOOLS = new Set(["read", "glob", "grep", "skill", "memory", "todo_write", "job_output", "job_list"]);

export function readExecution(value: unknown): ExecutionMode {
  if (value === undefined || value === null || value === "") return "interactive";
  if (typeof value === "string" && (EXECUTION_MODES as readonly string[]).includes(value)) {
    return value as ExecutionMode;
  }
  throw new CallError(-32602, `execution must be one of ${EXECUTION_MODES.join(", ")}, got ${JSON.stringify(value)}`);
}

export function planTools<T extends { name: string }>(tools: readonly T[]): T[] {
  return tools.filter((tool) => PLAN_TOOLS.has(tool.name));
}
