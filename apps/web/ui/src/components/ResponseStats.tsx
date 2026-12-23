import { useEffect, useState } from "react";

import type { MessageVars } from "@maota/i18n-protocol";

import type { LiveTurn } from "../execution.ts";
import { useT, type MessageKey } from "../lib/i18n.ts";
import { formatElapsedTime, formatTokenCount, formatTokensPerSecond } from "../stats.ts";
import type { TracePrefs } from "../tracePrefs.ts";

type Translate = (key: MessageKey, vars?: MessageVars) => string;

export function responseStatsText(
  t: Translate,
  prefs: TracePrefs,
  elapsedMs: number,
  outputTokens: number,
  tokensPerSecond: number | null,
): { text: string; hint: string } {
  const parts = [formatElapsedTime(elapsedMs)];
  if (prefs.statsTokens === "count") {
    const tokens = Math.floor(outputTokens);
    if (tokens >= 1) {
      parts.push(tokens === 1 ? t("statsTokenOne") : t("statsTokenMany", { n: formatTokenCount(tokens) }));
    }
  } else if (tokensPerSecond !== null && Number.isFinite(tokensPerSecond) && tokensPerSecond > 0) {
    parts.push(t("statsTokensPerSecond", { n: formatTokensPerSecond(tokensPerSecond) }));
  }
  return {
    text: parts.join(t("statsSeparator")),
    hint: t(prefs.statsTokens === "count" ? "statsHintCount" : "statsHintSpeed"),
  };
}

export function ResponseStats({
  prefs,
  elapsedMs,
  outputTokens,
  tokensPerSecond,
  className,
}: {
  prefs: TracePrefs;
  elapsedMs: number;
  outputTokens: number;
  tokensPerSecond: number | null;
  className?: string;
}) {
  const t = useT();
  const stats = responseStatsText(t, prefs, elapsedMs, outputTokens, tokensPerSecond);
  return (
    <span className={className} title={stats.hint} aria-label={stats.hint}>
      {stats.text}
    </span>
  );
}

export function TitleResponseStats({ live, trace }: { live: LiveTurn | null; trace: TracePrefs }) {
  const [now, setNow] = useState(() => Date.now());
  const running = live !== null && live.running && trace.stats === "title";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!running || live === null) return null;
  return (
    <ResponseStats
      className="chat-title-stats"
      prefs={trace}
      elapsedMs={Math.max(0, now - live.startedAt)}
      outputTokens={live.outputTokens}
      tokensPerSecond={live.tokensPerSecond}
    />
  );
}
