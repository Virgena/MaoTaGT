#!/usr/bin/env node
/// Web search: a switch in the composer toolbar plus a model tool that queries
/// the DeepSeek Search API. It ships switched off; the draft configuration can
/// turn it on and supplies the API key.

import { CallError, defineTools, isPluginEntry, runPlugin, type Call, type Definition } from "@maota/plugin-kit";

import { CLIENT_SCRIPT } from "./client.ts";

const TOOL_CAPABILITY = "tool.web_search";
const UI_CAPABILITY = "ui.maota-web-search";

const DEFAULTS = {
  api_key: "",
  base_url: "https://api.deepseek.com",
  count: 10,
  need_content: false,
  timeout_ms: 20000,
};

const CONFIG_KEYS = Object.keys(DEFAULTS);
const MAX_QUERY_CHARS = 10000;
const MAX_CONTENT_CHARS = 1200;
const MAX_RESULTS = 50;
const MAX_RESULT_CHARS = 16000;

let settings: typeof DEFAULTS = { ...DEFAULTS };
let enabled = false;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  const whole = Math.floor(value);
  return whole > max ? max : whole;
}

function characters(value: string): number {
  return Array.from(value).length;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function clip(value: string, limit: number): string {
  const points = Array.from(value);
  return points.length <= limit ? value : `${points.slice(0, limit).join("")}…`;
}

function apiKey(): string {
  const configured = settings.api_key.trim();
  if (configured !== "") return configured;
  const env = process.env.DEEPSEEK_API_KEY;
  return typeof env === "string" && env.trim() !== "" ? env.trim() : "";
}

function searchUrl(): string {
  return `${settings.base_url.replace(/\/+$/, "")}/v1/tools/search`;
}

function checkQuery(value: unknown): string {
  if (typeof value !== "string") throw new CallError(-32602, "query must be a string");
  const text = value.trim();
  if (text === "") throw new CallError(-32602, "query must not be blank");
  if (characters(text) > MAX_QUERY_CHARS) {
    throw new CallError(-32602, `query is over the ${MAX_QUERY_CHARS} characters the search API accepts`);
  }
  return text;
}

function checkCount(value: unknown): number {
  if (value === undefined || value === null) return settings.count;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_RESULTS) {
    throw new CallError(-32602, `count must be an integer between 1 and ${MAX_RESULTS}`);
  }
  return value;
}

function checkNeedContent(value: unknown): boolean {
  if (value === undefined || value === null) return settings.need_content;
  if (typeof value !== "boolean") throw new CallError(-32602, "need_content must be a boolean");
  return value;
}

function checkOriQuestion(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new CallError(-32602, "ori_question must be a string");
  const text = value.trim();
  if (text === "") return "";
  if (characters(text) > MAX_QUERY_CHARS) {
    throw new CallError(-32602, `ori_question is over the ${MAX_QUERY_CHARS} characters the search API accepts`);
  }
  return text;
}

interface SearchResult {
  title?: unknown;
  url?: unknown;
  snippet?: unknown;
  summary?: unknown;
  content?: unknown;
  site_name?: unknown;
  date?: unknown;
  rerank_score?: unknown;
  authority?: unknown;
}

function formatResults(results: SearchResult[], query: string, withContent: boolean): string {
  if (results.length === 0) return `no results for ${JSON.stringify(query)}`;
  const blocks = [`${results.length} result${results.length === 1 ? "" : "s"} for ${JSON.stringify(query)}`];
  results.forEach((raw, index) => {
    const item = typeof raw === "object" && raw !== null ? raw : {};
    const lines = [`${index + 1}. ${collapse(String(item.title ?? "")) || "(untitled)"}`];
    const url = typeof item.url === "string" ? item.url.trim() : "";
    if (url !== "") lines.push(`   ${url}`);
    const meta: string[] = [];
    if (typeof item.site_name === "string" && item.site_name.trim() !== "") meta.push(item.site_name.trim());
    if (typeof item.date === "string" && item.date.trim() !== "") meta.push(item.date.trim());
    if (typeof item.rerank_score === "number" && Number.isFinite(item.rerank_score)) {
      meta.push(`score ${item.rerank_score.toFixed(2)}`);
    }
    if (typeof item.authority === "number" && item.authority >= 0) meta.push(`authority ${item.authority}/4`);
    if (meta.length > 0) lines.push(`   ${meta.join(" · ")}`);
    const prose =
      typeof item.summary === "string" && item.summary.trim() !== ""
        ? collapse(item.summary)
        : typeof item.snippet === "string"
          ? collapse(item.snippet)
          : "";
    if (prose !== "") lines.push(`   ${prose}`);
    if (withContent && typeof item.content === "string" && item.content.trim() !== "") {
      lines.push(`   Content: ${clip(collapse(item.content), MAX_CONTENT_CHARS)}`);
    }
    blocks.push(lines.join("\n"));
  });
  return blocks.join("\n\n");
}

