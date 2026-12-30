import type { IconName } from "maotaui/icons";
import { useRef } from "react";

import { useMaoEvents } from "../lib/maoEvents.ts";
import type { SkillSummary } from "../lib/rpc.ts";
import type { Translate } from "./pluginText.ts";
import { sourceLabel } from "./pluginText.ts";

export function IconTile({ icon, size = "md" }: { icon: IconName; size?: "sm" | "md" | "lg" }) {
  return (
    <span className={`plugins-tile is-${size}`} aria-hidden="true">
      <mao-icon name={icon} size={size === "lg" ? 22 : size === "sm" ? 16 : 18} />
    </span>
  );
}

/// The one switch style the plugin interface uses: black and white in both
/// themes. The official `mao-switch` takes its colors from custom properties
/// that inherit into its shadow tree.
export function PluginSwitch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useMaoEvents(ref, {
    "mt-change": (event) => {
      const detail = event.detail as { checked?: unknown } | null;
      onChange(detail?.checked === true);
    },
  });
  return (
    <mao-switch
      key={checked ? "on" : "off"}
      ref={ref}
      size="sm"
      checked={checked}
      disabled={disabled}
      aria-label={label}
    />
  );
}

export function SkillLinkRow({
  skill,
  t,
  onOpen,
}: {
  skill: SkillSummary;
  t: Translate;
  onOpen: (name: string) => void;
}) {
  const meta = sourceLabel(skill.source, t);
  return (
    <li>
      <button type="button" className="plugins-row plugins-row-button" onClick={() => onOpen(skill.name)}>
        <IconTile icon="sparkles" />
        <span className="plugins-row-text">
          <span className="plugins-row-title">
            <span className="plugins-row-name">{skill.name}</span>
            <span className="plugins-row-meta">{meta}</span>
          </span>
          <span className="plugins-row-desc">{skill.description}</span>
        </span>
        <mao-icon name="chevron-right" size={15} className="plugins-chevron" />
      </button>
    </li>
  );
}
