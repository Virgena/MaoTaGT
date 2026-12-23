import { existsSync, readFileSync } from "node:fs";

import { messageSource } from "./document.ts";
import { commitCompaction, load, save, saveArtifact, type Limits } from "./store.ts";

export function checkCompaction(root: string, limits: Limits, problems: string[]): void {
  const compact = {
    role: "user",
    name: "compact",
    content: "folded note",
    source: { kind: "compact", id: "compact-one", folded: 3, trigger: "manual" },
  };
  save(root, { id: "compact", cwd: "E:\\proj", messages: [compact] }, limits);
  const restoredCompact = load(root, "compact", "E:\\proj", limits);
  const compactSource = messageSource(restoredCompact.messages[0]?.source);
  if (compactSource?.kind !== "compact" || compactSource.folded !== 3 || compactSource.trigger !== "manual") {
    problems.push(`a compact source came back as ${JSON.stringify(compactSource)}`);
  }
  const artifact = saveArtifact(root, {
    id: "compact",
    cwd: "E:\\proj",
    name: "tool-output",
    content: "full output",
  });
  if (!existsSync(artifact.path) || readFileSync(artifact.path, "utf8") !== "full output") {
    problems.push("a saved artifact did not round-trip");
  }
  commitCompaction(
    root,
    {
      id: "compact",
      cwd: "E:\\proj",
      messages: [compact],
      record: {
        id: "compact-one",
        at: new Date().toISOString(),
        trigger: "manual",
        kind: "summary",
        status: "committed",
        folded: 3,
        chars_before: 900,
        chars_after: 300,
        artifacts: [artifact],
      },
      archive: { messages: [{ role: "user", content: "old" }] },
    },
    limits,
  );
  const committed = load(root, "compact", "E:\\proj", limits);
  if (committed.compactions.length !== 1 || committed.compactions[0]?.archive?.messages !== 1) {
    problems.push(`a compaction record did not round-trip: ${JSON.stringify(committed.compactions)}`);
  }
  if (committed.compactions[0]?.archive === undefined || !existsSync(committed.compactions[0].archive.path)) {
    problems.push("a compaction archive was not written");
  }
  const restoredTimeline = committed.timeline ?? [];
  if (
    restoredTimeline.length !== 2 ||
    restoredTimeline[0]?.content !== "old" ||
    restoredTimeline[1]?.source?.kind !== "compact" ||
    restoredTimeline[1]?.source?.saved_chars !== 600
  ) {
    problems.push(`a folded session restored the timeline as ${JSON.stringify(restoredTimeline)}`);
  }

  const note = (id: string, folded: number) => ({
    role: "user",
    name: "compact",
    content: `note ${id}`,
    source: { kind: "compact", id, folded, trigger: "manual" },
  });
  const firstArchive = [{ role: "user", content: "q1" }, { role: "assistant", content: "a1" }];
  const firstRecord = {
    id: "chain-one",
    at: new Date().toISOString(),
    trigger: "manual",
    kind: "summary",
    status: "committed",
    folded: 2,
    chars_before: 400,
    chars_after: 200,
    artifacts: [],
  };
  save(root, { id: "chain", cwd: "E:\\proj", messages: firstArchive }, limits);
  commitCompaction(
    root,
    {
      id: "chain",
      cwd: "E:\\proj",
      messages: [note("chain-one", 2), { role: "user", content: "q2" }, { role: "assistant", content: "a2" }],
      record: firstRecord,
      archive: { messages: firstArchive },
    },
    limits,
  );
  save(
    root,
    {
      id: "chain",
      cwd: "E:\\proj",
      messages: [note("chain-one", 2), { role: "user", content: "q2" }, { role: "assistant", content: "a2" }, { role: "user", content: "q3" }],
    },
    limits,
  );
  commitCompaction(
    root,
    {
      id: "chain",
      cwd: "E:\\proj",
      messages: [note("chain-two", 3), { role: "user", content: "q3" }],
      record: { ...firstRecord, id: "chain-two", folded: 3, chars_before: 900, chars_after: 300 },
      archive: {
        messages: [note("chain-one", 2), { role: "user", content: "q2" }, { role: "assistant", content: "a2" }],
      },
    },
    limits,
  );
  const chain = (load(root, "chain", "E:\\proj", limits).timeline ?? []).map((message) =>
    message.source?.kind === "compact" ? `[${message.source.id}:${message.source.saved_chars ?? 0}]` : message.content
  );
  if (chain.join("|") !== "q1|a1|[chain-one:200]|q2|a2|[chain-two:600]|q3") {
    problems.push(`a twice-folded session restored the timeline as ${chain.join("|")}`);
  }
}
