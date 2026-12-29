import { useSyncExternalStore } from "react";

import { useT } from "../lib/i18n.ts";
import type { AppInfo } from "../lib/rpc.ts";
import { slotFailures, subscribe } from "../lib/slotStore.ts";
import {
  retryUiPlugins,
  subscribeUiDiagnostics,
  uiPluginDiagnostics,
} from "../lib/uiPlugins.ts";

function useSlotFailures() {
  return useSyncExternalStore(subscribe, slotFailures, slotFailures);
}

function useUiDiagnostics() {
  return useSyncExternalStore(subscribeUiDiagnostics, uiPluginDiagnostics, uiPluginDiagnostics);
}

export function PluginsView({ info }: { info: AppInfo | null }) {
  const t = useT();
  const diagnostics = useUiDiagnostics();
  const failures = useSlotFailures();
  const byPlugin = new Map<string, string[]>();
  for (const [capability, route] of Object.entries(info?.capabilities ?? {})) {
    byPlugin.set(route.plugin, [...(byPlugin.get(route.plugin) ?? []), capability]);
  }
  const names = [...byPlugin.keys()].sort();

  return (
    <main className="chat">
      <header className="chat-head">
        <span className="chat-title">{t("plugins")}</span>
      </header>
      <div className="plugins-body">
        {names.length === 0 ? (
          <div className="settings-empty">{t("noMatch")}</div>
        ) : (
          <div className="settings-card">
            {names.map((plugin) => (
              <div key={plugin} className="settings-item">
                <div className="settings-item-text">
                  <div className="settings-item-name">{plugin}</div>
                  <div className="settings-item-note">{(byPlugin.get(plugin) ?? []).join(" · ")}</div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="settings-card plugins-ui-section">
          <div className="settings-item">
            <div className="settings-item-text">
              <div className="settings-item-name">{t("uiExtensions")}</div>
              <div className="settings-item-note">
                {diagnostics.entries.length === 0 ? t("uiExtensionsEmpty") : `${diagnostics.entries.length}`}
              </div>
            </div>
            <div className="plugins-ui-actions">
              <button type="button" className="plugins-ui-button" onClick={() => void retryUiPlugins()}>
                {t("uiRefresh")}
              </button>
              <button type="button" className="plugins-ui-button" onClick={() => void retryUiPlugins()}>
                {t("uiRetry")}
              </button>
            </div>
          </div>
          {diagnostics.entries.map((entry) => (
            <div key={entry.capability} className="settings-item">
              <div className="settings-item-text">
                <div className="settings-item-name">
                  {entry.capability} · {entry.slot} · {entry.id}
                </div>
                <div className="settings-item-note">
                  {t("uiPriority")} {entry.priority ?? "-"} · {t("uiOrder")} {entry.order ?? "-"}
                  {entry.provider !== undefined ? ` · ${entry.provider}` : ""}
                </div>
              </div>
            </div>
          ))}
          {diagnostics.problems.length > 0 ? (
            <div className="settings-item">
              <div className="settings-item-text">
                <div className="settings-item-name">{t("uiProblems")}</div>
                <div className="settings-item-note">
                  {diagnostics.problems.map((problem) => (
                    <div key={problem}>{problem}</div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
          {diagnostics.failures.length > 0 ? (
            <div className="settings-item">
              <div className="settings-item-text">
                <div className="settings-item-name">{t("uiFailures")}</div>
                <div className="settings-item-note">
                  {diagnostics.failures.map((failure) => (
                    <div key={`${failure.capability}:${failure.signature}`}>
                      {failure.capability}: {failure.message}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
          {failures.length > 0 ? (
            <div className="settings-item">
              <div className="settings-item-text">
                <div className="settings-item-name">{t("uiFailures")}</div>
                <div className="settings-item-note">
                  {failures.map((failure) => (
                    <div key={failure.key}>
                      {failure.key}: {failure.message}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
