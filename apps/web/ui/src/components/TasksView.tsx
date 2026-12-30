import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { describe } from "../lib/errors.ts";
import { getLang, useT, type MessageKey } from "../lib/i18n.ts";
import { useMaoEvents } from "../lib/maoEvents.ts";
import { call, type AppInfo } from "../lib/rpc.ts";
import { Popover } from "./Popover.tsx";
import { ScheduleDialog, type ScheduleDraft } from "./ScheduleDialog.tsx";

interface Job {
  id: string;
  kind: string;
  label: string;
  status: string;
  progress?: string;
}

interface ScheduleSpec {
  kind?: string;
  time?: string;
  timezone?: string;
  weekdays?: number[];
  expression?: string;
  every_seconds?: number;
  after_seconds?: number;
  at?: string;
}

interface Schedule {
  id: string;
  title: string;
  mode: string;
  prompt?: string;
  spec?: ScheduleSpec;
  route?: { provider: string; model: string } | null;
  execution?: string;
  enabled: boolean;
  next_at: string | null;
  run_count: number;
  last_status?: string;
}

type ScheduleFilter = "all" | "active" | "paused";

const STATUS_KEYS: Record<string, MessageKey> = {
  running: "jobRunning",
  stopping: "jobStopping",
  completed: "jobCompleted",
  failed: "jobFailed",
  killed: "jobKilled",
  skipped: "jobSkipped",
};

const MODE_KEYS: Record<string, MessageKey> = {
  remind: "modeRemind",
  agent: "modeAgent",
  script: "modeScript",
};

const EXECUTION_KEYS: Record<string, MessageKey> = {
  step: "execStep",
  plan: "execPlan",
  autopilot: "execAutopilot",
};

const FILTER_KEYS: Record<ScheduleFilter, MessageKey> = {
  all: "scheduleFilterAll",
  active: "scheduleFilterActive",
  paused: "scheduleFilterPaused",
};

const WEEKDAY_KEYS: MessageKey[] = [
  "weekdaySun",
  "weekdayMon",
  "weekdayTue",
  "weekdayWed",
  "weekdayThu",
  "weekdayFri",
  "weekdaySat",
];

function formatWhen(value: string | null): string | null {
  if (value === null) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  return new Intl.DateTimeFormat(getLang(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp);
}

function shortTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (match === null) return value;
  return `${String(Number(match[1])).padStart(2, "0")}:${match[2]}`;
}

function ScheduleSwitch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useMaoEvents(ref, {
    "mt-change": (event) => {
      const detail = event.detail as { checked?: unknown } | null;
      onChange(detail?.checked === true);
    },
  });
  return <mao-switch ref={ref} size="sm" checked={checked} disabled={disabled} aria-label={label} />;
}

