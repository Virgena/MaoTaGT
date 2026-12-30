/// User-facing words for the plugins that ship with MaoTa: a short name, a
/// plain description and the group it belongs to, in both languages. Unknown
/// plugins fall back to the package metadata the host reads.

import type { IconName } from "maotaui/icons";

import type { MessageKey } from "./i18n.ts";

export type PluginCategory =
  | "conversation"
  | "models"
  | "tools"
  | "skills"
  | "data"
  | "extensions";

export type PluginTab = "intro" | "config" | "about";

export interface PluginCopy {
  name: string;
  description: string;
}

interface CatalogEntry {
  category: PluginCategory;
  zh: PluginCopy;
  en: PluginCopy;
}

const CATALOG: Record<string, CatalogEntry> = {
  "agent-core": {
    category: "conversation",
    zh: { name: "对话引擎", description: "驱动模型思考、调用工具并生成回复。" },
    en: { name: "Conversation engine", description: "Runs the model loop: thinking, tool calls and replies." },
  },
  "agent-runner": {
    category: "conversation",
    zh: { name: "运行调度", description: "按会话排队，让每轮对话顺序执行。" },
    en: { name: "Run scheduler", description: "Queues turns per session so conversations run in order." },
  },
  "context-agent-instructions": {
    category: "conversation",
    zh: { name: "项目说明", description: "自动读取 AGENTS.md 和 CLAUDE.md 作为对话背景。" },
    en: { name: "Project instructions", description: "Loads AGENTS.md and CLAUDE.md into the chat context." },
  },
  memory: {
    category: "conversation",
    zh: { name: "持久记忆", description: "跨会话记住你的偏好和项目约定。" },
    en: { name: "Memory", description: "Remembers your preferences and project conventions across chats." },
  },
  "system-prompt": {
    category: "conversation",
    zh: { name: "系统提示词", description: "为每次对话设定基础行为和语气。" },
    en: { name: "System prompt", description: "Sets the base instructions and tone for every chat." },
  },
  "model-router": {
    category: "models",
    zh: { name: "模型路由", description: "管理模型供应商、可用模型和默认模型。" },
    en: { name: "Model routing", description: "Manages providers, available models and the default model." },
  },
  "model-openai": {
    category: "models",
    zh: { name: "OpenAI 模型", description: "接入 OpenAI 及兼容接口的模型。" },
    en: { name: "OpenAI models", description: "Connects OpenAI and OpenAI-compatible models." },
  },
  "model-anthropic": {
    category: "models",
    zh: { name: "Anthropic 模型", description: "接入 Claude 系列模型。" },
    en: { name: "Anthropic models", description: "Connects Claude models through the Anthropic API." },
  },
  tools: {
    category: "tools",
    zh: { name: "工具注册表", description: "汇总模型可以调用的全部工具。" },
    en: { name: "Tool registry", description: "Collects every tool the model can call." },
  },
  "tool-fs": {
    category: "tools",
    zh: { name: "文件读写", description: "让模型读取、写入和编辑文件。" },
    en: { name: "File access", description: "Lets the model read, write and edit files." },
  },
  "tool-fs-search": {
    category: "tools",
    zh: { name: "文件搜索", description: "按文件名或内容查找文件。" },
    en: { name: "File search", description: "Finds files by name or content." },
  },
  "tool-pwsh": {
    category: "tools",
    zh: { name: "终端工具", description: "让模型执行命令行。" },
    en: { name: "Terminal tool", description: "Lets the model run terminal commands." },
  },
  "pwsh-local": {
    category: "tools",
    zh: { name: "本地命令行", description: "通过本机 PowerShell 执行命令。" },
    en: { name: "Local shell", description: "Runs commands with the local PowerShell." },
  },
  "tool-jobs": {
    category: "tools",
    zh: { name: "后台任务工具", description: "让模型查看和停止后台任务。" },
    en: { name: "Background task tools", description: "Lets the model inspect and stop background tasks." },
  },
  "tool-skill": {
    category: "tools",
    zh: { name: "技能工具", description: "让模型按需加载技能说明。" },
    en: { name: "Skill tool", description: "Lets the model load skill instructions on demand." },
  },
  "tool-subagent": {
    category: "tools",
    zh: { name: "子代理", description: "把子任务交给拥有独立上下文的代理处理。" },
    en: { name: "Subagents", description: "Hands subtasks to an agent with its own context." },
  },
  "tool-todo": {
    category: "tools",
    zh: { name: "任务清单", description: "让模型记录和更新任务计划。" },
    en: { name: "To-do list", description: "Lets the model track a task plan." },
  },
  "tool-cron": {
    category: "data",
    zh: { name: "定时任务工具", description: "让模型创建和管理定时任务。" },
    en: { name: "Scheduled task tools", description: "Lets the model create and manage scheduled tasks." },
  },
  permission: {
    category: "tools",
    zh: { name: "权限确认", description: "执行敏感操作前先征求你的同意。" },
    en: { name: "Permission prompts", description: "Asks for your approval before sensitive actions." },
  },
  skill: {
    category: "skills",
    zh: { name: "技能注册表", description: "汇总可用技能，供你和模型选用。" },
    en: { name: "Skill registry", description: "Collects available skills for you and the model." },
  },
  "skill-bundled": {
    category: "skills",
    zh: { name: "内置技能", description: "随应用提供的开箱即用技能。" },
    en: { name: "Built-in skills", description: "Skills that ship with the app and work out of the box." },
  },
  "skill-filesystem": {
    category: "skills",
    zh: { name: "本地技能", description: "读取项目和用户目录里的自定义技能。" },
    en: { name: "Local skills", description: "Loads custom skills from your project and user folders." },
  },
  "maota-web-search": {
    category: "skills",
    zh: { name: "网络搜索", description: "让模型联网检索资料，默认关闭，可在输入框或设置中开启。" },
    en: { name: "Web search", description: "Lets the model search the web; off by default, toggled from the composer or settings." },
  },
  web: {
    category: "skills",
    zh: { name: "网页界面", description: "提供桌面应用和浏览器中的 MaoTa 界面。" },
    en: { name: "Web interface", description: "Serves the MaoTa interface in the desktop app and browser." },
  },
  hooks: {
    category: "skills",
    zh: { name: "钩子引擎", description: "在对话的关键节点运行自定义命令或扩展。" },
    en: { name: "Hooks engine", description: "Runs custom commands and extensions at key conversation points." },
  },
  i18n: {
    category: "data",
    zh: { name: "界面语言", description: "提供多语言文案与语言切换。" },
    en: { name: "Interface language", description: "Provides translated copy and language switching." },
  },
  hmr: {
    category: "skills",
    zh: { name: "开发热重载", description: "开发插件时，修改源码后自动重启插件。" },
    en: { name: "Dev hot reload", description: "Restarts plugins when their source changes during development." },
  },
  session: {
    category: "data",
    zh: { name: "会话存储", description: "保存对话记录、标题和工作目录。" },
    en: { name: "Chat history", description: "Stores conversations, titles and working directories." },
  },
  workspace: {
    category: "data",
    zh: { name: "项目工作区", description: "管理项目列表、置顶和归档。" },
    en: { name: "Workspaces", description: "Manages projects, pins and archives." },
  },
  settings: {
    category: "data",
    zh: { name: "应用设置", description: "保存主题、语言等个人偏好。" },
    en: { name: "App settings", description: "Stores preferences such as theme and language." },
  },
  git: {
    category: "data",
    zh: { name: "Git 集成", description: "查看分支状态、切换分支并创建 worktree。" },
    en: { name: "Git integration", description: "Shows branch status, switches branches and creates worktrees." },
  },
  schedule: {
    category: "data",
    zh: { name: "定时任务", description: "按计划发送提醒或运行自动化。" },
    en: { name: "Scheduled tasks", description: "Sends reminders and runs automations on a schedule." },
  },
  jobs: {
    category: "data",
    zh: { name: "后台任务", description: "集中登记和管理长时间运行的任务。" },
    en: { name: "Background tasks", description: "Tracks and manages long-running background work." },
  },
};

