/// The typed extension points of the web interface.
///
/// Official parts of the interface register through this same registry, so an
/// official component is only a default occupant: a plugin entry with a lower
/// priority number takes its place, and a plugin that throws or fails to mount
/// falls back to the next occupant (the official one), instead of leaving a
/// hole in the page. See `docs/user/plugins.md`.

import {
    Component,
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type ErrorInfo,
    type ReactNode,
} from "react";

import { call } from "./rpc.ts";

export type SlotName = "composer.card" | "composer.tools" | "composer.actions";

const SLOT_KIND: Record<SlotName, "single" | "list"> = {
    "composer.card": "single",
    "composer.tools": "list",
    "composer.actions": "list",
};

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

interface Contribution {
    slot: SlotName;
    id: string;
    plugin: string | undefined;
    priority: number;
    order: number;
    seq: number;
    render?: (props: AnyProps) => ReactNode;
    mount?: MountFn;
}

const contributions = new Map<SlotName, Contribution[]>();
const listeners = new Set<() => void>();
const snapshots = new Map<SlotName, Contribution[]>();
const failures = new Map<string, string>();
let seq = 0;

function keyOf(entry: Contribution): string {
    return `${entry.slot}:${entry.id}:${entry.plugin ?? "official"}`;
}

function emit(): void {
    snapshots.clear();
    for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function snapshot(slot: SlotName): Contribution[] {
    const cached = snapshots.get(slot);
    if (cached !== undefined) return cached;
    const entries = contributions.get(slot) ?? [];
    const sorted = [...entries].sort(
        (left, right) => left.priority - right.priority || left.order - right.order || left.seq - right.seq,
    );
    snapshots.set(slot, sorted);
    return sorted;
}

/// Registers a contribution for a slot. Re-registering the same `(slot, id,
/// plugin)` replaces the previous contribution and returns a disposer that
/// removes only this one. A lower `priority` number wins; `order` places list
/// entries left to right.
export function registerContribution(slot: SlotName, entry: ContributionEntry): () => void {
    if (!(slot in SLOT_KIND)) throw new Error(`unknown slot: ${slot}`);
    if (entry.id.trim() === "") throw new Error("a contribution needs an id");
    if (entry.render === undefined && entry.mount === undefined) {
        throw new Error(`contribution ${entry.id} needs render or mount`);
    }
    const list = contributions.get(slot) ?? [];
    const previous = list.find((item) => item.id === entry.id && item.plugin === entry.plugin);
    const sequential = seq += 1;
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

/// Official components use this entry point so they are marked as the fallback
/// occupant and sit behind plugin overrides with the default priority.
export function registerOfficial(slot: SlotName, entry: ContributionEntry): () => void {
    return registerContribution(slot, { ...entry, plugin: undefined, priority: entry.priority ?? 100 });
}

export function unregisterByPlugin(plugin: string): void {
    let changed = false;
    for (const [slot, list] of contributions) {
        const kept = list.filter((item) => item.plugin !== plugin);
        if (kept.length === list.length) continue;
        contributions.set(slot, kept);
        changed = true;
    }
    if (changed) emit();
}

function useSlot(slot: SlotName): Contribution[] {
    return useSyncExternalStore(
        subscribe,
        () => snapshot(slot),
        () => snapshot(slot),
    );
}

export function slotFailures(): Array<{ key: string; message: string }> {
    return [...failures.entries()].map(([key, message]) => ({ key, message }));
}

function recordFailure(key: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    failures.set(key, message);
    console.error(`MaoTa UI: ${key} failed and fell back: ${message}`);
}

function pluginContext(capability: string): PluginContext {
    return {
        capability,
        rpc: call,
        call: (params) => call("ui.call", { capability, params }),
    };
}

class EntryBoundary extends Component<
    { onError: (error: unknown) => void; children: ReactNode },
    { broken: boolean }
> {
    override state = { broken: false };

    static getDerivedStateFromError(): { broken: boolean } {
        return { broken: true };
    }

    override componentDidCatch(error: unknown, _info: ErrorInfo): void {
        this.props.onError(error);
    }

    override render(): ReactNode {
        if (this.state.broken) return null;
        return this.props.children;
    }
}

function MountHost({ entry }: { entry: Contribution }) {
    const host = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const el = host.current;
        const mount = entry.mount;
        if (el === null || mount === undefined) return;
        let dispose: void | (() => void);
        try {
            dispose = mount(el, pluginContext(entry.plugin ?? ""));
        } catch (error) {
            recordFailure(keyOf(entry), error);
            return;
        }
        return () => {
            if (typeof dispose === "function") {
                try {
                    dispose();
                } catch {
                    // A failing cleanup must not keep the next occupant from mounting.
                }
            }
            el.replaceChildren();
        };
    }, [entry]);
    return <span ref={host} style={{ display: "contents" }} />;
}

