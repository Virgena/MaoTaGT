import { isAbsolute, relative, resolve } from "node:path";

import type { Call } from "@maota/plugin-kit";

/// The command shapes this tool stops on. The list lives beside the tool that
/// runs commands: nothing else in the deployment inspects a command line.
const RISKY = ["rm ", "> /etc/", "chmod 777"];

/// A write-shaped command that names a path outside the session working
/// directory is a second thing to ask about. The shell provider's sandbox is the
/// working directory, so a target resolved outside it leaves the place the user
/// agreed to let the model touch.
const WRITE_CMDLETS = [
  "set-content",
  "add-content",
  "out-file",
  "new-item",
  "mkdir",
  "copy-item",
  "move-item",
  "remove-item",
  "rename-item",
  "expand-archive",
  "compress-archive",
  "tee-object",
  "export-",
  "start-transcript",
];

const PATH_TOKEN = /(?<![A-Za-z0-9_.-])((?:[A-Za-z]:[\\/]|\\\\[^\s"'<>|;),])[^\s"'<>|;),]*|\.\.[\\/][^\s"'<>|;),]*)/g;

const REDIRECT_TARGET = /(?:[0-9*]?)>>?\s*(?:"([^"]+)"|'([^']+)'|([^\s"'<>|;),]+))/g;

function pathTokens(command: string): string[] {
  const tokens: string[] = [];
  for (const match of command.matchAll(PATH_TOKEN)) {
    if (match[1] !== undefined) tokens.push(match[1]);
  }
  return tokens;
}

function redirectTargets(command: string): string[] {
  const targets: string[] = [];
  for (const match of command.matchAll(REDIRECT_TARGET)) {
    const target = match[1] ?? match[2] ?? match[3];
    if (target !== undefined && /^(?:[A-Za-z]:[\\/]|\\\\|\.\.[\\/])/.test(target)) targets.push(target);
  }
  return targets;
}

function outside(token: string, cwd: string): boolean {
  const root = resolve(cwd);
  const target = resolve(root, token);
  const rel = relative(root, target);
  return rel !== "" && (rel.startsWith("..") || isAbsolute(rel));
}

/// The first absolute or parent-relative path a write-shaped command touches
/// outside `cwd`, or `undefined` when the command either writes nowhere outside
/// or has no working directory to compare against.
export function externalWriteOf(command: string, cwd: string): string | undefined {
  if (cwd.trim() === "") return undefined;
  for (const target of redirectTargets(command)) {
    if (outside(target, cwd)) return target;
  }
  const lower = command.toLowerCase();
  const writes =
    WRITE_CMDLETS.some((word) => lower.includes(word)) || /\$env:(temp|tmp|tmpdir)\s*=/.test(lower);
  if (!writes) return undefined;
  for (const token of pathTokens(command)) {
    if (outside(token, cwd)) return token;
  }
  return undefined;
}

export type ApprovalOutcome = "allowed-once" | "rejected" | "cancelled" | "unavailable";
export type Denial = Exclude<ApprovalOutcome, "allowed-once">;

const OUTCOMES = new Set<string>(["allowed-once", "rejected", "cancelled", "unavailable"]);

export interface ApprovalTarget {
  session_id: string;
  cwd: string;
  tool: string;
  call_id?: string;
  reason?: string;
  subagent?: SubagentRef;
}

/// A subagent's call reaches the gate with the parent's identity and this
/// label, so the user is told which subagent is asking for what.
export interface SubagentRef {
  id: string;
  type?: string;
  description?: string;
}

export interface PwshRefusal {
  command: string;
  status: string;
  ok: boolean;
  reason: string;
}

const DENIALS: Record<Denial, string> = {
  rejected: "the user rejected this command, so it did not run",
  cancelled: "the approval request was withdrawn before a decision, so the command did not run",
  unavailable: "no approval answerer is available, so the command did not run",
};

export function needsApproval(command: string, cwd = ""): boolean {
  return RISKY.some((word) => command.includes(word)) || externalWriteOf(command, cwd) !== undefined;
}

export function reasonOf(command: string, cwd = ""): string {
  const found = RISKY.find((word) => command.includes(word));
  if (found !== undefined) {
    return `this command contains ${JSON.stringify(found)}, which the permission gate treats as destructive`;
  }
  const outside = externalWriteOf(command, cwd);
  if (outside !== undefined) {
    return `this command writes outside the working directory (${JSON.stringify(outside)}), which the permission gate treats as destructive`;
  }
  return `this command contains ${JSON.stringify("a destructive shape")}, which the permission gate treats as destructive`;
}

/// Everything that is not a one-shot grant is a refusal: an absent capability, a
/// throwing call and an answer outside the vocabulary all land on `unavailable`.
export async function requestApproval(
  call: Call,
  target: ApprovalTarget,
  timeoutMs: number,
): Promise<ApprovalOutcome> {
  try {
    const reply = (await call.channel.call("permission", "request", target, {
      signal: call.signal,
      timeout_ms: timeoutMs,
    })) as { outcome?: unknown } | null;
    const outcome = String(reply?.outcome ?? "");
    return OUTCOMES.has(outcome) ? (outcome as ApprovalOutcome) : "unavailable";
  } catch {
    return "unavailable";
  }
}

export function refusalOf(command: string, denial: Denial): PwshRefusal {
  return { command, status: "approval denied", ok: false, reason: DENIALS[denial] };
}
