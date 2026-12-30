import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useT, type MessageKey } from "../lib/i18n.ts";
import type { AppInfo, ModelRoute } from "../lib/rpc.ts";
import { EXECUTION_OPTIONS, PERMISSION_OPTIONS } from "./PermissionPicker.tsx";
import { Select } from "./Select.tsx";

export interface ScheduleDraft {
  title: string;
  prompt: string;
  cron: string;
  timezone: string;
  route: ModelRoute | null;
  execution: string;
  permission: string;
}

type Frequency = "daily" | "weekdays" | "weekly" | "custom";

const WEEKDAY_VALUES = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_KEYS: Record<number, MessageKey> = {
  0: "weekdaySun",
  1: "weekdayMon",
  2: "weekdayTue",
  3: "weekdayWed",
  4: "weekdayThu",
  5: "weekdayFri",
  6: "weekdaySat",
};

function localTimezone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && zone !== "" ? zone : "UTC";
  } catch {
    return "UTC";
  }
}

function deriveTitle(prompt: string, fallback: string): string {
  const line = prompt
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item !== "");
  if (line === undefined) return fallback;
  const chars = Array.from(line);
  return chars.length > 60 ? `${chars.slice(0, 60).join("")}…` : line;
}

function buildCron(frequency: Frequency, time: string, weekday: number, custom: string): string {
  if (frequency === "custom") return custom.trim();
  const [hourText, minuteText] = time.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return "";
  if (frequency === "daily") return `${minute} ${hour} * * *`;
  if (frequency === "weekdays") return `${minute} ${hour} * * 1-5`;
  return `${minute} ${hour} * * ${weekday}`;
}

function readRoute(value: string): ModelRoute | null {
  if (value === "") return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [provider, model] = parsed;
    if (typeof provider !== "string" || typeof model !== "string" || provider === "" || model === "") return null;
    return { provider, model };
  } catch {
    return null;
  }
}

