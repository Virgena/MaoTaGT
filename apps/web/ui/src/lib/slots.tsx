import {
    Component,
    useEffect,
    useRef,
    useSyncExternalStore,
    type ErrorInfo,
    type ReactNode,
} from "react";

import { call } from "./rpc.ts";
import {
    keyOf,
    pickCells,
    pickSingle,
    recordFailure,
    registerContribution,
    slotFailures,
    slotSnapshot,
    snapshot,
    subscribe,
    unregisterByPlugin,
    type Contribution,
    type MountFn,
    type PluginContext,
    type SlotName,
} from "./slotStore.ts";

export { emit, subscribe, keyOf, registerContribution, registerOfficial, recordFailure, slotFailures, unregisterByPlugin } from "./slotStore.ts";
export type { Contribution, ContributionEntry, MountFn, PluginContext, SlotName } from "./slotStore.ts";

type AnyProps = Record<string, unknown>;

function useSlot(slot: SlotName): Contribution[] {
    return useSyncExternalStore(
        subscribe,
        () => snapshot(slot),
        () => snapshot(slot),
    );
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

export function SlotSingle({
    name,
    props,
    fallback = null,
}: {
    name: SlotName;
    props: AnyProps;
    fallback?: ReactNode;
}) {
    useSlot(name);
    const pick = pickSingle(name);
    if (pick === undefined) return <>{fallback}</>;
    const key = keyOf(pick);
    return (
        <EntryBoundary
            key={`${key}:${pick.seq}`}
            onError={(error) => recordFailure(key, error)}
        >
            <EntryView entry={pick} props={props} />
        </EntryBoundary>
    );
}

export function SlotList({
    name,
    props,
    fallback = null,
}: {
    name: SlotName;
    props: AnyProps;
    fallback?: ReactNode;
}) {
    useSlot(name);
    const cells = pickCells(name);
    if (cells.length === 0) return <>{fallback}</>;
    return (
        <div data-slot={name} style={{ display: "contents" }}>
            {cells.map((cell) => {
                const pick = cell.pick;
                if (pick === undefined) return null;
                const key = keyOf(pick);
                return (
                    <EntryBoundary key={`${cell.id}:${key}:${pick.seq}`} onError={(error) => recordFailure(key, error)}>
                        <EntryView entry={pick} props={props} />
                    </EntryBoundary>
                );
            })}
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
        slots: slotSnapshot,
        failures: slotFailures,
    };
}
