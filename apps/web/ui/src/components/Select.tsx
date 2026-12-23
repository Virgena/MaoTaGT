import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function Select({
  value,
  options,
  ariaLabel,
  disabled,
  className,
  onChange,
}: {
  value: string;
  options: SelectOption[];
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex < 0 ? null : options[selectedIndex]!;
  const placed = position !== null;

  const close = (focusTrigger: boolean): void => {
    setOpen(false);
    setPosition(null);
    if (focusTrigger) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (trigger.current?.contains(target) || menu.current?.contains(target)) return;
      close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = (): void => {
      const anchor = trigger.current;
      const panel = menu.current;
      if (anchor === null || panel === null) return;
      const rect = anchor.getBoundingClientRect();
      const height = panel.offsetHeight;
      const gap = 4;
      const below = window.innerHeight - rect.bottom - gap;
      const above = rect.top - gap;
      const top = below >= height || below >= above ? rect.bottom + gap : Math.max(gap, rect.top - height - gap);
      const left = Math.max(gap, Math.min(rect.left, window.innerWidth - rect.width - gap));
      setPosition({ top, left, width: rect.width });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !placed) return;
    const start = selectedIndex >= 0 ? selectedIndex : options.findIndex((option) => !option.disabled);
    if (start >= 0) items.current[start]?.focus();
  }, [open, placed]);

  const pick = (option: SelectOption): void => {
    if (option.disabled) return;
    if (option.value !== value) onChange(option.value);
    close(true);
  };

  const onTriggerKey = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setOpen(true);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };

  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const enabled = items.current
      .map((item, index) => ({ item, index }))
      .filter((entry): entry is { item: HTMLButtonElement; index: number } =>
        entry.item !== null && !entry.item.disabled);
    if (enabled.length === 0) return;
    const current = enabled.findIndex((entry) => entry.item === document.activeElement);
    let next = current;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabled.length - 1;
    else if (event.key === "ArrowDown") next = (current + 1) % enabled.length;
    else next = (current - 1 + enabled.length) % enabled.length;
    enabled[next]!.item.focus();
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`settings-select${className === undefined ? "" : ` ${className}`}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) close(true);
          else setOpen(true);
        }}
        onKeyDown={onTriggerKey}
      >
        <span className="settings-select-value">{selected?.label ?? ""}</span>
        <mao-icon name="chevron-down" size={14} className="settings-select-caret" />
      </button>
      {open ? createPortal(
        <div
          ref={menu}
          className="settings-select-menu"
          role="listbox"
          aria-label={ariaLabel}
          style={{
            top: position?.top ?? 0,
            left: position?.left ?? 0,
            width: position?.width ?? undefined,
            visibility: position === null ? "hidden" : "visible",
          }}
          onKeyDown={onMenuKey}
        >
          {options.map((option, index) => {
            const on = option.value === value;
            return (
              <button
                key={option.value}
                ref={(node) => {
                  items.current[index] = node;
                }}
                type="button"
                role="option"
                aria-selected={on}
                disabled={option.disabled}
                className={`mt-menu-item settings-select-item${on ? " is-on" : ""}`}
                onClick={() => pick(option)}
              >
                <span className="settings-select-item-label">{option.label}</span>
                {on ? <mao-icon name="check" size={14} /> : null}
              </button>
            );
          })}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
