import {
  useEffect,
  useImperativeHandle,
  useRef,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";

type Part = string | { skill: string };

export interface ComposerEditorHandle {
  focus(): void;
  clear(): void;
  insertSkill(name: string): void;
  read(): string;
}

function isSkillToken(node: Node | null): node is HTMLElement {
  return node instanceof HTMLElement && node.dataset.skill !== undefined;
}

function isEmptyRoot(root: HTMLElement): boolean {
  return root.querySelector("[data-skill]") === null && (root.textContent ?? "").trim() === "";
}

function deepestLast(node: Node): Node {
  let current = node;
  while (current instanceof HTMLElement && current.tagName !== "BR" && current.dataset.skill === undefined) {
    const last = current.lastChild;
    if (last === null) return current;
    current = last;
  }
  return current;
}

function deepestFirst(node: Node): Node {
  let current = node;
  while (current instanceof HTMLElement && current.tagName !== "BR" && current.dataset.skill === undefined) {
    const first = current.firstChild;
    if (first === null) return current;
    current = first;
  }
  return current;
}

function previousLeaf(root: HTMLElement, range: Range): Node | null {
  const container = range.startContainer;
  const offset = range.startOffset;
  if (container.nodeType === Node.TEXT_NODE) {
    if (offset > 0) return container;
  } else {
    const child = container.childNodes[offset - 1];
    if (child !== undefined) return deepestLast(child);
  }
  let current: Node | null = container;
  while (current !== null && current !== root) {
    const previous = current.previousSibling;
    if (previous !== null) return deepestLast(previous);
    current = current.parentNode;
  }
  return null;
}

function nextLeaf(root: HTMLElement, range: Range): Node | null {
  const container = range.startContainer;
  const offset = range.startOffset;
  if (container.nodeType === Node.TEXT_NODE) {
    const text = container.textContent ?? "";
    if (offset < text.length) return container;
  } else {
    const child = container.childNodes[offset];
    if (child !== undefined) return deepestFirst(child);
  }
  let current: Node | null = container;
  while (current !== null && current !== root) {
    const next = current.nextSibling;
    if (next !== null) return deepestFirst(next);
    current = current.parentNode;
  }
  return null;
}

function endsWithBreak(parts: Part[]): boolean {
  const last = parts[parts.length - 1];
  if (last === undefined) return true;
  if (typeof last !== "string") return false;
  return last.endsWith("\n");
}

function collectParts(node: Node, parts: Part[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    parts.push(node.textContent ?? "");
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  const skill = node.dataset.skill;
  if (skill !== undefined) {
    parts.push({ skill });
    return;
  }
  if (node.tagName === "BR") {
    parts.push("\n");
    return;
  }
  const block = node.tagName === "DIV" || node.tagName === "P";
  if (block && parts.length > 0 && !endsWithBreak(parts)) parts.push("\n");
  for (const child of Array.from(node.childNodes)) collectParts(child, parts);
}

function serializeParts(parts: Part[]): string {
  let out = "";
  let afterSkill = false;
  for (const part of parts) {
    if (typeof part === "string") {
      const text = part.replace(/\u00A0/g, " ");
      if (text === "") continue;
      if (afterSkill && !/^[\s.,;:!?\u3001\u3002\uff0c\uff1b\uff1a\uff01\uff1f)\]\uff09\u3011}]/.test(text)) out += " ";
      out += text;
      afterSkill = false;
      continue;
    }
    const phrase = `/${part.skill}`;
    if (out !== "" && !/[\s\n]$/.test(out)) out += " ";
    out += phrase;
    afterSkill = true;
  }
  return out.trim();
}

function serializeTree(root: HTMLElement): string {
  const parts: Part[] = [];
  for (const child of Array.from(root.childNodes)) collectParts(child, parts);
  return serializeParts(parts);
}