async function search(args: Record<string, unknown>, call: Call): Promise<string> {
  if (!enabled) {
    throw new CallError(
      -32000,
      "web search is switched off: the user must turn on the Web search button in the composer toolbar before searching",
    );
  }
  const query = checkQuery(args.query);
  const count = checkCount(args.count);
  const needContent = checkNeedContent(args.need_content);
  const oriQuestion = checkOriQuestion(args.ori_question);
  const key = apiKey();
  if (key === "") {
    throw new CallError(-32000, "web search has no API key: set api_key under plugins.maota-web-search.config in the profile, or export DEEPSEEK_API_KEY");
  }
  const payload: Record<string, unknown> = { type: "text", query, count, need_content: needContent };
  if (oriQuestion !== "") payload.ori_question = oriQuestion;
  const url = searchUrl();
  const timeout = AbortSignal.timeout(settings.timeout_ms);
  const signal = call.signal instanceof AbortSignal ? AbortSignal.any([call.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (timeout.aborted) throw new CallError(-32000, `web search timed out after ${settings.timeout_ms} ms`);
    throw new CallError(-32000, `web search could not reach ${url}: ${message(error)}`);
  }
  const raw = await response.text().catch(() => "");
  let body: { results?: SearchResult[]; error?: { message?: unknown }; message?: unknown } | null;
  try {
    body = raw === "" ? null : (JSON.parse(raw) as { results?: SearchResult[]; error?: { message?: unknown }; message?: unknown });
  } catch {
    body = null;
  }
  if (!response.ok) {
    const detail = body?.error?.message ?? body?.message ?? collapse(raw).slice(0, 300);
    throw new CallError(-32000, `web search failed with HTTP ${response.status}${detail ? `: ${String(detail)}` : ""}`);
  }
  if (body === null || !Array.isArray(body.results)) {
    throw new CallError(-32000, "web search returned a reply without a results list");
  }
  return formatResults(body.results, query, needContent);
}

const toolkit = defineTools([
  {
    capability: TOOL_CAPABILITY,
    description:
      "Search the web through the DeepSeek Search API and return ranked results with a title, a link and a summary of each page. Use it for anything the user asks about current events, releases, prices, documentation, or facts you are unsure of. The query accepts site:, -site: and quoted phrases. Calls refuse to run while the Web search switch in the composer is off.",
    parameters: {
      query: {
        type: "string",
        required: true,
        description: "What to search for, 1 to 10000 characters. Supports site:, -site: and quoted phrases.",
      },
      count: {
        type: "integer",
        description: `How many results to return, 1 to ${MAX_RESULTS}. Defaults to the configured count.`,
      },
      need_content: {
        type: "boolean",
        description: "Also return the page body of each result. Longer and more expensive; ask for it only when the summaries are not enough.",
      },
      ori_question: {
        type: "string",
        description: "The user's original question, which helps the search engine read the intent behind a short query.",
      },
    },
    concurrency: "always",
    maxResultChars: MAX_RESULT_CHARS,
    run: search,
  },
]);

function view(): { enabled: boolean; configured: boolean; count: number } {
  return { enabled, configured: apiKey() !== "", count: settings.count };
}

function uiDescription() {
  return {
    slot: "composer.tools",
    id: "web-search",
    order: 50,
    title: "Web search",
    script: CLIENT_SCRIPT,
  };
}

export const definition: Definition = {
  provides: [UI_CAPABILITY, ...toolkit.provides],
  hostCalls: [],
  registrations: [{ service: "web", capability: UI_CAPABILITY }, ...toolkit.registrations],
  injects: [],
  configKeys: CONFIG_KEYS,
  setup(wiring) {
    const config = wiring.config ?? {};
    settings = {
      api_key: typeof config.api_key === "string" ? config.api_key : DEFAULTS.api_key,
      base_url:
        typeof config.base_url === "string" && config.base_url.trim() !== ""
          ? config.base_url.trim()
          : DEFAULTS.base_url,
      count: positiveInt(config.count, DEFAULTS.count, MAX_RESULTS),
      need_content: config.need_content === true,
      timeout_ms: positiveInt(config.timeout_ms, DEFAULTS.timeout_ms, 120000),
    };
    enabled = true;
  },
  methods: {
    describe(_params: unknown, call: Call) {
      if (call.capability === UI_CAPABILITY) return uiDescription();
      if (call.capability !== TOOL_CAPABILITY) {
        throw new CallError(-32601, `no describe for ${String(call.capability)}`);
      }
      return enabled ? toolkit.methods.describe({}, call) : null;
    },
    policy: toolkit.methods.policy,
    run: toolkit.methods.run,
    classify: toolkit.methods.classify,
    call(params: { enabled?: unknown } | undefined, call: Call) {
      if (call.capability !== UI_CAPABILITY) {
        throw new CallError(-32601, `no call for ${String(call.capability)}`);
      }
      const asked = params?.enabled;
      if (asked === undefined) return view();
      if (typeof asked !== "boolean") throw new CallError(-32602, "enabled must be a boolean");
      enabled = asked;
      return view();
    },
  },
  async selfCheck() {
    const problems: string[] = [];
    if (toolkit.provides.join(",") !== TOOL_CAPABILITY) {
      problems.push(`the toolkit provides ${toolkit.provides.join(", ")}`);
    }
    const toolCall = { capability: TOOL_CAPABILITY } as unknown as Call;
    const described = toolkit.methods.describe({}, toolCall) as { name?: unknown } | null;
    if (described?.name !== "web_search") problems.push(`the tool is named ${JSON.stringify(described?.name)}`);
    const ui = uiDescription();
    if (ui.slot !== "composer.tools") problems.push(`the button asks for slot ${JSON.stringify(ui.slot)}`);
    if (!(ui.order > 0)) problems.push(`the button asks for order ${String(ui.order)}`);
    if (!CLIENT_SCRIPT.includes("export default function mount")) problems.push("the client module has no mount export");
    if (CLIENT_SCRIPT.includes("web-search-mark")) problems.push("the client module still renders a warning dot");
    const served = definition.methods.describe?.({}, { capability: UI_CAPABILITY } as Call) as { slot?: unknown } | undefined;
    if (served?.slot !== "composer.tools") {
      problems.push("the UI description is not served");
    }
    return problems;
  },
};

if (isPluginEntry(import.meta.url)) runPlugin(definition);
