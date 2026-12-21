import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { kernel as installedKernel } from "@virgena/blmoadll";

import { boot } from "@maota/host";

const root = join(import.meta.dirname, "..", "..");
const kernelBin =
  process.argv[2] ??
  process.env.BLMOADLL_BIN ??
  installedKernel ??
  join(root, "..", "blmoadll", "target", "debug", "blmoadll.exe");
const dir = mkdtempSync(join(tmpdir(), "maota-tasks-"));

function plugin(id: string, pkg: string): string[] {
  return [
    `[plugins.${id}]`,
    `command = '${process.execPath}'`,
    `args = ['${join(root, "packages", pkg, "src", "index.ts")}']`,
    "",
  ];
}

writeFileSync(
  join(dir, "blmoadll.toml"),
  [
    ...plugin("api", "api"),
    ...plugin("model-api", "model/model-api"),
    ...plugin("model-router", "model/model-router"),
    ...plugin("jobs", "jobs/jobs"),
    ...plugin("shell", "shell/pwsh-local"),
    ...plugin("permission", "interaction/permission"),
    ...plugin("tools", "agent/tools"),
    ...plugin("session", "session"),
    ...plugin("system-prompt", "agent/system-prompt"),
    ...plugin("settings", "settings/settings"),
    ...plugin("workspace", "workspace/workspace"),
    ...plugin("agent-core", "agent/agent-core"),
    ...plugin("agent-runner", "agent/agent-runner"),
    ...plugin("schedule", "schedule/schedule"),
    "[plugins.web]",
    `command = '${process.execPath}'`,
    `args = ['${join(root, "apps", "web", "src", "index.ts")}']`,
    "",
    "[plugins.web.config]",
    "port = 0",
    "dev = false",
    "",
  ].join("\n"),
);

const kernel = await boot(join(dir, "blmoadll.toml"), {
  bin: kernelBin,
  env: { ...process.env, MAOTA_HOME: dir },
});

interface RpcError extends Error {
  code?: number;
}