function applyRange(range: Range): void {
  const selection = document.getSelection();
  if (selection === null) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

function collapseBoundarySpace(range: Range): void {
  const container = range.startContainer;
  if (container.nodeType === Node.TEXT_NODE) {
    const text = container.textContent ?? "";
    const offset = range.startOffset;
    if (offset > 0 && offset < text.length && text[offset - 1] === " " && text[offset] === " ") {
      container.textContent = text.slice(0, offset) + text.slice(offset + 1);
    }
    return;
  }
  const previous = container.childNodes[range.startOffset - 1];
  const next = container.childNodes[range.startOffset];
  if (previous?.nodeType !== Node.TEXT_NODE || next?.nodeType !== Node.TEXT_NODE) return;
  const before = previous.textContent ?? "";
  const after = next.textContent ?? "";
  if (!before.endsWith(" ") || !after.startsWith(" ")) return;
  next.textContent = after.slice(1);
  if (next.textContent === "") next.remove();
}

function charBefore(range: Range): string {
  const container = range.startContainer;
  const offset = range.startOffset;
  if (container.nodeType === Node.TEXT_NODE) {
    const text = container.textContent ?? "";
    return offset > 0 ? (text[offset - 1] ?? "") : "";
  }
  const previous = container.childNodes[offset - 1];
  return previous?.textContent?.slice(-1) ?? "";
}

function charAfter(range: Range): string {
  const container = range.startContainer;
  const offset = range.startOffset;
  if (container.nodeType === Node.TEXT_NODE) {
    const text = container.textContent ?? "";
    return text.charAt(offset);
  }
  const next = container.childNodes[offset];
  return next?.textContent?.charAt(0) ?? "";
}

function appendHtmlNodes(node: Node, target: Node, makeSkill: (name: string) => HTMLElement): boolean {
  let foundSkill = false;
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "").replace(/\u00A0/g, " ");
    if (text !== "") target.appendChild(document.createTextNode(text));
    return false;
  }
  if (!(node instanceof Element)) return false;
  const skill = node.getAttribute("data-skill");
  if (skill !== null) {
    target.appendChild(makeSkill(skill));
    return true;
  }
  if (node.tagName === "BR") {
    target.appendChild(document.createTextNode("\n"));
    return false;
  }
  if (node.tagName === "DIV" || node.tagName === "P") {
    const last = target.lastChild?.textContent ?? "";
    if (target.childNodes.length > 0 && !last.endsWith("\n")) target.appendChild(document.createTextNode("\n"));
  }
  for (const child of Array.from(node.childNodes)) {
    if (appendHtmlNodes(child, target, makeSkill)) foundSkill = true;
  }
  return foundSkill;
}

