import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Popover({
  label,
  title,
  className,
  panelClassName,
  align = "start",
  placement = "auto",
  portalPlacement = "side",
  open,
  disabled,
  outside,
  onToggle,
  onClose,
  children,
}: {
  label: ReactNode;
  title: string;
  className?: string;
  panelClassName?: string;
  align?: "start" | "end" | "center";
  placement?: "auto" | "up" | "down";
  portalPlacement?: "side" | "below";
  open: boolean;
  disabled?: boolean;
  outside?: boolean;
  onToggle: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  const [opening, setOpening] = useState<"up" | "down">("up");
  const [maxHeight, setMaxHeight] = useState<number | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const down = (event: MouseEvent): void => {
      if (
        box.current !== null &&
        !box.current.contains(event.target as Node) &&
        !panel.current?.contains(event.target as Node)
      ) {
        onClose();
      }
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || outside || placement !== "auto") return;
    const gap = 8;
    const place = (): void => {
      const anchor = box.current?.getBoundingClientRect();
      if (anchor === undefined) return;
      const below = window.innerHeight - anchor.bottom - gap;
      const above = anchor.top - gap;
      const next = below >= above ? "down" : "up";
      const space = Math.max(0, next === "down" ? below : above);
      setOpening(next);
      setMaxHeight(Math.floor(Math.min(480, space)));
    };
    const frame = window.requestAnimationFrame(place);
    const observer = panel.current === null ? null : new ResizeObserver(place);
    if (panel.current !== null) observer?.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, outside, placement]);

  useEffect(() => {
    if (!open || outside !== true) {
      setPosition(null);
      return;
    }
    const place = (): void => {
      const anchor = trigger.current?.getBoundingClientRect();
      const panelBox = panel.current?.getBoundingClientRect();
      if (anchor === undefined || panelBox === undefined) return;
      const gap = 8;
      if (portalPlacement === "below") {
        const top = anchor.bottom + 6 + panelBox.height <= window.innerHeight - gap
          ? anchor.bottom + 6
          : Math.max(gap, anchor.top - panelBox.height - 6);
        const rawLeft =
          align === "end"
            ? anchor.right - panelBox.width
            : align === "center"
              ? anchor.left + anchor.width / 2 - panelBox.width / 2
              : anchor.left;
        const left = Math.max(gap, Math.min(rawLeft, window.innerWidth - panelBox.width - gap));
        setPosition({ top, left });
        return;
      }
      const left = anchor.right + gap + panelBox.width <= window.innerWidth - gap
        ? anchor.right + gap
        : anchor.left - panelBox.width - gap;
      setPosition({
        top: Math.max(gap, Math.min(anchor.top, window.innerHeight - panelBox.height - gap)),
        left: Math.max(gap, left),
      });
    };
    const frame = window.requestAnimationFrame(place);
    const observer = panel.current === null ? null : new ResizeObserver(place);
    if (panel.current !== null) observer?.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, outside, portalPlacement, align]);

  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (active === null || active === document.body || !active.isConnected) {
        trigger.current?.focus();
      }
    }
    wasOpen.current = open;
  }, [open]);

  const panelNode = open ? (
    <div
      ref={panel}
      className={`popover-panel${panelClassName === undefined ? "" : ` ${panelClassName}`}${align === "end" ? " is-end" : ""}${!outside && (placement === "down" || opening === "down") ? " is-down" : ""}${outside ? " is-portal" : ""}`}
      style={outside ? {
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        visibility: position === null ? "hidden" : "visible",
      } : placement === "auto" && maxHeight !== null ? { maxHeight: `${maxHeight}px` } : undefined}
    >
      {children}
    </div>
  ) : null;

  return (
    <div className={`popover-anchor ${className ?? ""}`.trim()} ref={box}>
      <button
        ref={trigger}
        type="button"
        className="popover-trigger"
        title={title}
        aria-label={title}
        aria-expanded={open}
        disabled={disabled === true}
        onClick={onToggle}
      >
        {label}
      </button>
      {outside === true && panelNode !== null ? createPortal(panelNode, document.body) : panelNode}
    </div>
  );
}