export const CATEGORY_ORDER: PluginCategory[] = [
  "conversation",
  "models",
  "tools",
  "skills",
  "data",
  "extensions",
];

export const CATEGORY_ICONS: Record<PluginCategory, IconName> = {
  conversation: "bot",
  models: "brain",
  tools: "wrench",
  skills: "sparkles",
  data: "database",
  extensions: "puzzle",
};

export const CATEGORY_KEYS: Record<PluginCategory, MessageKey> = {
  conversation: "pluginCategoryConversation",
  models: "pluginCategoryModels",
  tools: "pluginCategoryTools",
  skills: "pluginCategorySkills",
  data: "pluginCategoryData",
  extensions: "pluginCategoryExtensions",
};

export function pluginCopy(id: string, lang: string): PluginCopy | null {
  const entry = CATALOG[id];
  if (entry === undefined) return null;
  return lang.toLowerCase().startsWith("zh") ? entry.zh : entry.en;
}

export function pluginCategory(id: string): PluginCategory {
  return CATALOG[id]?.category ?? "extensions";
}

/// A plugin counts as configurable when this build has a schema for it or the
/// profile carries at least one editable value for it.
export function isPluginConfigurable(
  id: string,
  config: readonly { secret: boolean; value: unknown }[] | undefined,
): boolean {
  if ((CONFIG_SCHEMAS[id]?.length ?? 0) > 0) return true;
  return (config ?? []).some(
    (field) =>
      field.secret ||
      typeof field.value === "string" ||
      typeof field.value === "number" ||
      typeof field.value === "boolean",
  );
}

export interface ConfigFieldSchema {
  key: string;
  type: "string" | "number" | "boolean" | "secret";
  fallback?: unknown;
  label: MessageKey;
  hint?: MessageKey;
}

/// Settings whose meaning the package manifest does not carry: the user plugin
/// reads these keys and its README documents them.
export const CONFIG_SCHEMAS: Record<string, ConfigFieldSchema[]> = {
  hooks: [
    {
      key: "max_context_chars",
      type: "number",
      fallback: 4000,
      label: "pluginConfigHooksMaxContextChars",
      hint: "pluginConfigHooksMaxContextCharsHint",
    },
    { key: "parallel", type: "boolean", fallback: true, label: "pluginConfigHooksParallel" },
    {
      key: "strict",
      type: "boolean",
      fallback: true,
      label: "pluginConfigHooksStrict",
      hint: "pluginConfigHooksStrictHint",
    },
  ],
  "maota-web-search": [
    {
      key: "api_key",
      type: "secret",
      label: "pluginConfigWebSearchApiKey",
      hint: "pluginConfigWebSearchApiKeyHint",
    },
    {
      key: "base_url",
      type: "string",
      fallback: "https://api.deepseek.com",
      label: "pluginConfigWebSearchBaseUrl",
    },
    { key: "count", type: "number", fallback: 10, label: "pluginConfigWebSearchCount" },
    {
      key: "need_content",
      type: "boolean",
      fallback: false,
      label: "pluginConfigWebSearchNeedContent",
    },
    { key: "timeout_ms", type: "number", fallback: 20000, label: "pluginConfigWebSearchTimeout" },
  ],
};
