import { CONFIG_SCHEMAS } from "./pluginCatalog.ts";
import type { Translate } from "../components/pluginText.ts";
import type { PluginInfoView } from "./rpc.ts";

export interface ConfigFieldView {
  key: string;
  type: "string" | "number" | "boolean" | "secret";
  label: string;
  hint?: string;
  configured: boolean;
  overridden: boolean;
  fallback?: unknown;
  value: unknown;
}

/// The editable form fields for one plugin: curated labels for the keys this
/// build knows, then any other primitive config key the profile carries.
/// Values that cannot be edited from the page, such as arrays and objects, are
/// left out rather than shown read-only.
export function buildConfigFields(
  id: string,
  plugin: PluginInfoView | undefined,
  t: Translate,
): ConfigFieldView[] {
  const schema = CONFIG_SCHEMAS[id] ?? [];
  const hostFields = plugin?.config ?? [];
  const hostByKey = new Map(hostFields.map((field) => [field.key, field]));
  const list: ConfigFieldView[] = [];
  for (const entry of schema) {
    const host = hostByKey.get(entry.key);
    list.push({
      key: entry.key,
      type: entry.type,
      label: t(entry.label),
      ...(entry.hint === undefined ? {} : { hint: t(entry.hint) }),
      configured: host?.hasValue === true,
      overridden: host?.overridden === true,
      ...(entry.fallback === undefined ? {} : { fallback: entry.fallback }),
      value: host?.hasValue === true ? host.value : entry.fallback,
    });
  }
  for (const host of hostFields) {
    if (schema.some((entry) => entry.key === host.key)) continue;
    if (host.secret) {
      list.push({
        key: host.key,
        type: "secret",
        label: host.key,
        configured: host.hasValue,
        overridden: host.overridden,
        value: undefined,
      });
      continue;
    }
    const value = host.value;
    if (typeof value === "string") {
      list.push({ key: host.key, type: "string", label: host.key, configured: true, overridden: host.overridden, value });
    } else if (typeof value === "number") {
      list.push({ key: host.key, type: "number", label: host.key, configured: true, overridden: host.overridden, value });
    } else if (typeof value === "boolean") {
      list.push({ key: host.key, type: "boolean", label: host.key, configured: true, overridden: host.overridden, value });
    }
  }
  return list;
}
