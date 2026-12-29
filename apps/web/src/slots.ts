export const WEB_SLOTS = ["composer.card", "composer.tools", "composer.actions"] as const;

export type WebSlot = (typeof WEB_SLOTS)[number];

export function isWebSlot(value: string): value is WebSlot {
  return (WEB_SLOTS as readonly string[]).includes(value);
}
