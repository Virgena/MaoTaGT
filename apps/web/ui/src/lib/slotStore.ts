import type { ReactNode } from "react";

import { isWebSlot, type WebSlot } from "../../../src/slots.ts";

export type SlotName = WebSlot;

export interface PluginContext {
  capability: string;
  rpc: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  call: (params?: unknown) => Promise<unknown>;
}

export type MountFn = (el: HTMLElement, api: PluginContext) => void | (() => void);

type AnyProps = Record<string, unknown>;

export interface ContributionEntry {
  id: string;
  priority?: number;
  order?: number;
  plugin?: string;
  render?: (props: AnyProps) => ReactNode;
  mount?: MountFn;
}

export interface Contribution {
  slot: SlotName;
  id: string;
  plugin: string | undefined;
  priority: number;
  order: number;
  seq: number;
  render?: (props: AnyProps) => ReactNode;
  mount?: MountFn;
}

export const SLOT_KIND: Record<SlotName, "single" | "list"> = {
  "composer.card": "single",
  "composer.tools": "list",
  "composer.actions": "list",
};

const contributions = new Map<SlotName, Contribution[]>();
const failures = new Map<string, string>();
const listeners = new Set<() => void>();
const snapshots = new Map<SlotName, Contribution[]>();
let failureSnapshot: Array<{ key: string; message: string }> | null = null;
let seq = 0;

export function keyOf(entry: Pick<Contribution, "slot" | "id" | "plugin">): string {
  return `${entry.slot}:${entry.id}:${entry.plugin ?? "official"}`;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emit(): void {
  snapshots.clear();
  failureSnapshot = null;
  for (const listener of [...listeners]) listener();
}

export function snapshot(slot: SlotName): Contribution[] {
  const cached = snapshots.get(slot);
  if (cached !== undefined) return cached;
  const entries = contributions.get(slot) ?? [];
  const sorted = [...entries].sort(
    (left, right) => left.priority - right.priority || left.order - right.order || left.seq - right.seq,
  );
  snapshots.set(slot, sorted);
  return sorted;
}

export function registerContribution(slot: SlotName, entry: ContributionEntry): () => void {
  if (!isWebSlot(slot)) throw new Error(`unknown slot: ${String(slot)}`);
  if (entry.id.trim() === "") throw new Error("a contribution needs an id");
  if (entry.render === undefined && entry.mount === undefined) {
    throw new Error(`contribution ${entry.id} needs render or mount`);
  }
  const list = contributions.get(slot) ?? [];
  const previous = list.find((item) => item.id === entry.id && item.plugin === entry.plugin);
  const sequential = (seq += 1);
  const contribution: Contribution = {
    slot,
    id: entry.id,
    plugin: entry.plugin,
    priority: entry.priority ?? (entry.plugin === undefined ? 100 : 50),
    order: entry.order ?? 0,
    seq: sequential,
    ...(entry.render === undefined ? {} : { render: entry.render }),
    ...(entry.mount === undefined ? {} : { mount: entry.mount }),
  };
  contributions.set(slot, [...list.filter((item) => item !== previous), contribution]);
  failures.delete(keyOf(contribution));
  emit();
  return () => {
    const current = contributions.get(slot) ?? [];
    if (!current.includes(contribution)) return;
    contributions.set(slot, current.filter((item) => item !== contribution));
    failures.delete(keyOf(contribution));
    emit();
  };
}

export function registerOfficial(slot: SlotName, entry: ContributionEntry): () => void {
  return registerContribution(slot, { ...entry, plugin: undefined, priority: entry.priority ?? 100 });
}

export function unregisterByPlugin(plugin: string): void {
  let changed = false;
  for (const [slot, list] of contributions) {
    const removed = list.filter((item) => item.plugin === plugin);
    if (removed.length === 0) continue;
    for (const item of removed) failures.delete(keyOf(item));
    contributions.set(slot, list.filter((item) => item.plugin !== plugin));
    changed = true;
  }
  if (changed) emit();
}

export function recordFailure(key: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  failures.set(key, message);
  console.error(`MaoTa UI: ${key} failed and fell back: ${message}`);
  emit();
}

export function isFailed(key: string): boolean {
  return failures.has(key);
}

export function slotFailures(): Array<{ key: string; message: string }> {
  if (failureSnapshot === null) {
    failureSnapshot = [...failures.entries()].map(([key, message]) => ({ key, message }));
  }
  return failureSnapshot;
}

export function clearFailures(): void {
  if (failures.size === 0) return;
  failures.clear();
  emit();
}

export function pickSingle(slot: SlotName): Contribution | undefined {
  return snapshot(slot).find((entry) => !failures.has(keyOf(entry)));
}

export interface SlotCell {
  id: string;
  entries: Contribution[];
  pick: Contribution | undefined;
}

export function pickCells(slot: SlotName): SlotCell[] {
  const cells = new Map<string, Contribution[]>();
  for (const entry of snapshot(slot)) {
    cells.set(entry.id, [...(cells.get(entry.id) ?? []), entry]);
  }
  return [...cells.entries()]
    .map(([id, entries]) => {
      const sorted = [...entries].sort(
        (left, right) => left.priority - right.priority || left.order - right.order || left.seq - right.seq,
      );
      return {
        id,
        entries: sorted,
        pick: sorted.find((entry) => !failures.has(keyOf(entry))),
      };
    })
    .sort((left, right) => {
      const one = left.entries[0]!;
      const other = right.entries[0]!;
      return one.order - other.order || one.priority - other.priority || one.seq - other.seq;
    });
}

export function slotSnapshot(): Array<{ slot: string; id: string; plugin: string; priority: number; order: number }> {
  return [...contributions.entries()].flatMap(([slot, list]) =>
    list.map((item) => ({
      slot,
      id: item.id,
      plugin: item.plugin ?? "official",
      priority: item.priority,
      order: item.order,
    })),
  );
}