export function ComposerEditor({
  apiRef,
  ariaLabel,
  placeholder,
  disabled,
  skillLabel,
  onChange,
  onSubmit,
}: {
  apiRef: RefObject<ComposerEditorHandle | null>;
  ariaLabel: string;
  placeholder: string;
  disabled: boolean;
  skillLabel: (name: string) => string;
  onChange: (empty: boolean) => void;
  onSubmit: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const composing = useRef(false);
  const lastEmpty = useRef(true);
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmit);
  const skillLabelRef = useRef(skillLabel);
  const disabledRef = useRef(disabled);
  onChangeRef.current = onChange;
  onSubmitRef.current = onSubmit;
  skillLabelRef.current = skillLabel;
  disabledRef.current = disabled;

  const makeToken = (name: string): HTMLElement => {
    const label = skillLabelRef.current(name);
    const token = document.createElement("span");
    token.className = "composer-skill";
    token.contentEditable = "false";
    token.dataset.skill = name;
    token.title = label;
    token.setAttribute("aria-label", label);
    const icon = document.createElement("mao-icon");
    icon.setAttribute("name", "sparkles");
    icon.setAttribute("size", "13");
    icon.setAttribute("aria-hidden", "true");
    icon.className = "composer-skill-icon";
    token.append(icon, document.createTextNode(name));
    return token;
  };

  const sync = (): void => {
    const root = rootRef.current;
    if (root === null) return;
    const empty = isEmptyRoot(root);
    root.classList.toggle("is-empty", empty);
    if (empty !== lastEmpty.current) {
      lastEmpty.current = empty;
      onChangeRef.current(empty);
    }
  };

  const validRange = (): Range | null => {
    const root = rootRef.current;
    const range = savedRange.current;
    if (root === null || range === null) return null;
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
    return range.cloneRange();
  };

  const endRange = (root: HTMLElement): Range => {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    return range;
  };

  const rememberRange = (range: Range): void => {
    savedRange.current = range.cloneRange();
    applyRange(range);
  };

  const removeToken = (token: HTMLElement): void => {
    const parent = token.parentNode;
    if (parent === null) return;
    const index = Array.prototype.indexOf.call(parent.childNodes, token);
    const previous = token.previousSibling;
    const next = token.nextSibling;
    const before = previous?.nodeType === Node.TEXT_NODE ? (previous.textContent ?? "") : "";
    const after = next?.nodeType === Node.TEXT_NODE ? (next.textContent ?? "") : "";
    token.remove();
    if (before.endsWith(" ") && after.startsWith(" ") && next !== null) {
      next.textContent = after.slice(1);
      if (next.textContent === "") next.remove();
    }
    const range = document.createRange();
    range.setStart(parent, Math.min(index, parent.childNodes.length));
    range.collapse(true);
    rememberRange(range);
    sync();
  };

  const insertTokenAt = (name: string, range: Range): void => {
    range.deleteContents();
    const before = charBefore(range);
    const after = charAfter(range);
    const fragment = document.createDocumentFragment();
    if (before !== "" && !/\s/.test(before)) fragment.appendChild(document.createTextNode(" "));
    fragment.appendChild(makeToken(name));
    if (after === "" || !/\s/.test(after)) fragment.appendChild(document.createTextNode(" "));
    const last = fragment.lastChild;
    range.insertNode(fragment);
    const next = document.createRange();
    if (last !== null) next.setStartAfter(last);
    else next.setStart(range.startContainer, range.startOffset);
    next.collapse(true);
    rememberRange(next);
    sync();
  };

  const insertFragmentAt = (fragment: DocumentFragment, range: Range): void => {
    range.deleteContents();
    const last = fragment.lastChild;
    range.insertNode(fragment);
    if (last === null) return;
    const next = document.createRange();
    next.setStartAfter(last);
    next.collapse(true);
    rememberRange(next);
    sync();
  };

  useImperativeHandle(apiRef, () => ({
    focus(): void {
      const root = rootRef.current;
      if (root === null) return;
      root.focus({ preventScroll: true });
      const range = validRange() ?? endRange(root);
      rememberRange(range);
    },
    clear(): void {
      const root = rootRef.current;
      if (root === null) return;
      const focused = document.activeElement === root;
      root.innerHTML = "";
      savedRange.current = null;
      if (focused) rememberRange(endRange(root));
      sync();
    },
    insertSkill(name: string): void {
      const root = rootRef.current;
      if (root === null) return;
      root.focus({ preventScroll: true });
      const range = validRange() ?? endRange(root);
      insertTokenAt(name, range);
    },
    read(): string {
      const root = rootRef.current;
      return root === null ? "" : serializeTree(root);
    },
  }));

  useEffect(() => {
    const onSelectionChange = (): void => {
      const root = rootRef.current;
      if (root === null) return;
      const selection = document.getSelection();
      if (selection === null || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (root.contains(range.startContainer) && root.contains(range.endContainer)) {
        savedRange.current = range.cloneRange();
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    const root = rootRef.current;
    if (root !== null) root.classList.toggle("is-empty", isEmptyRoot(root));
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (disabledRef.current) return;
    if (event.key === "Enter" && !event.shiftKey) {
      const native = event.nativeEvent;
      if (composing.current || native.isComposing || native.keyCode === 229) return;
      event.preventDefault();
      onSubmitRef.current();
      return;
    }
    if (event.key !== "Backspace" && event.key !== "Delete") return;
    if (composing.current || event.nativeEvent.isComposing) return;
    const root = rootRef.current;
    if (root === null) return;
    const selection = document.getSelection();
    if (selection === null || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!range.collapsed || !root.contains(range.startContainer)) return;
    const leaf = event.key === "Backspace" ? previousLeaf(root, range) : nextLeaf(root, range);
    if (!isSkillToken(leaf)) return;
    event.preventDefault();
    removeToken(leaf);
  };

  const writeSelection = (event: ReactClipboardEvent<HTMLDivElement>, cut: boolean): void => {
    const root = rootRef.current;
    if (root === null || disabledRef.current) return;
    const selection = document.getSelection();
    if (selection === null || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (range.collapsed || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
    const holder = document.createElement("div");
    holder.appendChild(range.cloneContents());
    event.preventDefault();
    event.clipboardData.setData("text/plain", serializeTree(holder));
    event.clipboardData.setData("text/html", holder.innerHTML);
    if (!cut) return;
    range.deleteContents();
    collapseBoundarySpace(range);
    range.collapse(true);
    rememberRange(range);
    sync();
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>): void => {
    if (disabledRef.current) return;
    const root = rootRef.current;
    if (root === null) return;
    event.preventDefault();
    const data = event.clipboardData;
    const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
    const html = data.getData("text/html");
    const fragment = document.createDocumentFragment();
    if (html !== "") {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const parsed = document.createDocumentFragment();
      if (appendHtmlNodes(doc.body, parsed, makeToken)) {
        while (parsed.firstChild !== null) fragment.appendChild(parsed.firstChild);
      }
    }
    if (fragment.childNodes.length === 0 && plain !== "") fragment.appendChild(document.createTextNode(plain));
    if (fragment.childNodes.length === 0) return;
    root.focus({ preventScroll: true });
    const range = validRange() ?? endRange(root);
    insertFragmentAt(fragment, range);
  };

  return (
    <div
      ref={rootRef}
      className="composer-editor"
      contentEditable={!disabled}
      role="textbox"
      aria-multiline="true"
      aria-label={ariaLabel}
      aria-disabled={disabled ? "true" : undefined}
      data-placeholder={placeholder}
      suppressContentEditableWarning
      onInput={() => {
        if (!disabledRef.current) sync();
      }}
      onKeyDown={handleKeyDown}
      onCopy={(event) => writeSelection(event, false)}
      onCut={(event) => writeSelection(event, true)}
      onPaste={handlePaste}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        sync();
      }}
    />
  );
}
