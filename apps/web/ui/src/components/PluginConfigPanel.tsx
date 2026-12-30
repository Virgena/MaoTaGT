import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { describe } from "../lib/errors.ts";
import { useT } from "../lib/i18n.ts";
import { buildConfigFields, type ConfigFieldView } from "../lib/pluginFields.ts";
import { call, type PluginInfoView } from "../lib/rpc.ts";
import { Popover } from "./Popover.tsx";
import { PluginSwitch } from "./pluginParts.tsx";

type DraftValue = string | boolean;

function defaultDraftValue(field: ConfigFieldView): DraftValue {
  if (field.type === "boolean") return field.fallback === true;
  if (field.type === "secret") return "";
  return field.fallback === undefined || field.fallback === null ? "" : String(field.fallback);
}

function initialDraft(fields: ConfigFieldView[]): Record<string, DraftValue> {
  const draft: Record<string, DraftValue> = {};
  for (const field of fields) {
    if (field.type === "boolean") draft[field.key] = field.value === true;
    else if (field.type === "secret") draft[field.key] = "";
    else draft[field.key] = field.value === undefined || field.value === null ? "" : String(field.value);
  }
  return draft;
}

export function PluginConfigPanel({
  id,
  plugin,
  metaState,
  onSaved,
  idPrefix,
}: {
  id: string;
  plugin: PluginInfoView | undefined;
  metaState: "loading" | "ready" | "error";
  onSaved: () => Promise<void>;
  /// When set, each field wrapper carries `${idPrefix}${key}` so settings
  /// search can jump straight to it.
  idPrefix?: string;
}) {
  const t = useT();
  const fields = useMemo(() => buildConfigFields(id, plugin, t), [id, plugin, t]);
  const initial = useMemo(() => initialDraft(fields), [fields]);
  const initialKey = JSON.stringify(initial);

  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const initialRef = useRef(initial);
  initialRef.current = initial;

  const [draft, setDraft] = useState<Record<string, DraftValue>>(() => initialDraft(fields));
  const draftRef = useRef(draft);
  const dirtyRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<Map<string, number>>(new Map());
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [syncTick, setSyncTick] = useState(0);

  useEffect(() => {
    const next = JSON.parse(initialKey) as Record<string, DraftValue>;
    const merged = { ...next };
    for (const key of dirtyRef.current) {
      if (key in draftRef.current) merged[key] = draftRef.current[key]!;
    }
    draftRef.current = merged;
    setDraft(merged);
  }, [initialKey, syncTick]);

  useEffect(
    () => () => {
      for (const handle of timersRef.current.values()) window.clearTimeout(handle);
      timersRef.current.clear();
    },
    [],
  );

  const enqueue = useCallback((work: () => Promise<void>): void => {
    queueRef.current = queueRef.current.then(work, work).catch(() => undefined);
  }, []);

  const clearFieldError = useCallback((key: string): void => {
    setFieldErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const commitKey = useCallback(
    (key: string, reportInvalid: boolean): void => {
      const field = fieldsRef.current.find((candidate) => candidate.key === key);
      if (field === undefined) return;
      const current = draftRef.current[key];
      const start = initialRef.current[key];
      let patch: Record<string, unknown> | null = null;
      if (field.type === "boolean") {
        if (current === start) {
          dirtyRef.current.delete(key);
          return;
        }
        patch = { [key]: current === true };
      } else if (field.type === "secret") {
        if (typeof current !== "string") return;
        if (current.trim() === "") {
          dirtyRef.current.delete(key);
          return;
        }
        patch = { [key]: current.trim() };
      } else if (field.type === "number") {
        if (typeof current !== "string") return;
        if (current === start) {
          dirtyRef.current.delete(key);
          return;
        }
        const parsed = Number(current);
        if (current.trim() === "" || !Number.isFinite(parsed)) {
          if (reportInvalid) {
            setFieldErrors((previous) => ({
              ...previous,
              [key]: t("pluginConfigInvalidNumber", { key: field.label }),
            }));
          }
          return;
        }
        clearFieldError(key);
        patch = { [key]: parsed };
      } else {
        if (typeof current !== "string") return;
        if (current === start) {
          dirtyRef.current.delete(key);
          return;
        }
        patch = { [key]: current };
      }
      if (patch === null) return;
      const values = patch;
      enqueue(async () => {
        try {
          await call("plugins.save_config", { id, patch: values, remove: [] });
          dirtyRef.current.delete(key);
          clearFieldError(key);
          if (field.type === "secret") {
            draftRef.current = { ...draftRef.current, [key]: "" };
            setDraft(draftRef.current);
          }
          await onSaved();
          setSyncTick((tick) => tick + 1);
        } catch (failure) {
          setError(describe(failure));
        }
      });
    },
    [clearFieldError, enqueue, id, onSaved, t],
  );

  const setValue = (field: ConfigFieldView, value: DraftValue): void => {
    draftRef.current = { ...draftRef.current, [field.key]: value };
    setDraft(draftRef.current);
    dirtyRef.current.add(field.key);
    setError(null);
    clearFieldError(field.key);
    const timer = timersRef.current.get(field.key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(field.key);
    }
    if (field.type === "boolean") {
      commitKey(field.key, true);
      return;
    }
    const handle = window.setTimeout(() => {
      timersRef.current.delete(field.key);
      commitKey(field.key, false);
    }, 700);
    timersRef.current.set(field.key, handle);
  };

  const flush = (field: ConfigFieldView): void => {
    const timer = timersRef.current.get(field.key);
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timersRef.current.delete(field.key);
    commitKey(field.key, true);
  };

  const resetField = (field: ConfigFieldView): void => {
    setMenuKey(null);
    const timer = timersRef.current.get(field.key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(field.key);
    }
    dirtyRef.current.delete(field.key);
    clearFieldError(field.key);
    setError(null);
    enqueue(async () => {
      try {
        await call("plugins.save_config", { id, patch: {}, remove: [field.key] });
        draftRef.current = { ...draftRef.current, [field.key]: defaultDraftValue(field) };
        setDraft(draftRef.current);
        await onSaved();
        setSyncTick((tick) => tick + 1);
      } catch (failure) {
        setError(describe(failure));
      }
    });
  };

  if (fields.length === 0) {
    if (metaState === "loading") {
      return (
        <div className="plugins-skeleton" aria-hidden="true">
          <mao-skeleton lines={2} animated />
        </div>
      );
    }
    return (
      <div className="plugin-config-empty">
        {metaState === "error" ? (
          <mao-notice className="plugins-notice" tone="danger">
            {t("pluginConfigLoadFailed")}
          </mao-notice>
        ) : null}
        <mao-empty icon="settings-2" title={t("pluginConfigNone")} description={t("pluginConfigNoneHint")} />
      </div>
    );
  }

  return (
    <div className="plugin-config">
      {metaState === "error" ? (
        <mao-notice className="plugins-notice" tone="danger">
          {t("pluginConfigLoadFailed")}
        </mao-notice>
      ) : null}
      <div className="settings-card plugin-config-card">
        {fields.map((field) => {
          const controlId = `${idPrefix ?? "plugin-config-"}${id}-${field.key}`;
          const wrapperId = idPrefix === undefined ? undefined : `${idPrefix}${field.key}`;
          const canReset = field.overridden || draft[field.key] !== initial[field.key];
          const fieldError = fieldErrors[field.key];
          const modified = field.overridden;

          let control: React.ReactNode;
          if (field.type === "boolean") {
            const checked = draft[field.key] === true;
            control = (
              <PluginSwitch checked={checked} label={field.label} onChange={(next) => setValue(field, next)} />
            );
          } else {
            const value = draft[field.key];
            const placeholder =
              field.type === "secret"
                ? field.configured
                  ? t("pluginConfigSecretPlaceholder")
                  : t("pluginConfigSecretEmpty")
                : "";
            control = (
              <input
                id={controlId}
                className="plugin-config-input"
                type={field.type === "secret" ? "password" : field.type === "number" ? "number" : "text"}
                value={typeof value === "string" ? value : ""}
                placeholder={placeholder}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setValue(field, event.target.value)}
                onBlur={() => flush(field)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            );
          }

          return (
            <div
              key={field.key}
              id={wrapperId}
              className={`settings-item plugin-config-item${menuKey === field.key ? " is-menu-open" : ""}${modified ? " is-modified" : ""}`}
              title={modified ? t("pluginConfigModifiedHint") : undefined}
            >
              <div className="plugin-config-main">
                <Popover
                  className="plugin-config-gear"
                  title={t("pluginConfigMenu")}
                  align="center"
                  outside
                  portalPlacement="below"
                  open={menuKey === field.key}
                  onToggle={() => setMenuKey(menuKey === field.key ? null : field.key)}
                  onClose={() => setMenuKey(null)}
                  label={<mao-icon name="settings" size={13} />}
                >
                  <button
                    type="button"
                    className="option"
                    disabled={!canReset}
                    onClick={() => resetField(field)}
                  >
                    <span className="option-text">
                      <span className="option-name">{t("pluginConfigReset")}</span>
                    </span>
                  </button>
                </Popover>
                <div className="settings-item-text">
                  <label className="settings-item-name plugin-config-label" htmlFor={controlId}>
                    {field.label}
                  </label>
                  {field.hint === undefined ? null : <div className="settings-item-note">{field.hint}</div>}
                  {fieldError === undefined ? null : (
                    <div className="settings-item-note plugin-config-error" role="alert">
                      {fieldError}
                    </div>
                  )}
                </div>
              </div>
              <div className="settings-item-control plugin-config-control">{control}</div>
            </div>
          );
        })}
      </div>
      {error === null ? null : (
        <mao-notice className="plugins-notice" tone="danger" aria-live="assertive">
          {error}
        </mao-notice>
      )}
    </div>
  );
}
