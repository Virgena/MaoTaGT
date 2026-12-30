import { useState } from "react";

import type { IconName } from "maotaui/icons";
import { describe } from "../lib/errors.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { exportPluginArchive } from "../lib/pluginExport.ts";
import { isImportantPlugin } from "../lib/pluginCatalog.ts";
import { openExternal, type PluginInfoView, type SkillSummary } from "../lib/rpc.ts";
import { CATEGORY_KEYS, pluginCategory, pluginCopy } from "../lib/pluginCatalog.ts";
import { PluginConfigPanel } from "./PluginConfigPanel.tsx";
import { IconTile, PluginSwitch, SkillLinkRow } from "./pluginParts.tsx";

export function PluginDetail({
  id,
  plugin,
  metaState,
  icon,
  enabled,
  toggling,
  skills,
  onBack,
  onEnabledChange,
  onOpenSettings,
  onOpenSkill,
  onSaved,
}: {
  id: string;
  plugin: PluginInfoView | undefined;
  metaState: "loading" | "ready" | "error";
  icon: IconName;
  enabled: boolean;
  toggling: boolean;
  skills: SkillSummary[];
  onBack: () => void;
  onEnabledChange: (enabled: boolean) => void;
  onOpenSettings: () => void;
  onOpenSkill: (name: string) => void;
  onSaved: () => Promise<void>;
}) {
  const t = useT();
  const lang = useLang();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const copy = pluginCopy(id, lang);
  const category = pluginCategory(id);
  const categoryLabel = t(CATEGORY_KEYS[category]);
  const title = copy?.name ?? id;
  const description = copy?.description ?? plugin?.description ?? "";
  const lead = description.trim() === "" ? t("pluginNoDesc") : description;

  const source =
    plugin === undefined
      ? "—"
      : `${plugin.official ? t("pluginSourceBuiltin") : t("pluginSourceLocal")}${plugin.bundle === null ? "" : ` · ${plugin.bundle}`}`;
  const developer = plugin?.author ?? (plugin?.official === true ? "MaoTa" : "—");
  const links = [
    ...(plugin?.repository === null || plugin?.repository === undefined ? [] : [plugin.repository]),
    ...(plugin?.homepage === null ||
    plugin?.homepage === undefined ||
    plugin.homepage === plugin.repository
      ? []
      : [plugin.homepage]),
  ];

  const renderAbout = () => {
    if (plugin === undefined && metaState === "loading") {
      return (
        <div className="plugins-skeleton" aria-hidden="true">
          <mao-skeleton lines={5} animated />
        </div>
      );
    }
    return (
      <dl className="plugins-about">
        <div className="plugins-about-row">
          <dt>{t("pluginAboutCategory")}</dt>
          <dd>{categoryLabel}</dd>
        </div>
        <div className="plugins-about-row">
          <dt>{t("pluginAboutDeveloper")}</dt>
          <dd>{developer}</dd>
        </div>
        <div className="plugins-about-row">
          <dt>{t("pluginAboutVersion")}</dt>
          <dd>{plugin?.version === undefined || plugin.version === "" ? "—" : plugin.version}</dd>
        </div>
        <div className="plugins-about-row">
          <dt>{t("pluginAboutPackage")}</dt>
          <dd>{plugin?.package ?? id}</dd>
        </div>
        <div className="plugins-about-row">
          <dt>{t("pluginAboutSource")}</dt>
          <dd>{source}</dd>
        </div>
        {plugin?.license === undefined || plugin.license === null || plugin.license === "" ? null : (
          <div className="plugins-about-row">
            <dt>{t("pluginAboutLicense")}</dt>
            <dd>{plugin.license}</dd>
          </div>
        )}
        {links.length === 0 ? null : (
          <div className="plugins-about-row">
            <dt>{t("pluginAboutWebsite")}</dt>
            <dd>
              {links.map((link) => (
                <button key={link} type="button" className="plugins-link" onClick={() => openExternal(link)}>
                  {link}
                  <mao-icon name="external-link" size={12} />
                </button>
              ))}
            </dd>
          </div>
        )}
        <div className="plugins-about-row">
          <dt>{t("pluginAboutId")}</dt>
          <dd>{id}</dd>
        </div>
      </dl>
    );
  };

  return (
    <section aria-label={title}>
      <button type="button" className="plugins-back" onClick={onBack}>
        <mao-icon name="arrow-left" size={14} />
        {t("pluginBack")}
      </button>
      <header className="plugins-detail-head">
        <IconTile icon={icon} size="lg" />
        <div className="plugins-detail-text">
          <h1>{title}</h1>
          <p>
            {id} · {categoryLabel}
          </p>
        </div>
        <div className="plugins-detail-actions">
          <PluginSwitch
            checked={enabled}
            label={enabled ? t("pluginDisable") : t("pluginEnable")}
            disabled={toggling}
            onChange={onEnabledChange}
          />
          {!isImportantPlugin(id) ? (
            <button
              type="button"
              className="plugins-icon-button"
              title={t("pluginExport")}
              aria-label={t("pluginExport")}
              disabled={exporting}
              onClick={() => {
                if (exporting) return;
                setExporting(true);
                setExportError(null);
                void exportPluginArchive(id)
                  .catch((error: unknown) => {
                    setExportError(`${t("pluginExportFailed")}: ${describe(error)}`);
                  })
                  .finally(() => {
                    setExporting(false);
                  });
              }}
            >
              <mao-icon name="download" size={15} />
            </button>
          ) : null}
          <button
            type="button"
            className="plugins-icon-button"
            title={t("pluginSettings")}
            aria-label={t("pluginSettings")}
            onClick={onOpenSettings}
          >
            <mao-icon name="settings-2" size={15} />
          </button>
        </div>
      </header>
      {exportError === null ? null : (
        <mao-notice className="plugins-notice" tone="danger" aria-live="assertive">
          {exportError}
        </mao-notice>
      )}

      <section className="plugin-detail-section">
        <h2 className="plugin-detail-section-title">{t("pluginDetailIntro")}</h2>
        <div className="plugin-detail-panel">
          <p className="plugin-detail-lead">{lead}</p>
          {skills.length === 0 ? null : (
            <section className="plugins-section">
              <div className="plugins-section-head">
                <h2>{t("skills")}</h2>
                <span className="plugins-section-count">{skills.length}</span>
              </div>
              <ul className="plugins-list">
                {skills.map((skill) => (
                  <SkillLinkRow key={skill.name} skill={skill} t={t} onOpen={onOpenSkill} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </section>

      {enabled ? (
        <section className="plugin-detail-section">
          <h2 className="plugin-detail-section-title">{t("pluginDetailConfig")}</h2>
          <PluginConfigPanel id={id} plugin={plugin} metaState={metaState} onSaved={onSaved} />
        </section>
      ) : null}

      <section className="plugin-detail-section">
        <h2 className="plugin-detail-section-title">{t("pluginDetailAbout")}</h2>
        {renderAbout()}
      </section>
    </section>
  );
}
