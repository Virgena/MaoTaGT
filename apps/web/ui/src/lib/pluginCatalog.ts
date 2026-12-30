/// User-facing words for the plugins that ship with MaoTa: a short name, a
/// plain description and the group it belongs to, in both languages. Unknown
/// plugins fall back to the package metadata the host reads.

import type { IconName } from "maotaui/icons";

import { tr, type MessageKey } from "./i18n.ts";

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
  nameKey: MessageKey;
  descriptionKey: MessageKey;
  /// Whether the plugin belongs in the Important components folder. Official
  /// plugins are listed there unless they are optional add-ons.
  important?: boolean;
}

const CATALOG: Record<string, CatalogEntry> = {
  "agent-core": {
    category: "conversation",
    nameKey: "pluginCatalogAgentCoreName",
    descriptionKey: "pluginCatalogAgentCoreDescription",
  },
  "agent-runner": {
    category: "conversation",
    nameKey: "pluginCatalogAgentRunnerName",
    descriptionKey: "pluginCatalogAgentRunnerDescription",
  },
  "context-agent-instructions": {
    category: "conversation",
    nameKey: "pluginCatalogContextAgentInstructionsName",
    descriptionKey: "pluginCatalogContextAgentInstructionsDescription",
  },
  "memory": {
    category: "conversation",
    nameKey: "pluginCatalogMemoryName",
    descriptionKey: "pluginCatalogMemoryDescription",
  },
  "system-prompt": {
    category: "conversation",
    nameKey: "pluginCatalogSystemPromptName",
    descriptionKey: "pluginCatalogSystemPromptDescription",
  },
  "model-router": {
    category: "models",
    nameKey: "pluginCatalogModelRouterName",
    descriptionKey: "pluginCatalogModelRouterDescription",
  },
  "model-openai": {
    category: "models",
    nameKey: "pluginCatalogModelOpenaiName",
    descriptionKey: "pluginCatalogModelOpenaiDescription",
  },
  "model-anthropic": {
    category: "models",
    nameKey: "pluginCatalogModelAnthropicName",
    descriptionKey: "pluginCatalogModelAnthropicDescription",
  },
  "tools": {
    category: "tools",
    nameKey: "pluginCatalogToolsName",
    descriptionKey: "pluginCatalogToolsDescription",
  },
  "tool-fs": {
    category: "tools",
    nameKey: "pluginCatalogToolFsName",
    descriptionKey: "pluginCatalogToolFsDescription",
  },
  "tool-fs-search": {
    category: "tools",
    nameKey: "pluginCatalogToolFsSearchName",
    descriptionKey: "pluginCatalogToolFsSearchDescription",
  },
  "tool-pwsh": {
    category: "tools",
    nameKey: "pluginCatalogToolPwshName",
    descriptionKey: "pluginCatalogToolPwshDescription",
  },
  "pwsh-local": {
    category: "tools",
    nameKey: "pluginCatalogPwshLocalName",
    descriptionKey: "pluginCatalogPwshLocalDescription",
  },
  "tool-jobs": {
    category: "tools",
    nameKey: "pluginCatalogToolJobsName",
    descriptionKey: "pluginCatalogToolJobsDescription",
  },
  "tool-skill": {
    category: "tools",
    nameKey: "pluginCatalogToolSkillName",
    descriptionKey: "pluginCatalogToolSkillDescription",
  },
  "tool-subagent": {
    category: "tools",
    nameKey: "pluginCatalogToolSubagentName",
    descriptionKey: "pluginCatalogToolSubagentDescription",
  },
  "tool-todo": {
    category: "tools",
    nameKey: "pluginCatalogToolTodoName",
    descriptionKey: "pluginCatalogToolTodoDescription",
  },
  "tool-cron": {
    category: "data",
    nameKey: "pluginCatalogToolCronName",
    descriptionKey: "pluginCatalogToolCronDescription",
  },
  "permission": {
    category: "tools",
    nameKey: "pluginCatalogPermissionName",
    descriptionKey: "pluginCatalogPermissionDescription",
  },
  "skill": {
    category: "skills",
    nameKey: "pluginCatalogSkillName",
    descriptionKey: "pluginCatalogSkillDescription",
  },
  "skill-bundled": {
    category: "skills",
    nameKey: "pluginCatalogSkillBundledName",
    descriptionKey: "pluginCatalogSkillBundledDescription",
  },
  "skill-filesystem": {
    category: "skills",
    nameKey: "pluginCatalogSkillFilesystemName",
    descriptionKey: "pluginCatalogSkillFilesystemDescription",
  },
  "maota-web-search": {
    category: "skills",
    nameKey: "pluginCatalogMaotaWebSearchName",
    descriptionKey: "pluginCatalogMaotaWebSearchDescription",
    important: false,
  },
  "web": {
    category: "skills",
    nameKey: "pluginCatalogWebName",
    descriptionKey: "pluginCatalogWebDescription",
  },
  "hooks": {
    category: "skills",
    nameKey: "pluginCatalogHooksName",
    descriptionKey: "pluginCatalogHooksDescription",
  },
  "i18n": {
    category: "data",
    nameKey: "pluginCatalogI18nName",
    descriptionKey: "pluginCatalogI18nDescription",
  },
  "hmr": {
    category: "skills",
    nameKey: "pluginCatalogHmrName",
    descriptionKey: "pluginCatalogHmrDescription",
  },
  "session": {
    category: "data",
    nameKey: "pluginCatalogSessionName",
    descriptionKey: "pluginCatalogSessionDescription",
  },
  "workspace": {
    category: "data",
    nameKey: "pluginCatalogWorkspaceName",
    descriptionKey: "pluginCatalogWorkspaceDescription",
  },
  "settings": {
    category: "data",
    nameKey: "pluginCatalogSettingsName",
    descriptionKey: "pluginCatalogSettingsDescription",
  },
  "git": {
    category: "data",
    nameKey: "pluginCatalogGitName",
    descriptionKey: "pluginCatalogGitDescription",
  },
  "schedule": {
    category: "data",
    nameKey: "pluginCatalogScheduleName",
    descriptionKey: "pluginCatalogScheduleDescription",
  },
  "jobs": {
    category: "data",
    nameKey: "pluginCatalogJobsName",
    descriptionKey: "pluginCatalogJobsDescription",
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
  return { name: tr(lang, entry.nameKey), description: tr(lang, entry.descriptionKey) };
}

export function pluginCategory(id: string): PluginCategory {
  return CATALOG[id]?.category ?? "extensions";
}

export function isImportantPlugin(id: string): boolean {
  return CATALOG[id]?.important !== false;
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
