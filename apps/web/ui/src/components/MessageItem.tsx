import DOMPurify from "dompurify";
import { marked } from "marked";
import { Fragment, useMemo } from "react";

import type { SessionMessage, SessionSummary } from "../lib/rpc.ts";
import { useT } from "../lib/i18n.ts";
import { maskSecretDom, maskTextSecrets, toggleSecretFromEvent, type SecretLabels } from "../lib/secretMask.ts";
import { SubagentLink } from "./SubagentCard.tsx";

export function Markdown({ text }: { text: string }) {
  const t = useT();
  const labels = useMemo<SecretLabels>(() => ({ reveal: t("secretReveal"), hide: t("secretHide") }), [t]);
  const html = useMemo(() => {
    const clean = DOMPurify.sanitize(marked.parse(String(text ?? ""), { async: false }));
    const doc = new DOMParser().parseFromString(`<body>${clean}</body>`, "text/html");
    maskSecretDom(doc.body, doc, labels);
    return doc.body.innerHTML;
  }, [labels, text]);
  return (
    <div
      className="markdown"
      onClick={(event) => toggleSecretFromEvent(event.target, labels)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const SKILL_TOKEN = /(^|[\s(\[{\uFF08\u3010\u4e00-\u9fff])\/([a-z0-9][a-z0-9-]*)(?=$|[\s.,;:!?)\]}\uFF09\u3011\u3001\u3002\uFF0C\uFF1B\uFF1A\uFF01\uFF1F\u4e00-\u9fff])/g;

type UserPart = string | { skill: string };

function splitSkills(text: string): UserPart[] {
  const parts: UserPart[] = [];
  let last = 0;
  SKILL_TOKEN.lastIndex = 0;
  for (let match = SKILL_TOKEN.exec(text); match !== null; match = SKILL_TOKEN.exec(text)) {
    const lead = match[1] ?? "";
    const name = match[2];
    if (name === undefined) continue;
    const start = match.index + lead.length;
    if (start > last) parts.push(text.slice(last, start));
    parts.push({ skill: name });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function skillNode(doc: Document, name: string): HTMLElement {
  const span = doc.createElement("span");
  span.className = "composer-skill msg-skill";
  span.dataset.skill = name;
  const icon = doc.createElement("mao-icon");
  icon.setAttribute("name", "sparkles");
  icon.setAttribute("size", "13");
  icon.setAttribute("aria-hidden", "true");
  icon.className = "composer-skill-icon";
  span.append(icon, doc.createTextNode(name));
  return span;
}

function renderUserContent(text: string, labels: SecretLabels): string {
  const html = DOMPurify.sanitize(marked.parse(String(text ?? ""), { async: false }));
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const root = doc.body;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = node.parentElement;
      if (parent !== null && parent.closest("code, pre, a") !== null) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode() !== null) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const parts = splitSkills(node.data);
    if (!parts.some((part) => typeof part !== "string")) continue;
    const fragment = doc.createDocumentFragment();
    for (const part of parts) {
      if (typeof part === "string") {
        if (part !== "") fragment.appendChild(doc.createTextNode(part));
      } else {
        fragment.appendChild(skillNode(doc, part.skill));
      }
    }
    node.replaceWith(fragment);
  }
  maskSecretDom(root, doc, labels);
  return root.innerHTML;
}

export function UserMarkdown({ text }: { text: string }) {
  const t = useT();
  const labels = useMemo<SecretLabels>(() => ({ reveal: t("secretReveal"), hide: t("secretHide") }), [t]);
  const html = useMemo(() => renderUserContent(text, labels), [labels, text]);
  return (
    <div
      className="markdown"
      onClick={(event) => toggleSecretFromEvent(event.target, labels)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function preview(value: unknown): string {
  const text = maskTextSecrets(typeof value === "string" ? value : JSON.stringify(value ?? null));
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

function parseArgs(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function ToolRow({ tool, args, ok, output }: { tool: string; args?: unknown; ok?: boolean; output?: unknown }) {
  return (
    <div className={`tool${ok === false ? " is-bad" : ""}`}>
      {args === undefined ? null : (
        <div className="tool-line">
          <mao-icon name="arrow-right" size={14} /> {tool} <code>{preview(args)}</code>
        </div>
      )}
      {ok === undefined ? null : (
        <div className="tool-line">
          <mao-icon name="arrow-right" size={14} /> <code>{preview(output)}</code>
        </div>
      )}
    </div>
  );
}

export function isMaxStepsNote(message: SessionMessage): boolean {
  return message.source?.kind === "max-steps" || message.name === "agent:max_steps";
}

function stepsOf(message: SessionMessage): number {
  if (typeof message.source?.steps === "number") return message.source.steps;
  const match = /\((\d+) model calls\)/.exec(String(message.content ?? ""));
  return match === null ? 0 : Number(match[1]);
}

function savedTokens(chars: number): string {
  const tokens = Math.round(chars / 4);
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(tokens);
}

export function MessageItem({
  message,
  spawned,
  canContinue,
  onContinue,
}: {
  message: SessionMessage;
  spawned?: Record<string, SessionSummary[]>;
  canContinue?: boolean;
  onContinue?: () => void;
}) {
  const t = useT();

  if (message.source?.kind === "compact") {
    const saved = message.source.saved_chars ?? 0;
    return (
      <div className="msg-note msg-compact">
        <span className="note-line">
          {saved > 0
            ? t("compactCheckpointSaved", { n: savedTokens(saved) })
            : t("compactCheckpoint", { n: message.source.folded ?? 0 })}
        </span>
      </div>
    );
  }
  if (isMaxStepsNote(message)) {
    return (
      <div className="msg-steps">
        <div className="msg-steps-text">{t("maxStepsStopped", { n: stepsOf(message) })}</div>
        {canContinue === true && onContinue !== undefined ? (
          <div className="msg-steps-actions">
            <mao-button size="sm" onClick={onContinue}>{t("continueTurn")}</mao-button>
          </div>
        ) : null}
      </div>
    );
  }
  /// The catalog is written by the harness, not by a person, so it is a folded
  /// grey line rather than a message bubble: it is worth being able to read, and
  /// not worth reading on every turn.
  if (message.source?.kind === "skill-catalog") {
    return null;
  }
  /// Hook context (memory notes, agent instructions) is written by the harness
  /// for the model, not by a person: it folds into a grey note and its text
  /// stays preformatted, so markdown headings inside it never take over the
  /// conversation.
  if (message.name?.startsWith("hook:")) {
    return (
      <details className="msg-note msg-hook">
        <summary className="note-summary">
          {t("injectedContext")} · {message.name.slice(5)}
        </summary>
        <pre className="note-body">{String(message.content ?? "")}</pre>
      </details>
    );
  }

  if (message.role === "user") {
    return (
      <div className="msg msg-user">
        <UserMarkdown text={String(message.content ?? "")} />
      </div>
    );
  }

  if (message.role === "tool") {
    return (
      <div className="msg msg-assistant">
        <ToolRow tool={message.name ?? "tool"} ok output={message.content ?? ""} />
      </div>
    );
  }

  const calls = message.tool_calls ?? [];
  return (
    <div className="msg msg-assistant">
      {message.content ? <Markdown text={message.content} /> : null}
      {calls.map((call, index) => (
        <Fragment key={index}>
          <ToolRow tool={call.function?.name ?? "tool"} args={parseArgs(call.function?.arguments)} />
          {(call.id === undefined ? [] : (spawned?.[call.id] ?? [])).map((child) => (
            <SubagentLink key={child.id} child={child} />
          ))}
        </Fragment>
      ))}
    </div>
  );
}
