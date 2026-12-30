import type { useT } from "../lib/i18n.ts";
import type { MessageKey } from "../lib/i18n.ts";

export type Translate = ReturnType<typeof useT>;

const SOURCE_KEYS: Record<string, MessageKey> = {
  bundled: "pluginSourceBundled",
  custom: "pluginSourceCustom",
  project: "pluginSourceProject",
  user: "pluginSourceUser",
};

export function sourceLabel(source: string, t: Translate): string {
  const key = SOURCE_KEYS[source];
  return key === undefined ? source : t(key);
}
