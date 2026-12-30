import { useLang, useT } from "../lib/i18n.ts";
import type { SkillSummary } from "../lib/rpc.ts";
import { pluginCopy } from "../lib/pluginCatalog.ts";
import { IconTile } from "./pluginParts.tsx";
import { sourceLabel } from "./pluginText.ts";

export function SkillDetail({
  skill,
  providerPlugin,
  onBack,
}: {
  skill: SkillSummary;
  providerPlugin: string | undefined;
  onBack: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const provider =
    providerPlugin === undefined ? undefined : (pluginCopy(providerPlugin, lang)?.name ?? providerPlugin);
  const subtitle = provider ?? sourceLabel(skill.source, t);
  const stateKey =
    skill.inert !== undefined && skill.inert.length > 0
      ? "skillInert"
      : skill.active
        ? "skillActive"
        : "skillInactive";
  const paths = skill.paths ?? [];

  const row = (label: string, value: string, key?: string) => (
    <div key={key ?? label} className="plugins-about-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );

  return (
    <section aria-label={skill.name}>
      <button type="button" className="plugins-back" onClick={onBack}>
        <mao-icon name="arrow-left" size={14} />
        {t("pluginBack")}
      </button>
      <header className="plugins-detail-head">
        <IconTile icon="sparkles" size="lg" />
        <div className="plugins-detail-text">
          <h1>{skill.name}</h1>
          <p>{subtitle}</p>
        </div>
      </header>

      <section className="plugin-detail-section">
        <h2 className="plugin-detail-section-title">{t("pluginDetailIntro")}</h2>
        <div className="plugin-detail-panel">
          <p className="plugin-detail-lead">{skill.description}</p>
          {skill.whenToUse === undefined || skill.whenToUse === "" ? null : (
            <section className="skill-detail-block">
              <h3>{t("skillWhenToUse")}</h3>
              <p>{skill.whenToUse}</p>
            </section>
          )}
        </div>
      </section>

      <section className="plugin-detail-section">
        <h2 className="plugin-detail-section-title">{t("pluginDetailConfig")}</h2>
        <div className="plugin-detail-panel">
          <dl className="plugins-about">
            {row(t("skillConfigActivation"), paths.length > 0 ? t("skillConfigPathTriggered") : t("skillConfigAlways"))}
            {paths.length === 0 ? null : row(t("skillConfigPaths"), paths.join(" · "))}
            {row(t("skillConfigUserCall"), skill.invocation.userInvocable ? t("skillConfigAllowed") : t("skillConfigDenied"))}
            {row(t("skillConfigModelCall"), skill.invocation.modelInvocable ? t("skillConfigAllowed") : t("skillConfigDenied"))}
            {row(t("skillConfigCurrent"), t(stateKey))}
          </dl>
          <p className="plugin-detail-note">{t("skillConfigNote")}</p>
        </div>
      </section>

      <section className="plugin-detail-section">
        <h2 className="plugin-detail-section-title">{t("pluginDetailAbout")}</h2>
        <div className="plugin-detail-panel">
          <dl className="plugins-about">
            {row(t("pluginAboutSource"), sourceLabel(skill.source, t))}
            {row(t("skillProvider"), providerPlugin ?? skill.provider)}
            {row(t("pluginAboutId"), skill.name)}
            {skill.resourceBase === undefined
              ? null
              : row(t("pluginAboutLocation"), skill.resourceBase.path)}
            {skill.inert !== undefined && skill.inert.length > 0
              ? row(t("pluginAboutIssues"), skill.inert.join(" · "))
              : null}
          </dl>
        </div>
      </section>
    </section>
  );
}
