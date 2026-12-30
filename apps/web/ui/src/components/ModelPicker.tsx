import { useEffect, useState } from "react";

import { useT, type MessageKey } from "../lib/i18n.ts";
import type { AppInfo, ModelRoute } from "../lib/rpc.ts";
import { Popover } from "./Popover.tsx";

const LEVEL_KEY: Record<string, MessageKey> = {
  off: "thinkingOff",
  low: "thinkingLow",
  medium: "thinkingMedium",
  high: "thinkingHigh",
};

function tokenText(value: number | undefined): string {
  if (value === undefined) return "";
  return value < 1000 ? `${value}` : `${Math.round(value / 1000)}K`;
}

export function ModelPicker({
  info,
  thinking,
  modelRoute,
  disabled,
  onThinking,
  onModelRoute,
}: {
  info: AppInfo | null;
  thinking: string;
  modelRoute: ModelRoute | null;
  disabled?: boolean;
  onOpenModels: () => void;
  onThinking: (level: string) => void;
  onModelRoute: (route: ModelRoute | null) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const levels = info?.levels?.length ? info.levels : ["off", "low", "medium", "high"];
  const providers = (info?.models?.providers ?? []).filter((provider) => provider.enabled);
  const models = (info?.models?.models ?? []).filter((model) =>
    model.enabled && (providers.find((item) => item.id === model.provider)?.enabled ?? true));
  const route = modelRoute ?? info?.models?.default_route ?? null;
  const selected = route === null
    ? null
    : models.find((model) => model.provider === route.provider && model.model === route.model) ?? null;
  const provider = route === null ? null : providers.find((item) => item.id === route.provider) ?? providers[0] ?? null;
  const modelName = selected?.name ?? provider?.name ?? t("model");
  const capacity = tokenText(selected?.context_tokens);
  const reasoningLevels = selected === null
    ? levels
    : ["off", ...levels.filter((level) => level !== "off" && selected.reasoning_efforts.includes(level))];
  const showReasoning = reasoningLevels.length > 1;
  const levelName = (level: string): string => {
    const key = LEVEL_KEY[level];
    return key === undefined ? level : t(key);
  };
  const groups = providers
    .map((item) => ({ provider: item, models: models.filter((model) => model.provider === item.id) }))
    .filter((group) => group.models.length > 0);
  const close = (): void => {
    setEffortOpen(false);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) setEffortOpen(false);
  }, [open]);

  return (
    <Popover
      align="end"
      className="model-picker"
      title={t("model")}
      open={open}
      disabled={disabled}
      onToggle={() => {
        if (open) close();
        else setOpen(true);
      }}
      onClose={close}
      label={
        <>
          <mao-icon name="sparkles" size={13} />
          <span className="model-picker-trigger-name">{modelName}</span>
          {capacity === "" ? null : <span className="model-picker-trigger-capacity">{capacity}</span>}
          <mao-icon name="chevron-down" size={12} />
        </>
      }
    >
      <div className="model-picker-list" role="listbox" aria-label={t("model")}>
        {groups.length === 0 ? <div className="model-picker-empty">{t("noModels")}</div> : null}
        {groups.map((group) => (
          <div className="model-picker-group" key={group.provider.id}>
            <div className="model-picker-provider">
              <mao-icon name="cpu" size={14} />
              <span>{group.provider.name}</span>
            </div>
            {group.models.map((model) => {
              const current = route?.provider === model.provider && route.model === model.model;
              const tokens = tokenText(model.context_tokens);
              const modelRouteValue: ModelRoute = { provider: model.provider, model: model.model };
              return (
                <div key={model.provider + "/" + model.model} className={`model-picker-row${current ? " is-on" : ""}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={current}
                    className="model-picker-select"
                    onClick={() => onModelRoute(modelRouteValue)}
                  >
                    <span className="model-picker-check">
                      {current ? <mao-icon name="check" size={14} /> : null}
                    </span>
                    <span className="model-picker-name">{model.name}</span>
                    {tokens === "" ? null : <span className="model-picker-capacity">{tokens}</span>}
                  </button>
                  {model.reasoning_efforts.length > 0 ? (
                    <button
                      type="button"
                      className="model-picker-more"
                      title={t("reasoningLevel")}
                      aria-label={`${model.name} ${t("reasoningLevel")}`}
                      aria-expanded={effortOpen && current}
                      onClick={() => {
                        if (!current) onModelRoute(modelRouteValue);
                        setEffortOpen((was) => (current ? !was : true));
                      }}
                    >
                      <mao-icon name="chevron-right" size={14} />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {showReasoning ? (
        <button
          type="button"
          className="model-picker-effort"
          aria-expanded={effortOpen}
          onClick={() => setEffortOpen((was) => !was)}
        >
          <span className="model-picker-effort-label">{t("reasoningLevel")}</span>
          <span className="model-picker-effort-value">
            {levelName(thinking)}
            <mao-icon name="chevron-right" size={14} />
          </span>
        </button>
      ) : null}
      {effortOpen && showReasoning ? (
        <div className="model-effort-panel" role="listbox" aria-label={t("reasoningLevel")}>
          <p className="model-effort-note">{t("reasoningNote")}</p>
          {reasoningLevels.map((level) => {
            const on = level === thinking;
            return (
              <button
                key={level}
                type="button"
                role="option"
                aria-selected={on}
                className={`model-effort-option${on ? " is-on" : ""}`}
                onClick={() => onThinking(level)}
              >
                <span className="model-effort-name">{levelName(level)}</span>
                {on ? <mao-icon name="check" size={14} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </Popover>
  );
}