async function rpc(
  method: string,
  params: Record<string, unknown> = {},
): Promise<any> {
  const info = (await kernel.invoke("web", "info")) as { url: string };
  const response = await fetch(`${info.url}/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const payload = (await response.json()) as {
    result?: unknown;
    error?: { code: number; message: string };
  };
  if (payload.error)
    throw Object.assign(new Error(payload.error.message), {
      code: payload.error.code,
    }) as RpcError;
  return payload.result;
}

async function settledJob(
  id: string,
  owner: string,
): Promise<{ status: string; detail?: string }> {
  let settled: { status: string; detail?: string } = { status: "running" };
  for (
    let attempt = 0;
    attempt < 50 &&
    (settled.status === "running" || settled.status === "stopping");
    attempt += 1
  ) {
    settled = (await kernel.invoke("jobs", "wait", {
      id,
      owner,
      timeout_ms: 500,
    })) as { status: string; detail?: string };
  }
  return settled;
}

try {
  const empty = (await rpc("schedules.list")) as { schedules: unknown[] };
  assert.deepEqual(
    empty.schedules,
    [],
    "a fresh home should list no schedules",
  );

  const finished = (await kernel.invoke("shell", "start", {
    command: "Write-Output maota-task; Start-Sleep -Milliseconds 100",
    workdir: dir,
    owner: "s1",
    label: "web task",
  })) as { job_id: string };
  assert.match(finished.job_id, /^shell-/);
  assert.equal((await settledJob(finished.job_id, "s1")).status, "completed");

  const listed = (await rpc("jobs.list", { session_id: "s1" })) as {
    jobs: Array<{
      id: string;
      kind: string;
      label: string;
      status: string;
      owner?: string;
    }>;
  };
  const job = listed.jobs.find((entry) => entry.id === finished.job_id);
  assert.ok(job, "jobs.list should return the session's job");
  assert.equal(job.kind, "shell");
  assert.equal(job.label, "web task");
  assert.equal(job.status, "completed");
  assert.equal(job.owner, "s1");
  assert.deepEqual(
    ((await rpc("jobs.list", { session_id: "s2" })) as { jobs: unknown[] })
      .jobs,
    [],
    "jobs.list should only return jobs owned by the session",
  );

  const running = (await kernel.invoke("shell", "start", {
    command: "Start-Sleep -Seconds 5",
    workdir: dir,
    owner: "s2",
    label: "long task",
  })) as { job_id: string };
  await assert.rejects(
    rpc("jobs.kill", {
      session_id: "s1",
      id: running.job_id,
      reason: "wrong owner",
    }),
    (error: RpcError) => error.code === -32602,
    "another session must not be able to stop the job",
  );
  const killed = (await rpc("jobs.kill", {
    session_id: "s2",
    id: running.job_id,
    reason: "Web request",
  })) as { outcome: string };
  assert.equal(killed.outcome, "requested");
  const s2Jobs = (await rpc("jobs.list", { session_id: "s2" })) as {
    jobs: Array<{ id: string; status: string }>;
  };
  assert.equal(
    s2Jobs.jobs.find((entry) => entry.id === running.job_id)?.status,
    "stopping",
    "jobs.kill should mark the job as stopping",
  );

  const created = (await rpc("schedules.create", {
    session_id: "s1",
    cwd: dir,
    title: "web reminder",
    mode: "remind",
    prompt: "check the tasks view",
    schedule_kind: "cron",
    cron: "0 9 * * *",
    timezone: "Asia/Shanghai",
    permission: "ask",
  })) as {
    id: string;
    title: string;
    mode: string;
    enabled: boolean;
    next_at: string | null;
    source_session_id?: string;
    source_cwd?: string;
    spec: { kind?: string; expression?: string; timezone?: string };
  };
  assert.match(created.id, /^sch-/);
  assert.equal(created.title, "web reminder");
  assert.equal(created.mode, "remind");
  assert.equal(created.enabled, true);
  assert.equal(
    created.source_session_id,
    "s1",
    "schedules.create should pass the session id as the reminder source",
  );
  assert.equal(
    created.source_cwd,
    dir,
    "schedules.create should pass the cwd as the reminder source",
  );
  assert.deepEqual(created.spec, {
    kind: "cron",
    expression: "0 9 * * *",
    timezone: "Asia/Shanghai",
  });
  assert.ok(
    created.next_at !== null && Number.isFinite(Date.parse(created.next_at)),
    "a new cron schedule should have a next run",
  );

  const listedSchedules = (await rpc("schedules.list")) as {
    schedules: Array<{ id: string }>;
  };
  assert.ok(
    listedSchedules.schedules.some((entry) => entry.id === created.id),
    "schedules.list should return the created schedule",
  );

  const paused = (await rpc("schedules.update", {
    id: created.id,
    enabled: false,
  })) as { id: string; enabled: boolean };
  assert.equal(paused.id, created.id);
  assert.equal(
    paused.enabled,
    false,
    "schedules.update should pause the schedule",
  );
  const resumed = (await rpc("schedules.update", {
    id: created.id,
    enabled: true,
  })) as { enabled: boolean; next_at: string | null };
  assert.equal(
    resumed.enabled,
    true,
    "schedules.update should resume the schedule",
  );
  assert.ok(
    resumed.next_at !== null,
    "a resumed schedule should keep its next run",
  );

  await assert.rejects(
    rpc("schedules.create", {
      session_id: "s1",
      cwd: dir,
      title: "bad reminder",
      mode: "remind",
      prompt: "never runs",
      schedule_kind: "cron",
      cron: "not a cron",
      timezone: "Asia/Shanghai",
      permission: "ask",
    }),
    (error: RpcError) => error.code === -32602,
    "an invalid cron expression should be refused through the bridge",
  );

  mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(
    join(dir, "scripts", "hello.ps1"),
    'Write-Output "maota-schedule"\n',
    "utf8",
  );
  const scriptSchedule = (await kernel.invoke("schedule", "create", {
    title: "script schedule",
    mode: "script",
    permission: "full",
    schedule_kind: "every",
    every_seconds: 3600,
    script_path: "hello.ps1",
    workdir: dir,
  })) as { id: string };
  const run = (await rpc("schedules.run", { id: scriptSchedule.id })) as {
    schedule_id: string;
    status: string;
    stdout?: string;
  };
  assert.equal(run.schedule_id, scriptSchedule.id);
  assert.equal(
    run.status,
    "completed",
    `schedules.run should execute the schedule, got ${JSON.stringify(run)}`,
  );
  assert.match(String(run.stdout), /maota-schedule/);
  const history = (await kernel.invoke("schedule", "history", {
    id: scriptSchedule.id,
    limit: 5,
  })) as { runs: Array<{ status: string }> };
  assert.equal(
    history.runs[0]?.status,
    "completed",
    "schedules.run should record the run in history",
  );

  const deleted = (await rpc("schedules.delete", { id: created.id })) as {
    id: string;
    deleted: boolean;
  };
  assert.equal(deleted.id, created.id);
  assert.equal(deleted.deleted, true);
  const after = (await rpc("schedules.list")) as {
    schedules: Array<{ id: string }>;
  };
  assert.equal(
    after.schedules.some((entry) => entry.id === created.id),
    false,
    "schedules.delete should remove the schedule",
  );
  await assert.rejects(
    rpc("schedules.delete", { id: "sch-missing" }),
    (error: RpcError) => error.code === -32602,
    "deleting an unknown schedule should be refused",
  );
} finally {
  await kernel.shutdown("ui_quit");
}

console.log("tasks integration smoke ok");
