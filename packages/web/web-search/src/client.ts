/// The client module the web plugin mounts into `composer.tools`. It renders
/// one switch and nothing else; the tooltip carries the configuration hint
/// instead of a warning dot.

import { messages as en } from "./locales/en.ts";
import { messages as zh } from "./locales/zh-CN.ts";

const COPY = JSON.stringify({ zh, en });

export const CLIENT_SCRIPT = `
const COPY = ${COPY};
const STYLE = ".web-search-toggle{display:inline-flex;align-items:center}" + ".web-search-toggle .popover-trigger{display:inline-flex;align-items:center;gap:6px;width:auto;height:28px;padding:0 var(--mt-space-2,8px);border:0;border-radius:var(--mt-radius,8px);background:transparent;color:var(--mt-text-muted,#8a8f98);font-size:var(--mt-fs-xs,12px);line-height:1;white-space:nowrap;cursor:pointer;transition:background .12s ease,color .12s ease}" + ".web-search-toggle .popover-trigger:hover{background:var(--mt-surface-2,rgba(127,127,127,.14));color:var(--mt-text,#e6e8eb)}" + ".web-search-toggle .popover-trigger:focus-visible{outline:2px solid var(--mt-primary,#4d6bfe);outline-offset:1px}" + ".web-search-toggle.is-on .popover-trigger{background:var(--mt-surface-2,rgba(127,127,127,.14));color:var(--mt-text,#e6e8eb)}" + ".web-search-toggle .web-search-icon{display:inline-flex;align-items:center;justify-content:center;line-height:0}";

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';

function copy() {
  const lang = String(document.documentElement.lang || navigator.language || "en").toLowerCase();
  return lang.startsWith("zh") ? COPY.zh : COPY.en;
}

export default function mount(el, api) {
  const words = copy();
  const style = document.createElement("style");
  style.textContent = STYLE;
  const anchor = document.createElement("div");
  anchor.className = "popover-anchor web-search-toggle";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "popover-trigger web-search-button";
  button.setAttribute("aria-pressed", "false");
  const icon = document.createElement("span");
  icon.className = "web-search-icon";
  icon.innerHTML = ICON;
  const label = document.createElement("span");
  label.className = "web-search-label";
  label.textContent = words.label;
  button.append(icon, label);
  anchor.appendChild(button);

  let state = { enabled: false, configured: false };
  let busy = false;
  let hint = "";

  function title() {
    const base = state.enabled ? words.titleOn : words.titleOff;
    if (!state.configured) return base + " — " + words.missingKey;
    if (hint !== "") return base + " (" + hint + ")";
    return base;
  }

  function paint() {
    anchor.classList.toggle("is-on", state.enabled === true);
    button.setAttribute("aria-pressed", state.enabled === true ? "true" : "false");
    button.title = title();
    button.setAttribute("aria-label", title());
    button.disabled = busy;
  }

  function accept(reply) {
    if (reply === null || typeof reply !== "object") return;
    state = { enabled: reply.enabled === true, configured: reply.configured === true };
    paint();
  }

  function fail() {
    hint = words.failed;
    paint();
  }

  button.addEventListener("click", () => {
    if (busy) return;
    busy = true;
    hint = "";
    paint();
    api.call({ enabled: !state.enabled }).then(accept).catch(fail).finally(() => {
      busy = false;
      paint();
    });
  });

  paint();
  api.call({}).then(accept).catch(() => {
    hint = words.statusFailed;
    paint();
  });

  el.appendChild(style);
  el.appendChild(anchor);
  return () => {
    anchor.remove();
    style.remove();
  };
}
`;