export function ScheduleDialog({
  info,
  sessionReady,
  onClose,
  onCreate,
}: {
  info: AppInfo | null;
  sessionReady: boolean;
  onClose: () => void;
  onCreate: (draft: ScheduleDraft) => Promise<string | null>;
}) {
  const t = useT();
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const [prompt, setPrompt] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("daily");
  const [weekday, setWeekday] = useState("1");
  const [time, setTime] = useState("09:00");
  const [cron, setCron] = useState("");
  const [timezone, setTimezone] = useState(localTimezone);
  const [title, setTitle] = useState("");
  const [modelValue, setModelValue] = useState("");
  const [execution, setExecution] = useState("interactive");
  const [permission, setPermission] = useState("ask");
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const builtCron = buildCron(frequency, time, Number(weekday), cron);
  const cronValid = builtCron.split(/\s+/).filter(Boolean).length === 5;
  const timeValid = frequency === "custom" || /^\d{2}:\d{2}$/.test(time);
  const canCreate =
    sessionReady &&
    !busy &&
    prompt.trim() !== "" &&
    timezone.trim() !== "" &&
    timeValid &&
    cronValid;

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => promptRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [busy, onClose]);

  const submit = async (): Promise<void> => {
    if (!canCreate || busy) return;
    setBusy(true);
    setError(null);
    const chosenTitle = title.trim() === "" ? deriveTitle(prompt, t("defaultReminderTitle")) : title.trim();
    const failure = await onCreate({
      title: chosenTitle,
      prompt: prompt.trim(),
      cron: builtCron,
      timezone: timezone.trim(),
      route: readRoute(modelValue),
      execution,
      permission,
    });
    setBusy(false);
    if (failure === null) onClose();
    else setError(failure);
  };

  const weekdayOptions = WEEKDAY_VALUES.map((value) => ({
    value: String(value),
    label: t(WEEKDAY_KEYS[value] ?? "weekdayMon"),
  }));
  const frequencyOptions = [
    { value: "daily", label: t("scheduleFrequencyDaily") },
    { value: "weekdays", label: t("scheduleFrequencyWeekdays") },
    { value: "weekly", label: t("scheduleFrequencyWeekly") },
    { value: "custom", label: t("scheduleFrequencyCustom") },
  ];
  const providers = (info?.models?.providers ?? []).filter((provider) => provider.enabled);
  const models = (info?.models?.models ?? []).filter((model) =>
    model.enabled && (providers.find((item) => item.id === model.provider)?.enabled ?? true));
  const modelOptions = [
    { value: "", label: t("scheduleModelDefault") },
    ...models.map((model) => {
      const provider = providers.find((item) => item.id === model.provider);
      return {
        value: JSON.stringify([model.provider, model.model]),
        label: provider === undefined ? model.name : `${provider.name} · ${model.name}`,
      };
    }),
  ];
  const executionOptions = EXECUTION_OPTIONS.map((option) => ({ value: option.value, label: t(option.name) }));
  const permissionOptions = PERMISSION_OPTIONS.map((option) => ({ value: option.value, label: t(option.name) }));

  return createPortal(
    <div
      className="sched-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="sched-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sched-dialog-title"
        aria-busy={busy}
      >
        <header className="sched-dialog-head">
          <h2 id="sched-dialog-title">{t("scheduleDialogTitle")}</h2>
          <button
            type="button"
            className="sched-icon-button"
            title={t("close")}
            aria-label={t("close")}
            disabled={busy}
            onClick={onClose}
          >
            <mao-icon name="x" size={16} />
          </button>
        </header>

        <div className="sched-dialog-body">
          <textarea
            ref={promptRef}
            className="sched-prompt-input"
            aria-label={t("schedulePromptLabel")}
            placeholder={t("schedulePromptPlaceholder")}
            rows={4}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void submit();
              }
            }}
          />

          <div className="sched-fields">
            <div className="sched-field-row">
              <span className="sched-field-label">{t("scheduleRepeat")}</span>
              <Select
                className="sched-field-select"
                ariaLabel={t("scheduleRepeat")}
                value={frequency}
                options={frequencyOptions}
                onChange={(value) => setFrequency(value as Frequency)}
              />
            </div>

            {frequency === "weekly" ? (
              <div className="sched-field-row">
                <span className="sched-field-label">{t("scheduleWeekday")}</span>
                <Select
                  className="sched-field-select"
                  ariaLabel={t("scheduleWeekday")}
                  value={weekday}
                  options={weekdayOptions}
                  onChange={setWeekday}
                />
              </div>
            ) : null}

            {frequency === "custom" ? (
              <>
                <div className="sched-field-row">
                  <span className="sched-field-label">{t("scheduleCron")}</span>
                  <input
                    className="sched-inline-input sched-cron-input"
                    aria-label={t("scheduleCron")}
                    placeholder="0 9 * * *"
                    value={cron}
                    onChange={(event) => setCron(event.target.value)}
                  />
                </div>
                <div className="sched-field-row">
                  <span className="sched-field-label">{t("scheduleTimezone")}</span>
                  <span className="sched-field-value" title={timezone}>{timezone}</span>
                </div>
              </>
            ) : (
              <div className="sched-field-row">
                <span className="sched-field-label">{t("scheduleTime")}</span>
                <span className="sched-time-value">
                  <span className="sched-time-zone" title={timezone}>{timezone}</span>
                  <input
                    type="time"
                    className="sched-time-input"
                    aria-label={t("scheduleTime")}
                    value={time}
                    onChange={(event) => setTime(event.target.value)}
                  />
                </span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="sched-advanced-toggle"
            aria-expanded={advanced}
            onClick={() => setAdvanced((was) => !was)}
          >
            <mao-icon name={advanced ? "chevron-down" : "chevron-right"} size={14} />
            {t("scheduleAdvanced")}
          </button>

          {advanced ? (
            <div className="sched-fields sched-advanced">
              <div className="sched-field-row">
                <label className="sched-field-label" htmlFor="sched-dialog-title-input">
                  {t("scheduleTitleOptional")}
                </label>
                <input
                  id="sched-dialog-title-input"
                  className="sched-inline-input"
                  value={title}
                  placeholder={deriveTitle(prompt, t("defaultReminderTitle"))}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              <div className="sched-field-row">
                <label className="sched-field-label" htmlFor="sched-dialog-zone-input">
                  {t("scheduleTimezone")}
                </label>
                <input
                  id="sched-dialog-zone-input"
                  className="sched-inline-input"
                  value={timezone}
                  placeholder="Asia/Shanghai"
                  onChange={(event) => setTimezone(event.target.value)}
                />
              </div>
              <div className="sched-field-row">
                <span className="sched-field-label">{t("model")}</span>
                <Select
                  className="sched-field-select"
                  ariaLabel={t("model")}
                  value={modelValue}
                  options={modelOptions}
                  onChange={setModelValue}
                />
              </div>
              <div className="sched-field-row">
                <span className="sched-field-label">{t("executionMode")}</span>
                <Select
                  className="sched-field-select"
                  ariaLabel={t("executionMode")}
                  value={execution}
                  options={executionOptions}
                  onChange={setExecution}
                />
              </div>
              <div className="sched-field-row">
                <span className="sched-field-label">{t("permission")}</span>
                <Select
                  className="sched-field-select"
                  ariaLabel={t("permission")}
                  value={permission}
                  options={permissionOptions}
                  onChange={setPermission}
                />
              </div>
            </div>
          ) : null}

          {sessionReady ? null : <p className="sched-dialog-note">{t("reminderNeedsSession")}</p>}
          {error === null ? null : (
            <p className="sched-dialog-error" role="alert">{error}</p>
          )}
        </div>

        <footer className="sched-dialog-foot">
          <button type="button" className="sched-button" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className="sched-button is-primary"
            disabled={!canCreate}
            onClick={() => void submit()}
          >
            {t("scheduleCreate")}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