function renderContribution(entry: Contribution, props: AnyProps): ReactNode {
    if (entry.render !== undefined) return entry.render(props);
    return <MountHost entry={entry} />;
}

function EntryView({ entry, props }: { entry: Contribution; props: AnyProps }) {
    return (
        <div data-slot={entry.slot} data-slot-item="" data-plugin={entry.plugin ?? ""} style={{ display: "contents" }}>
            {renderContribution(entry, props)}
        </div>
    );
}

/// A single slot renders its best-ranked occupant. If that occupant throws, the
/// next-ranked occupant (normally the official one) is tried, and only when
/// every occupant has failed does the caller's fallback show.
export function SlotSingle({
    name,
    props,
    fallback = null,
}: {
    name: SlotName;
    props: AnyProps;
    fallback?: ReactNode;
}) {
    const entries = useSlot(name);
    const [failed, setFailed] = useState<string[]>([]);
    useEffect(() => {
        setFailed((previous) => {
            const live = previous.filter((key) => entries.some((entry) => keyOf(entry) === key));
            return live.length === previous.length ? previous : live;
        });
    }, [entries]);
    const pick = entries.find((entry) => !failed.includes(keyOf(entry)));
    if (pick === undefined) return <>{fallback}</>;
    const key = keyOf(pick);
    return (
        <EntryBoundary
            key={`${key}:${pick.seq}`}
            onError={(error) => {
                recordFailure(key, error);
                setFailed((previous) => (previous.includes(key) ? previous : [...previous, key]));
            }}
        >
            <EntryView entry={pick} props={props} />
        </EntryBoundary>
    );
}

interface Cell {
    id: string;
    entries: Contribution[];
}

/// A list slot groups candidates by id: the best-ranked entry for each id
/// occupies the cell, and the shadowed entries (the official one included) are
/// its fallbacks when the winner fails.
function cellsOf(entries: Contribution[]): Cell[] {
    const cells = new Map<string, Contribution[]>();
    for (const entry of entries) {
        cells.set(entry.id, [...(cells.get(entry.id) ?? []), entry]);
    }
    return [...cells.entries()]
        .map(([id, list]) => ({ id, entries: list }))
        .sort((left, right) => {
            const one = left.entries[0]!;
            const other = right.entries[0]!;
            return one.order - other.order || one.priority - other.priority || one.seq - other.seq;
        });
}

function CellView({ cell, props }: { cell: Cell; props: AnyProps }) {
    const [failed, setFailed] = useState<string[]>([]);
    useEffect(() => {
        setFailed((previous) => {
            const live = previous.filter((key) => cell.entries.some((entry) => keyOf(entry) === key));
            return live.length === previous.length ? previous : live;
        });
    }, [cell.entries]);
    const pick = cell.entries.find((entry) => !failed.includes(keyOf(entry)));
    if (pick === undefined) return null;
    const key = keyOf(pick);
    return (
        <EntryBoundary
            key={`${key}:${pick.seq}`}
            onError={(error) => {
                recordFailure(key, error);
                setFailed((previous) => (previous.includes(key) ? previous : [...previous, key]));
            }}
        >
            <EntryView entry={pick} props={props} />
        </EntryBoundary>
    );
}

/// A list slot renders one occupant per id, in order, each isolated so one bad
/// entry cannot take its neighbours down.
export function SlotList({
    name,
    props,
    fallback = null,
}: {
    name: SlotName;
    props: AnyProps;
    fallback?: ReactNode;
}) {
    const entries = useSlot(name);
    const cells = cellsOf(entries);
    if (cells.length === 0) return <>{fallback}</>;
    return (
        <div data-slot={name} style={{ display: "contents" }}>
            {cells.map((cell) => (
                <CellView key={cell.id} cell={cell} props={props} />
            ))}
        </div>
    );
}

declare global {
    interface Window {
        MaoTaUI?: {
            register(entry: { slot: SlotName; id: string; priority?: number; order?: number; plugin: string; mount: MountFn }): () => void;
            unregister(plugin: string): void;
            slots(): Array<{ slot: string; id: string; plugin: string; priority: number; order: number }>;
            failures(): Array<{ key: string; message: string }>;
        };
    }
}

if (typeof window !== "undefined") {
    window.MaoTaUI = {
        register: (entry) => registerContribution(entry.slot, { ...entry, plugin: entry.plugin }),
        unregister: unregisterByPlugin,
        slots: () =>
            [...contributions.entries()].flatMap(([slot, list]) =>
                list.map((item) => ({
                    slot,
                    id: item.id,
                    plugin: item.plugin ?? "official",
                    priority: item.priority,
                    order: item.order,
                })),
            ),
        failures: slotFailures,
    };
}
