import { useEffect, useRef, type RefObject } from "react";

type MaoHandler = (event: CustomEvent) => void;
type MaoHandlers = Record<string, MaoHandler>;

export function useMaoEvents(ref: RefObject<HTMLElement | null>, handlers: MaoHandlers): void {
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const entries = Object.entries(handlers);
    for (const [name, fn] of entries) node.addEventListener(name, fn as EventListener);
    return () => {
      for (const [name, fn] of entries) node.removeEventListener(name, fn as EventListener);
    };
  });
}

export function maoValue(event: CustomEvent): string {
  return String((event.detail as { value?: unknown }).value ?? "");
}

export function useMaoInput(onValue: (value: string) => void): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null);
  useMaoEvents(ref, { "mt-input": (event) => onValue(maoValue(event)) });
  return ref;
}

export function useMaoChange(onValue: (value: string) => void): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null);
  useMaoEvents(ref, { "mt-change": (event) => onValue(maoValue(event)) });
  return ref;
}
