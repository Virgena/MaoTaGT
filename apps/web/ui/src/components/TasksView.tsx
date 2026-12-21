import { useCallback, useEffect, useRef, useState } from "react";

import { describe } from "../lib/errors.ts";
import { getLang, useT, type MessageKey } from "../lib/i18n.ts";
import { useMaoInput } from "../lib/maoEvents.ts";
import { call } from "../lib/rpc.ts";

interface Job {
  id: string;
  kind: string;
  label: string;
  status: string;
  progress?: string;
}

interface Schedule {
  id: string;
  title: string;
  mode: string;
  enabled: boolean;
  next_at: string | null;
  run_count: number;
  last_status?: string;
}

type Tone = "primary" | "secondary" | "success" | "warning" | "danger" | "info" | "neutral";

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

function statusTone(status: string): Tone {
  switch (status) {
    case "running":
      return "primary";
    case "stopping":
      return "warning";
    case "completed":
      return "success";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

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

export function TasksView({ session }: { session: { id: string; cwd: string } | null }) {
  const t = useT();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [title, setTitle] = useState(() => t("defaultReminderTitle"));
  const [prompt, setPrompt] = useState(() => t("defaultReminderPrompt"));
  const [cron, setCron] = useState("0 9 * * *");
  const [timezone, setTimezone] = useState("Asia/Shanghai");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const titleRef = useMaoInput(setTitle);
  const promptRef = useMaoInput(setPrompt);
  const cronRef = useMaoInput(setCron);
  const timezoneRef = useMaoInput(setTimezone);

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

  const create = async (): Promise<void> => {
    if (session === null || busy !== null) return;
    setBusy("create");
    setActionError(null);
    try {
      await call("schedules.create", {
        session_id: session.id,
        cwd: session.cwd,
        title,
        mode: "remind",
        prompt,
        schedule_kind: "cron",
        cron,
        timezone,
        permission: "ask",
      });
      await refresh();
    } catch (failure) {
      setActionError(describe(failure));
    } finally {
      setBusy(null);
    }
  };

  const statusLabel = (status: string): string => {
    const key = STATUS_KEYS[status];
    return key === undefined ? status : t(key);
  };

  const error = actionError ?? loadError;
  const canCreate =
    session !== null &&
    busy === null &&
    title.trim() !== "" &&
    prompt.trim() !== "" &&
    cron.trim() !== "" &&
    timezone.trim() !== "";

  return (
    <div className="tasks-view sched-view">
      <header className="tasks-head">
        <div>
          <h1>{t("schedules")}</h1>
          <p>{t("schedulesDescription")}</p>
        </div>
      </header>

      {error === null ? null : (
        <mao-notice className="sched-notice" tone="danger" aria-live="assertive">
          {error}
        </mao-notice>
      )}

      <section className="sched-section" aria-labelledby="sched-jobs-heading">
        <div className="sched-section-head">
          <h2 id="sched-jobs-heading">{t("backgroundJobs")}</h2>
          {jobs.length === 0 ? null : <span className="sched-count">{jobs.length}</span>}
        </div>
        {!loaded ? (
          <div className="sched-card sched-loading" aria-hidden="true">
            <mao-skeleton lines={2} animated />
          </div>
        ) : jobs.length === 0 ? (
          <div className="sched-empty-card">
            <mao-empty icon="terminal" title={t("noBackgroundJobs")} description={t("noBackgroundJobsHint")} />
          </div>
        ) : (
          <div className="sched-list">
            {jobs.map((job) => {
              const key = `job:${job.id}`;
              const stoppable = job.status === "running" || job.status === "stopping";
              return (
                <article key={job.id} className="sched-card">
                  <div className="sched-card-main">
                    <div className="sched-card-title">
                      <span className="sched-card-name">{job.label || job.id}</span>
                      <mao-badge tone={statusTone(job.status)}>{statusLabel(job.status)}</mao-badge>
                    </div>
                    <div className="sched-card-meta">
                      {job.label ? <span className="sched-mono">{job.id}</span> : null}
                      <span>{job.kind}</span>
                      {job.progress ? <span>{job.progress}</span> : null}
                    </div>
                  </div>
                  {stoppable ? (
                    <div className="sched-card-actions">
                      <mao-button
                        color="danger"
                        variant="bordered"
                        size="sm"
                        loading={busy === key}
                        disabled={busy !== null}
                        onClick={() =>
                          void act(key, () =>
                            call("jobs.kill", { session_id: session?.id ?? "", id: job.id, reason: "Web request" }),
                          )
                        }
                      >
                        {t("stopJob")}
                      </mao-button>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="sched-section" aria-labelledby="sched-list-heading">
        <div className="sched-section-head">
          <h2 id="sched-list-heading">{t("scheduleList")}</h2>
          {schedules.length === 0 ? null : <span className="sched-count">{schedules.length}</span>}
        </div>
        {!loaded ? (
          <div className="sched-card sched-loading" aria-hidden="true">
            <mao-skeleton lines={2} animated />
          </div>
        ) : schedules.length === 0 ? (
          <div className="sched-empty-card">
            <mao-empty icon="calendar-clock" title={t("noSchedules")} description={t("noSchedulesHint")} />
          </div>
        ) : (
          <div className="sched-list">
            {schedules.map((schedule) => {
              const runKey = `run:${schedule.id}`;
              const pauseKey = `pause:${schedule.id}`;
              const deleteKey = `delete:${schedule.id}`;
              const modeKey = MODE_KEYS[schedule.mode];
              const next = formatWhen(schedule.next_at);
              return (
                <article key={schedule.id} className="sched-card">
                  <div className="sched-card-main">
                    <div className="sched-card-title">
                      <span className="sched-card-name">{schedule.title}</span>
                      <mao-badge tone={schedule.enabled ? "primary" : "neutral"}>
                        {t(schedule.enabled ? "scheduleActive" : "schedulePaused")}
                      </mao-badge>
                    </div>
                    <div className="sched-card-meta">
                      <span>{modeKey === undefined ? schedule.mode : t(modeKey)}</span>
                      <span className="sched-meta-item">
                        <mao-icon name="clock" size={13} />
                        {next === null ? t("scheduleEnded") : t("scheduleNext", { when: next })}
                      </span>
                      <span>{t("runCount", { n: schedule.run_count })}</span>
                      {schedule.last_status ? (
                        <mao-badge tone={statusTone(schedule.last_status)}>
                          {t("lastRun", { status: statusLabel(schedule.last_status) })}
                        </mao-badge>
                      ) : null}
                    </div>
                  </div>
                  <div className="sched-card-actions">
                    <mao-button
                      size="sm"
                      variant="bordered"
                      loading={busy === runKey}
                      disabled={busy !== null}
                      onClick={() => void act(runKey, () => call("schedules.run", { id: schedule.id }))}
                    >
                      <mao-icon name="play" size={13} />
                      {t("runNow")}
                    </mao-button>
                    <mao-button
                      size="sm"
                      variant="bordered"
                      loading={busy === pauseKey}
                      disabled={busy !== null}
                      onClick={() =>
                        void act(pauseKey, () =>
                          call("schedules.update", { id: schedule.id, enabled: !schedule.enabled }),
                        )
                      }
                    >
                      <mao-icon name={schedule.enabled ? "pause" : "play"} size={13} />
                      {t(schedule.enabled ? "pauseSchedule" : "resumeSchedule")}
                    </mao-button>
                    <mao-button
                      color="danger"
                      variant="bordered"
                      size="sm"
                      loading={busy === deleteKey}
                      disabled={busy !== null}
                      onClick={() => void act(deleteKey, () => call("schedules.delete", { id: schedule.id }))}
                    >
                      <mao-icon name="trash-2" size={13} />
                      {t("deleteSchedule")}
                    </mao-button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="sched-section" aria-labelledby="sched-new-heading">
        <div className="sched-section-head">
          <h2 id="sched-new-heading">{t("newReminder")}</h2>
        </div>
        <div className="sched-form-card" ref={formRef}>
          <div className="sched-form-grid">
            <mao-text-field
              ref={titleRef}
              label={t("reminderTitle")}
              value={title}
              disabled={session === null}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void create();
                }
              }}
            />
            <mao-text-area
              ref={promptRef}
              label={t("reminderPrompt")}
              rows={4}
              value={prompt}
              disabled={session === null}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void create();
                }
              }}
            />
            <div className="sched-form-row">
              <mao-text-field
                ref={cronRef}
                className="sched-cron"
                label={t("cronExpression")}
                hint={t("cronHint")}
                value={cron}
                disabled={session === null}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void create();
                  }
                }}
              />
              <mao-text-field
                ref={timezoneRef}
                label={t("timezoneLabel")}
                hint={t("timezoneHint")}
                value={timezone}
                disabled={session === null}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void create();
                  }
                }}
              />
            </div>
          </div>
          <div className="sched-form-foot">
            <span className="sched-form-note">
              <mao-icon name="info" size={14} />
              {session === null ? t("reminderNeedsSession") : t("reminderNote")}
            </span>
            {session === null ? null : (
              <mao-button
                color="primary"
                loading={busy === "create"}
                disabled={!canCreate}
                onClick={() => void create()}
              >
                {t("createReminder")}
              </mao-button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
