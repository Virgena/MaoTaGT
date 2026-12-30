import { useCallback, useEffect, useState } from "react";

import { describe } from "../lib/errors.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { call, canUpdateInPlace, openExternal, updateInPlace, type AppInfo, type AppUpdates } from "../lib/rpc.ts";
import { Markdown } from "./MessageItem.tsx";

function formatDate(iso: string, lang: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric" }).format(date);
}

export function AboutSettings({ info }: { info: AppInfo | null }) {
  const t = useT();
  const lang = useLang();
  const [updates, setUpdates] = useState<AppUpdates | null>(null);
  const [checking, setChecking] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateFailure, setUpdateFailure] = useState<string | null>(null);

  const check = useCallback(async (): Promise<void> => {
    setChecking(true);
    setFailure(null);
    try {
      setUpdates(await call<AppUpdates>("app.updates"));
    } catch (error) {
      setFailure(describe(error));
    } finally {
      setChecking(false);
    }
  }, []);

  const startUpdate = useCallback(async (url: string): Promise<void> => {
    if (!canUpdateInPlace()) {
      openExternal(url);
      return;
    }
    setUpdating(true);
    setUpdateFailure(null);
    try {
      await updateInPlace();
    } catch (error) {
      setUpdating(false);
      setUpdateFailure(describe(error));
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  const version = info?.version === undefined || info.version === "" ? "—" : `v${info.version}`;
  const latest = updates?.latest ?? null;
  const updateAvailable = updates?.update_available === true && latest !== null;
  const inPlace = canUpdateInPlace();
  let status = t("checkingUpdates");
  let statusClass = "about-update-status";
  if (updateFailure !== null) {
    status = t("updateStartFailed", { message: updateFailure });
    statusClass += " is-error";
  } else if (updating) {
    status = t("startingUpdate");
  } else if (failure !== null) {
    status = t("updateCheckFailed", { message: failure });
    statusClass += " is-error";
  } else if (!(checking && updates === null)) {
    if (latest === null) {
      status = t("noReleases");
    } else if (updateAvailable) {
      status = t("updateAvailable", { version: `v${latest.version}` });
      statusClass += " is-new";
    } else {
      status = t("upToDate");
    }
  }
  const published = latest === null ? "" : formatDate(latest.published_at, lang);

  return (
    <div className="about-settings">
      <div className="settings-block" id="settings-about-version">
        <div className="settings-card about-identity">
          <div className="about-name">MaoTa</div>
          <div className="about-version">
            <span className="about-version-label">{t("currentVersion")}</span>
            <span className="about-version-value">{version}</span>
          </div>
        </div>
      </div>

      <div className="settings-block" id="settings-about-updates">
        <div className="settings-block-head">{t("versionUpdates")}</div>
        <div className="settings-card">
          <div className="settings-item about-update-row">
            <div className="settings-item-text">
              <div className="settings-item-name">{t("latestVersion")}</div>
              <div className={statusClass} role="status" aria-live="polite">{status}</div>
            </div>
            <div className="settings-item-control about-update-actions">
              {updateAvailable && latest !== null ? (
                <mao-button
                  size="sm"
                  color="primary"
                  loading={updating}
                  onClick={() => void startUpdate(latest.url)}
                >
                  {updating ? null : <mao-icon name="download" size={14} />}
                  {inPlace ? t("updateNow") : t("getUpdate")}
                </mao-button>
              ) : null}
              <mao-button
                size="sm"
                variant="bordered"
                loading={checking}
                disabled={updating}
                onClick={() => void check()}
              >
                {t("checkUpdates")}
              </mao-button>
            </div>
          </div>
          {latest === null ? null : (
            <div className="about-release">
              <div className="about-release-head">
                <span className="about-release-version">v{latest.version}</span>
                {published === "" ? null : <span className="about-release-date">{t("publishedOn", { date: published })}</span>}
                {latest.url === "" ? null : (
                  <a
                    className="about-release-link"
                    href={latest.url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      event.preventDefault();
                      openExternal(latest.url);
                    }}
                  >
                    {t("viewRelease")}
                    <mao-icon name="external-link" size={12} />
                  </a>
                )}
              </div>
              {latest.notes.trim() === "" ? null : (
                <div className="about-release-notes">
                  <Markdown text={latest.notes} />
                </div>
              )}
            </div>
          )}
          {updates === null || updates.releases_url === "" ? null : (
            <div className="about-foot">
              <a
                className="about-release-link"
                href={updates.releases_url}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  event.preventDefault();
                  openExternal(updates.releases_url);
                }}
              >
                {t("viewAllReleases")}
                <mao-icon name="external-link" size={12} />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