export function TasksView({ session, info }: { session: { id: string; cwd: string } | null; info: AppInfo | null }) {
  const t = useT();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [filter, setFilter] = useState<ScheduleFilter>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [jobReply, scheduleReply] = await Promise.all([
        session === null
          ? Promise.resolve({ jobs: [] as Job[] })
          : call<{ jobs?: Job[] }>("jobs.list", { session_id: session.id }),
        call<{ schedules?: Schedule[] }>("schedules.list"),
      ]);
      setJobs(jobReply.jobs ?? []);
      setSchedules(scheduleReply.schedules ?? []);
      setLoadError(null);
    } catch (failure) {
      setLoadError(describe(failure));
    } finally {
      setLoaded(true);
    }
  }, [session]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const act = async (key: string, work: () => Promise<unknown>): Promise<void> => {
    if (busy !== null) return;
    setBusy(key);
    setActionError(null);
    try {
      await work();
      await refresh();
    } catch (failure) {
      setActionError(describe(failure));
    } finally {
      setBusy(null);
    }
  };

  const createSchedule = async (draft: ScheduleDraft): Promise<string | null> => {
    if (session === null) return t("reminderNeedsSession");
    try {
      await call("schedules.create", {
        session_id: session.id,
        cwd: session.cwd,
        title: draft.title,
        mode: "remind",
        prompt: draft.prompt,
        schedule_kind: "cron",
        cron: draft.cron,
        timezone: draft.timezone,
        permission: draft.permission,
        execution: draft.execution,
        ...(draft.route === null ? {} : { route: draft.route }),
      });
      await refresh();
      return null;
    } catch (failure) {
      return describe(failure);
    }
  };

  const statusLabel = (status: string): string => {
    const key = STATUS_KEYS[status];
    return key === undefined ? status : t(key);
  };

  const repeatLabel = (spec: ScheduleSpec | undefined): string | null => {
    if (spec === undefined) return null;
    if (spec.kind === "daily" && spec.time !== undefined) {
      return `${t("scheduleFrequencyDaily")} ${shortTime(spec.time)}`;
    }
    if (spec.kind === "weekly" && spec.time !== undefined) {
      const days = (spec.weekdays ?? [])
        .map((day) => t(WEEKDAY_KEYS[day] ?? "weekdayMon"))
        .join(" ");
      return [t("scheduleFrequencyWeekly"), days, shortTime(spec.time)].filter(Boolean).join(" ");
    }
    if (spec.kind === "cron" && spec.expression !== undefined) {
      const fields = spec.expression.trim().split(/\s+/);
      if (fields.length === 5) {
        const [minute, hour, day, month, weekday] = fields;
        if (
          day === "*" &&
          month === "*" &&
          /^\d{1,2}$/.test(minute ?? "") &&
          /^\d{1,2}$/.test(hour ?? "")
        ) {
          const clock = `${String(Number(hour)).padStart(2, "0")}:${String(Number(minute)).padStart(2, "0")}`;
          if (weekday === "*") return `${t("scheduleFrequencyDaily")} ${clock}`;
          if (weekday === "1-5") return `${t("scheduleFrequencyWeekdays")} ${clock}`;
          if (/^[0-6]$/.test(weekday ?? "")) {
            return `${t("scheduleFrequencyWeekly")} ${t(WEEKDAY_KEYS[Number(weekday)] ?? "weekdayMon")} ${clock}`;
          }
        }
      }
      return `${t("scheduleFrequencyCustom")} ${spec.expression}`;
    }
    if (spec.kind === "every" && spec.every_seconds !== undefined) {
      return t("scheduleEvery", { n: spec.every_seconds });
    }
    if (spec.kind === "at" || spec.kind === "after") {
      return t("scheduleOnce");
    }
    return null;
  };

  const filtered = useMemo(() => {
    if (filter === "active") return schedules.filter((schedule) => schedule.enabled);
    if (filter === "paused") return schedules.filter((schedule) => !schedule.enabled);
    return schedules;
  }, [filter, schedules]);

  const error = actionError ?? loadError;

  return (
    <div className="tasks-view sched-view">
      <div className="sched-shell">
        <header className="sched-head">
          <h1>{t("schedules")}</h1>
          <button
            type="button"
            className="sched-new-button"
            aria-haspopup="dialog"
            onClick={() => setDialogOpen(true)}
          >
            <mao-icon name="plus" size={15} />
            {t("scheduleNew")}
          </button>
        </header>

        {error === null ? null : (
          <mao-notice className="sched-notice" tone="danger" aria-live="assertive">
            {error}
          </mao-notice>
        )}

        {!loaded ? (
          <div className="sched-list" aria-hidden="true">
            <div className="sched-skeleton">
              <mao-skeleton lines={2} animated />
            </div>
          </div>
        ) : schedules.length === 0 ? (
          <div className="sched-empty">
            <mao-icon name="calendar-clock" size={26} className="sched-empty-icon" />
            <h2>{t("scheduleEmptyTitle")}</h2>
            <p>{t("scheduleEmptyHint")}</p>
            <button
              type="button"
              className="sched-new-button"
              aria-haspopup="dialog"
              onClick={() => setDialogOpen(true)}
            >
              <mao-icon name="plus" size={15} />
              {t("scheduleNewTask")}
            </button>
          </div>
        ) : (
          <>
            <div className="sched-tabs" role="group" aria-label={t("schedules")}>
              {(Object.keys(FILTER_KEYS) as ScheduleFilter[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  className={`sched-tab${filter === key ? " is-on" : ""}`}
                  onClick={() => setFilter(key)}
                >
                  {t(FILTER_KEYS[key])}
                </button>
              ))}
            </div>

            {filtered.length === 0 ? (
              <p className="sched-none">{t("scheduleNoneInFilter")}</p>
            ) : (
              <ul className="sched-list">
                {filtered.map((schedule) => {
                  const runKey = `run:${schedule.id}`;
                  const toggleKey = `toggle:${schedule.id}`;
                  const deleteKey = `delete:${schedule.id}`;
                  const modeKey = MODE_KEYS[schedule.mode];
                  const executionKey = schedule.execution === undefined ? undefined : EXECUTION_KEYS[schedule.execution];
                  const routeModel = schedule.route ?? null;
                  const routeModelName = routeModel === null
                    ? null
                    : (info?.models?.models ?? []).find(
                        (model) => model.provider === routeModel.provider && model.model === routeModel.model,
                      )?.name ?? `${routeModel.provider}/${routeModel.model}`;
                  const repeat = repeatLabel(schedule.spec);
                  const next = formatWhen(schedule.next_at);
                  const when =
                    schedule.next_at === null
                      ? t("scheduleEnded")
                      : !schedule.enabled
                        ? t("schedulePaused")
                        : next === null
                          ? t("scheduleEnded")
                          : t("scheduleNext", { when: next });
                  const meta: string[] = [];
                  if (schedule.mode !== "remind" && modeKey !== undefined) meta.push(t(modeKey));
                  if (executionKey !== undefined) meta.push(t(executionKey));
                  if (routeModelName !== null) meta.push(routeModelName);
                  if (repeat !== null) meta.push(repeat);
                  meta.push(when);
                  return (
                    <li key={schedule.id} className="sched-row">
                      <div className="sched-row-main">
                        <span className="sched-row-title">{schedule.title || t("defaultReminderTitle")}</span>
                        <span className="sched-row-meta">
                          {meta.map((item, index) => (
                            <span key={index} className="sched-meta-item">
                              {index > 0 ? <span aria-hidden="true">·</span> : null}
                              <span>{item}</span>
                            </span>
                          ))}
                          {schedule.last_status === "failed" ? (
                            <span className="sched-meta-item">
                              <span aria-hidden="true">·</span>
                              <span className="sched-row-failed">{t("scheduleLastFailed")}</span>
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <div className="sched-row-side">
                        <ScheduleSwitch
                          key={`${schedule.id}:${schedule.enabled ? "on" : "off"}:${busy === toggleKey ? "busy" : "idle"}`}
                          checked={schedule.enabled}
                          label={t("scheduleToggleLabel", { title: schedule.title || t("defaultReminderTitle") })}
                          disabled={busy !== null}
                          onChange={(checked) =>
                            void act(toggleKey, () =>
                              call("schedules.update", { id: schedule.id, enabled: checked }),
                            )
                          }
                        />
                        <Popover
                          className="sched-row-more"
                          title={t("more")}
                          align="end"
                          open={menu === schedule.id}
                          disabled={busy !== null}
                          onToggle={() => setMenu(menu === schedule.id ? null : schedule.id)}
                          onClose={() => setMenu(null)}
                          label={<mao-icon name="ellipsis" size={16} />}
                        >
                          <button
                            type="button"
                            className="option"
                            disabled={busy !== null}
                            onClick={() => {
                              setMenu(null);
                              void act(runKey, () => call("schedules.run", { id: schedule.id }));
                            }}
                          >
                            <span className="option-text">
                              <span className="option-name">{t("runNow")}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="option is-danger"
                            disabled={busy !== null}
                            onClick={() => {
                              setMenu(null);
                              void act(deleteKey, () => call("schedules.delete", { id: schedule.id }));
                            }}
                          >
                            <span className="option-text">
                              <span className="option-name">{t("deleteSchedule")}</span>
                            </span>
                          </button>
                        </Popover>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        {jobs.length === 0 ? null : (
          <section className="sched-jobs" aria-labelledby="sched-jobs-heading">
            <h2 id="sched-jobs-heading">{t("backgroundJobs")}</h2>
            <ul className="sched-list">
              {jobs.map((job) => {
                const key = `job:${job.id}`;
                const stoppable = job.status === "running" || job.status === "stopping";
                return (
                  <li key={job.id} className="sched-row">
                    <div className="sched-row-main">
                      <span className="sched-row-title">{job.label || job.id}</span>
                      <span className="sched-row-meta">
                        <span>{statusLabel(job.status)}</span>
                        {job.progress ? (
                          <span className="sched-meta-item">
                            <span aria-hidden="true">·</span>
                            <span>{job.progress}</span>
                          </span>
                        ) : null}
                      </span>
                    </div>
                    {stoppable ? (
                      <button
                        type="button"
                        className="sched-text-button"
                        disabled={busy !== null}
                        onClick={() =>
                          void act(key, () =>
                            call("jobs.kill", { session_id: session?.id ?? "", id: job.id, reason: "Web request" }),
                          )
                        }
                      >
                        {t("stopJob")}
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {dialogOpen ? (
        <ScheduleDialog
          info={info}
          sessionReady={session !== null}
          onClose={() => setDialogOpen(false)}
          onCreate={createSchedule}
        />
      ) : null}
    </div>
  );
}
