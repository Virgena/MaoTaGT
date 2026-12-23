const PATTERNS: readonly RegExp[] = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b(?:api[_-]?key|apikey|secret|token|password|passwd|access[_-]?key)\b\s*[:=]\s*["']?([A-Za-z0-9._~+/-]{12,})["']?/gi,
];

export interface SecretLabels {
  reveal: string;
  hide: string;
}

interface Span {
  start: number;
  end: number;
}

export function maskSecret(raw: string): string {
  const chars = Array.from(raw);
  if (chars.length === 0) return "";
  const hidden = chars.length - 8;
  if (hidden < 8) return "•".repeat(chars.length);
  return `${chars.slice(0, 4).join("")}${"•".repeat(hidden)}${chars.slice(-4).join("")}`;
}

function spansOf(text: string): Span[] {
  const found: Span[] = [];
  for (const pattern of PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      const raw = match[1] ?? match[0];
      const offset = match[0].indexOf(raw);
      const start = match.index + (offset >= 0 ? offset : 0);
      found.push({ start, end: start + raw.length });
    }
  }
  found.sort((left, right) => left.start - right.start || right.end - left.end);
  const merged: Span[] = [];
  for (const span of found) {
    const last = merged.at(-1);
    if (last !== undefined && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

export function maskTextSecrets(text: string): string {
  const spans = spansOf(text);
  if (spans.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start) + maskSecret(text.slice(span.start, span.end));
    cursor = span.end;
  }
  return `${out}${text.slice(cursor)}`;
}

function secretNode(doc: Document, raw: string, labels: SecretLabels): HTMLElement {
  const wrap = doc.createElement("span");
  wrap.className = "secret-text";
  wrap.setAttribute("data-secret", "");
  wrap.setAttribute("data-raw", encodeURIComponent(raw));
  const value = doc.createElement("span");
  value.className = "secret-value";
  value.textContent = maskSecret(raw);
  const toggle = doc.createElement("button");
  toggle.type = "button";
  toggle.className = "secret-toggle";
  toggle.setAttribute("data-secret-toggle", "");
  toggle.setAttribute("aria-label", labels.reveal);
  toggle.setAttribute("aria-pressed", "false");
  const ns = "http://www.w3.org/2000/svg";
  const eye = doc.createElementNS(ns, "svg");
  eye.setAttribute("viewBox", "0 0 16 16");
  eye.setAttribute("width", "14");
  eye.setAttribute("height", "14");
  eye.setAttribute("fill", "none");
  eye.setAttribute("stroke", "currentColor");
  eye.setAttribute("stroke-width", "1.3");
  eye.setAttribute("stroke-linecap", "round");
  eye.setAttribute("stroke-linejoin", "round");
  eye.setAttribute("aria-hidden", "true");
  eye.setAttribute("class", "secret-eye secret-eye-show");
  const outline = doc.createElementNS(ns, "path");
  outline.setAttribute("d", "M1.5 8c1.5-2.8 3.8-4.2 6.5-4.2S13 5.2 14.5 8c-1.5 2.8-3.8 4.2-6.5 4.2S3 10.8 1.5 8Z");
  const pupil = doc.createElementNS(ns, "circle");
  pupil.setAttribute("cx", "8");
  pupil.setAttribute("cy", "8");
  pupil.setAttribute("r", "2");
  eye.append(outline, pupil);
  const off = doc.createElementNS(ns, "svg");
  off.setAttribute("viewBox", "0 0 16 16");
  off.setAttribute("width", "14");
  off.setAttribute("height", "14");
  off.setAttribute("fill", "none");
  off.setAttribute("stroke", "currentColor");
  off.setAttribute("stroke-width", "1.3");
  off.setAttribute("stroke-linecap", "round");
  off.setAttribute("stroke-linejoin", "round");
  off.setAttribute("aria-hidden", "true");
  off.setAttribute("class", "secret-eye secret-eye-hide");
  for (const d of ["M2 2l12 12", "M6.2 4c.6-.1 1.2-.2 1.8-.2 2.7 0 5 1.4 6.5 4.2-.5.9-1.1 1.7-1.9 2.3", "M9.9 10.1A2 2 0 0 1 6 8.1", "M3.7 5.4C2.8 6.1 2.1 6.9 1.5 8c1.5 2.8 3.8 4.2 6.5 4.2 1 0 2-.2 2.9-.6"]) {
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", d);
    off.appendChild(path);
  }
  toggle.append(eye, off);
  wrap.append(value, toggle);
  return wrap;
}

export function maskSecretDom(root: HTMLElement, doc: Document, labels: SecretLabels): void {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const parent = node.parentElement;
      if (parent === null) return NodeFilter.FILTER_ACCEPT;
      if (parent.closest(".secret-text, script, style, textarea") !== null) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode() !== null) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const text = node.data;
    const spans = spansOf(text);
    if (spans.length === 0) continue;
    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    for (const span of spans) {
      if (span.start > cursor) fragment.appendChild(doc.createTextNode(text.slice(cursor, span.start)));
      fragment.appendChild(secretNode(doc, text.slice(span.start, span.end), labels));
      cursor = span.end;
    }
    if (cursor < text.length) fragment.appendChild(doc.createTextNode(text.slice(cursor)));
    node.replaceWith(fragment);
  }
}

export function toggleSecretFromEvent(target: EventTarget | null, labels: SecretLabels): void {
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLElement>("[data-secret-toggle]");
  const wrap = button?.closest<HTMLElement>(".secret-text");
  if (button === null || wrap === undefined || wrap === null) return;
  const raw = decodeURIComponent(wrap.dataset.raw ?? "");
  const value = wrap.querySelector(".secret-value");
  const revealed = !wrap.classList.contains("is-revealed");
  wrap.classList.toggle("is-revealed", revealed);
  if (value !== null) value.textContent = revealed ? raw : maskSecret(raw);
  button.setAttribute("aria-pressed", String(revealed));
  button.setAttribute("aria-label", revealed ? labels.hide : labels.reveal);
}
