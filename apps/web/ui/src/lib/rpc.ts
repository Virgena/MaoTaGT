import type { HostEvent, RpcFailure } from "../../../src/protocol.ts";

export type * from "../../../src/protocol.ts";

/// The extension host as the page sees it: one row for every hosted plugin,
/// whatever happened to them.
export interface HostStatus {
  state: string;
  ready: number;
  total: number;
  plugin?: string;
}

export class CallFailed extends Error {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = "CallFailed";
    this.code = code;
  }
}

/// A desktop launch opens the page with `?token=...`; the token is kept for
/// the page's lifetime (and in session storage) so every RPC and event stream
/// carries it. A plain `maota serve` has no token and sends plain paths.
let cachedToken: string | null = null;

function webToken(): string {
  if (cachedToken !== null) return cachedToken;
  let token = "";
  const scope = globalThis as unknown as {
    location?: { href?: string };
    sessionStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  };
  try {
    const href = scope.location?.href ?? "";
    const fromQuery = href === "" ? "" : new URL(href).searchParams.get("token") ?? "";
    if (fromQuery !== "") {
      token = fromQuery;
      scope.sessionStorage?.setItem("maota.web.token", fromQuery);
    } else {
      token = scope.sessionStorage?.getItem("maota.web.token") ?? "";
    }
  } catch {
    token = "";
  }
  cachedToken = token;
  return token;
}

function withToken(path: string): string {
  const token = webToken();
  if (token === "") return path;
  return `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

export function openExternal(url: string): void {
  const scope = globalThis as unknown as {
    runtime?: { Browser?: { OpenURL?: (target: string) => void } };
    open?: (target: string, name?: string, features?: string) => unknown;
  };
  const browser = scope.runtime?.Browser;
  if (typeof browser?.OpenURL === "function") {
    browser.OpenURL(url);
    return;
  }
  scope.open?.(url, "_blank", "noopener,noreferrer");
}

export async function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const desktop = desktopBridge();
  if (desktop !== null) {
    let payload: { result?: T; error?: RpcFailure };
    try {
      payload = JSON.parse(await desktop.Rpc(method, JSON.stringify(params))) as { result?: T; error?: RpcFailure };
    } catch {
      throw new CallFailed(-32703, "the host did not answer");
    }
    if (payload.error) throw new CallFailed(payload.error.code, payload.error.message);
    return payload.result as T;
  }
  const response = await fetch(withToken("/rpc"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  if (!response.ok) throw new CallFailed(response.status, `the host did not answer (HTTP ${response.status})`);
  const payload = (await response.json()) as { result?: T; error?: RpcFailure };
  if (payload.error) throw new CallFailed(payload.error.code, payload.error.message);
  return payload.result as T;
}

interface DesktopBridge {
  Rpc(method: string, params: string): Promise<string>;
  Update?: () => Promise<unknown>;
}

export function canUpdateInPlace(): boolean {
  return typeof desktopBridge()?.Update === "function";
}

export async function updateInPlace(): Promise<void> {
  const bridge = desktopBridge();
  if (typeof bridge?.Update !== "function") throw new Error("the updater is not available");
  try {
    await bridge.Update();
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

interface DesktopRuntime {
  EventsOn(name: string, callback: (...data: unknown[]) => void): () => void;
}

function desktopBridge(): DesktopBridge | null {
  const scope = globalThis as unknown as {
    go?: { main?: { App?: { Rpc?: unknown } } };
  };
  const app = scope.go?.main?.App;
  return typeof app?.Rpc === "function" ? (app as DesktopBridge) : null;
}

function desktopRuntime(): DesktopRuntime | null {
  const scope = globalThis as unknown as { runtime?: { EventsOn?: unknown } };
  const runtime = scope.runtime;
  return typeof runtime?.EventsOn === "function" ? (runtime as DesktopRuntime) : null;
}

export function subscribe(onEvent: (event: HostEvent) => void, onReconnect: () => void): () => void {
  const desktop = desktopBridge();
  const runtime = desktop !== null ? desktopRuntime() : null;
  if (runtime !== null) {
    let opened = false;
    const offEvent = runtime.EventsOn("maota:event", (raw) => {
      if (typeof raw !== "string") return;
      try {
        onEvent(JSON.parse(raw) as HostEvent);
      } catch {
      }
    });
    const offStream = runtime.EventsOn("maota:stream", (state) => {
      if (state !== "open") return;
      if (opened) onReconnect();
      opened = true;
    });
    return () => {
      offEvent();
      offStream();
    };
  }
  const source = new EventSource(withToken("/events"));
  let opened = false;
  source.onopen = () => {
    if (opened) onReconnect();
    opened = true;
  };
  source.onmessage = (raw: MessageEvent) => {
    try {
      onEvent(JSON.parse(raw.data) as HostEvent);
    } catch {
    }
  };
  return () => source.close();
}
