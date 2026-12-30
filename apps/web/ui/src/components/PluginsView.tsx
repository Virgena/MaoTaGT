import type { IconName } from "maotaui/icons";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { describe } from "../lib/errors.ts";
import { useLang, useT } from "../lib/i18n.ts";
import {
  CATEGORY_ICONS,
  isImportantPlugin,
  isPluginConfigurable,
  pluginCategory,
  pluginCopy,
} from "../lib/pluginCatalog.ts";
import { call, type AppInfo, type PluginInfoView, type SkillSummary } from "../lib/rpc.ts";
import { PluginDetail } from "./PluginDetail.tsx";
import { PluginImportDialog, type PluginImportMode } from "./PluginImportDialog.tsx";
import { Popover } from "./Popover.tsx";
import { SkillDetail } from "./SkillDetail.tsx";
import { IconTile, PluginSwitch, SkillLinkRow } from "./pluginParts.tsx";

type Tab = "plugins" | "mcp" | "skills";
type Detail =
  | { kind: "builtin" }
  | { kind: "plugin"; id: string; from?: "builtin" }
  | { kind: "skill"; name: string; from?: { id: string; builtin?: boolean } };

export function PluginsView({
  info: infoProp,
  cwd,
  onOpenSettings,
}: {
  info: AppInfo | null;
  cwd: string;
  onOpenSettings?: (pluginId: string) => void;
}) {
  const t = useT();
  const lang = useLang();
  const [info, setInfo] = useState<AppInfo | null>(infoProp);
  const [tab, setTab] = useState<Tab>("plugins");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [skillsState, setSkillsState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [pluginMeta, setPluginMeta] = useState<PluginInfoView[]>([]);
  const [metaState, setMetaState] = useState<"loading" | "ready" | "error">("loading");
  const [toggling, setToggling] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [importMode, setImportMode] = useState<PluginImportMode | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const viewRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setInfo(infoProp);
  }, [infoProp]);

  useEffect(() => {
    viewRef.current?.scrollTo({ top: 0 });
  }, [detail, tab]);

  const hasSkillRegistry = info?.capabilities["skill"] !== undefined;

  const loadSkills = useCallback(async (): Promise<void> => {
    setSkillsState("loading");
    try {
      const reply = await call<{ skills?: SkillSummary[] }>("skills.list", { cwd, explicit: true });
      setSkills(reply.skills ?? []);
      setSkillsState("ready");
    } catch {
      setSkillsState("error");
    }
  }, [cwd]);

  const loadMeta = useCallback(async (): Promise<void> => {
    try {
      const reply = await call<{ plugins?: PluginInfoView[] }>("plugins.list");
      setPluginMeta(reply.plugins ?? []);
      setMetaState("ready");
    } catch {
      setMetaState("error");
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta, info]);

  useEffect(() => {
    if (info === null) return;
    if (!hasSkillRegistry) {
      setSkills([]);
      setSkillsState("ready");
      return;
    }
    void loadSkills();
  }, [hasSkillRegistry, info === null, loadSkills]);

  const refresh = async (): Promise<void> => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [next] = await Promise.all([call<AppInfo>("app.info"), loadMeta()]);
      setInfo(next);
      if (next.capabilities["skill"] !== undefined) await loadSkills();
    } catch (error) {
      setRefreshError(describe(error));
    } finally {
      setRefreshing(false);
    }
  };

  const togglePlugin = async (id: string, enabled: boolean): Promise<void> => {
    if (toggling !== null) return;
    setToggling(id);
    setToggleError(null);
    try {
      await call("plugins.set_enabled", { id, enabled });
      await loadMeta();
    } catch (error) {
      setToggleError(describe(error));
    } finally {
      setToggling(null);
    }
  };

  const capabilities = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const [name, route] of Object.entries(info?.capabilities ?? {})) {
      const list = map.get(route.plugin) ?? [];
      list.push(name);
      map.set(route.plugin, list);
    }
    return map;
  }, [info]);

  const metaById = useMemo(() => {
    const map = new Map<string, PluginInfoView>();
    for (const plugin of pluginMeta) map.set(plugin.id, plugin);
    return map;
  }, [pluginMeta]);

  const configurablePlugins = useMemo(
    () =>
      pluginMeta
        .filter((plugin) => isPluginConfigurable(plugin.id, plugin.config))
        .sort((left, right) => left.id.localeCompare(right.id)),
    [pluginMeta],
  );
  const builtinConfigurable = useMemo(
    () => configurablePlugins.filter((plugin) => plugin.official && isImportantPlugin(plugin.id)),
    [configurablePlugins],
  );
  const externalConfigurable = useMemo(
    () => configurablePlugins.filter((plugin) => !plugin.official || !isImportantPlugin(plugin.id)),
    [configurablePlugins],
  );

  const skillsByPlugin = useMemo(() => {
    const map = new Map<string, SkillSummary[]>();
    for (const skill of skills) {
      const plugin = info?.capabilities[skill.provider]?.plugin;
      if (plugin === undefined) continue;
      const list = map.get(plugin) ?? [];
      list.push(skill);
      map.set(plugin, list);
    }
    return map;
  }, [info, skills]);

  const needle = query.trim().toLowerCase();

  const pluginText = useCallback(
    (plugin: string) => {
      const copy = pluginCopy(plugin, lang);
      const meta = metaById.get(plugin);
      const name = copy?.name ?? plugin;
      const description =
        copy?.description ??
        (meta?.description !== undefined && meta.description !== ""
          ? meta.description
          : t("pluginGenericDesc"));
      return { name, description };
    },
    [lang, metaById, t],
  );

  const filteredSkills = useMemo(() => {
    if (needle === "") return skills;
    return skills.filter((skill) => {
      const plugin = info?.capabilities[skill.provider]?.plugin ?? "";
      return `${skill.name} ${skill.description} ${skill.whenToUse ?? ""} ${skill.source} ${plugin}`
        .toLowerCase()
        .includes(needle);
    });
  }, [info, needle, skills]);

  const activeDetail =
    detail === null
      ? null
      : detail.kind === "builtin"
        ? detail
        : detail.kind === "skill"
          ? detail
          : metaById.has(detail.id) || capabilities.has(detail.id)
            ? detail
            : null;

  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: "plugins", label: t("plugins"), count: configurablePlugins.length },
    { id: "mcp", label: "MCP", count: 0 },
    { id: "skills", label: t("skills"), ...(skillsState === "ready" || skillsState === "error" ? { count: skills.length } : {}) },
  ];

  const placeholder = t("skillSearch");

  const showSearch = tab === "skills";

  const changeTab = (next: Tab): void => {
    setTab(next);
    setQuery("");
    setDetail(null);
  };

  const renderEmpty = (icon: IconName, title: string, description?: string) => (
    <div className="plugins-empty">
      {description === undefined ? (
        <mao-empty icon={icon} title={title} />
      ) : (
        <mao-empty icon={icon} title={title} description={description} />
      )}
    </div>
  );

  const renderConfigurableRow = (plugin: PluginInfoView, from?: "builtin") => {
    const text = pluginText(plugin.id);
    const enabled = !plugin.disabled;
    return (
      <li key={plugin.id} className="plugins-row plugins-configurable-row">
        <button
          type="button"
          className="plugins-row-open"
          onClick={() => setDetail({ kind: "plugin", id: plugin.id, ...(from === undefined ? {} : { from }) })}
        >
          <IconTile icon={CATEGORY_ICONS[pluginCategory(plugin.id)]} />
          <span className="plugins-row-text">
            <span className="plugins-row-title">
              <span className="plugins-row-name">{text.name}</span>
              {text.name === plugin.id ? null : <span className="plugins-row-meta">{plugin.id}</span>}
            </span>
            <span className="plugins-row-desc">{text.description}</span>
          </span>
        </button>
        <div className="plugins-row-actions">
          <PluginSwitch
            checked={enabled}
            label={enabled ? t("pluginDisable") : t("pluginEnable")}
            disabled={toggling !== null}
            onChange={(next) => void togglePlugin(plugin.id, next)}
          />
          <button
            type="button"
            className="plugins-icon-button"
            title={t("pluginSettings")}
            aria-label={`${t("pluginSettings")} ${text.name}`}
            onClick={() => onOpenSettings?.(plugin.id)}
          >
            <mao-icon name="settings-2" size={15} />
          </button>
        </div>
      </li>
    );
  };

  const renderList = () => {
    if (info === null) {
      return (
        <div className="plugins-list" aria-hidden="true">
          <div className="plugins-skeleton">
            <mao-skeleton lines={2} animated />
          </div>
          <div className="plugins-skeleton">
            <mao-skeleton lines={2} animated />
          </div>
        </div>
      );
    }
    if (tab === "plugins") {
      return (
        <ul className="plugins-list">
          <li>
            <button
              type="button"
              className="plugins-row plugins-row-button"
              onClick={() => setDetail({ kind: "builtin" })}
            >
              <IconTile icon="package" />
              <span className="plugins-row-text">
                <span className="plugins-row-title">
                  <span className="plugins-row-name">{t("pluginBuiltinFolder")}</span>
                  <span className="plugins-row-meta">
                    {t("pluginConfigurableCount", { n: builtinConfigurable.length })}
                  </span>
                </span>
                <span className="plugins-row-desc">{t("pluginBuiltinFolderDesc")}</span>
              </span>
              <mao-icon name="chevron-right" size={15} className="plugins-chevron" />
            </button>
          </li>
          {externalConfigurable.map((plugin) => renderConfigurableRow(plugin))}
        </ul>
      );
    }
    if (tab === "mcp") {
      return renderEmpty("plug", t("pluginMcpEmpty"), t("pluginMcpEmptyHint"));
    }
    if (tab === "skills") {
      if (!hasSkillRegistry) return renderEmpty("sparkles", t("skillsOff"));
      if (skillsState === "loading" || skillsState === "idle") {
        return (
          <div className="plugins-list" aria-hidden="true">
            <div className="plugins-skeleton">
              <mao-skeleton lines={2} animated />
            </div>
            <div className="plugins-skeleton">
              <mao-skeleton lines={2} animated />
            </div>
          </div>
        );
      }
      if (skillsState === "error") {
        return (
          <mao-notice className="plugins-notice" tone="danger" aria-live="assertive">
            {t("pluginSkillsError")}
          </mao-notice>
        );
      }
      if (skills.length === 0) return renderEmpty("sparkles", t("noSkills"));
      if (filteredSkills.length === 0) return renderEmpty("search", t("pluginNoMatch"));
      return (
        <ul className="plugins-list">
          {filteredSkills.map((skill) => (
            <SkillLinkRow
              key={skill.name}
              skill={skill}
              t={t}
              onOpen={(name) => setDetail({ kind: "skill", name })}
            />
          ))}
        </ul>
      );
    }
    return null;
  };

  const renderBuiltinFolder = () => {
    const label = t("pluginBuiltinFolder");
    const description = t("pluginBuiltinFolderDesc");
    const plugins = builtinConfigurable;
    const loading = metaState === "loading" && pluginMeta.length === 0;
    let content: ReactNode;
    if (loading) {
      content = (
        <div className="plugins-list" aria-hidden="true">
          <div className="plugins-skeleton">
            <mao-skeleton lines={2} animated />
          </div>
          <div className="plugins-skeleton">
            <mao-skeleton lines={2} animated />
          </div>
        </div>
      );
    } else if (metaState === "error") {
      content = (
        <mao-notice className="plugins-notice" tone="danger" aria-live="assertive">
          {t("pluginConfigLoadFailed")}
        </mao-notice>
      );
    } else if (plugins.length === 0) {
      content = renderEmpty("settings-2", t("pluginNoConfigurable"), t("pluginNoConfigurableHint"));
    } else {
      content = <ul className="plugins-list">{plugins.map((plugin) => renderConfigurableRow(plugin, "builtin"))}</ul>;
    }
    return (
      <section aria-label={label}>
        <button type="button" className="plugins-back" onClick={() => setDetail(null)}>
          <mao-icon name="arrow-left" size={14} />
          {t("pluginBack")}
        </button>
        <header className="plugins-detail-head">
          <IconTile icon="package" size="lg" />
          <div className="plugins-detail-text">
            <h1>{label}</h1>
            <p>
              {t("pluginConfigurableCount", { n: plugins.length })} · {description}
            </p>
          </div>
        </header>
        {toggleError === null ? null : (
          <mao-notice className="plugins-notice" tone="danger" aria-live="assertive">
            {toggleError}
          </mao-notice>
        )}
        {content}
      </section>
    );
  };

  const renderDetail = () => {
    if (activeDetail === null) return null;
    if (activeDetail.kind === "builtin") return renderBuiltinFolder();
    if (activeDetail.kind === "plugin") {
      const id = activeDetail.id;
      const plugin = metaById.get(id);
      return (
        <PluginDetail
          key={id}
          id={id}
          plugin={plugin}
          metaState={metaState}
          icon={CATEGORY_ICONS[pluginCategory(id)]}
          enabled={plugin?.disabled !== true}
          toggling={toggling === id}
          skills={skillsByPlugin.get(id) ?? []}
          onBack={() => setDetail(activeDetail.from === "builtin" ? { kind: "builtin" } : null)}
          onEnabledChange={(next) => void togglePlugin(id, next)}
          onOpenSettings={() => onOpenSettings?.(id)}
          onOpenSkill={(name) =>
            setDetail({
              kind: "skill",
              name,
              from: { id, ...(activeDetail.from === "builtin" ? { builtin: true } : {}) },
            })
          }
          onSaved={async () => {
            await loadMeta();
          }}
        />
      );
    }
    const skill = skills.find((candidate) => candidate.name === activeDetail.name);
    const back = (): void => {
      if (activeDetail.from !== undefined) {
        setDetail({
          kind: "plugin",
          id: activeDetail.from.id,
          ...(activeDetail.from.builtin === true ? { from: "builtin" as const } : {}),
        });
      } else {
        setDetail(null);
      }
    };
    if (skill === undefined) {
      return (
        <section>
          <button type="button" className="plugins-back" onClick={back}>
            <mao-icon name="arrow-left" size={14} />
            {t("pluginBack")}
          </button>
          {skillsState === "loading" || skillsState === "idle" ? (
            <div className="plugins-skeleton" aria-hidden="true">
              <mao-skeleton lines={4} animated />
            </div>
          ) : (
            renderEmpty("sparkles", t("noSkills"))
          )}
        </section>
      );
    }
    return (
      <SkillDetail
        key={skill.name}
        skill={skill}
        providerPlugin={info?.capabilities[skill.provider]?.plugin}
        onBack={back}
      />
    );
  };

  return (
    <main className="plugins-view" ref={viewRef}>
      <div className="plugins-shell">
        {activeDetail === null ? (
          <>
            <header className="plugins-head">
              <div>
                <h1>{t("plugins")}</h1>
                <p>{t("pluginsSubtitle")}</p>
              </div>
              <div className="plugins-head-actions">
                <button
                  type="button"
                  className="plugins-refresh is-icon"
                  title={t("uiRefresh")}
                  aria-label={t("uiRefresh")}
                  disabled={refreshing}
                  onClick={() => void refresh()}
                >
                  <mao-icon
                    name="refresh-cw"
                    size={15}
                    className={refreshing ? "is-spinning" : undefined}
                  />
                </button>
                <Popover
                  className="plugins-action-anchor plugins-add-anchor"
                  title={t("pluginAdd")}
                  open={addOpen}
                  outside
                  align="end"
                  portalPlacement="below"
                  onToggle={() => setAddOpen((open) => !open)}
                  onClose={() => setAddOpen(false)}
                  label={
                    <>
                      <mao-icon name="plus" size={15} />
                      <span>{t("pluginAdd")}</span>
                      <mao-icon name="chevron-down" size={13} />
                    </>
                  }
                >
                  <div className="plugins-menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="option plugins-menu-option"
                      onClick={() => {
                        setAddOpen(false);
                        setImportMode("network");
                      }}
                    >
                      <mao-icon name="external-link" size={14} />
                      <span className="option-text">
                        <span className="option-name">{t("pluginImportNetwork")}</span>
                        <span className="option-note">{t("pluginImportNetworkNote")}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="option plugins-menu-option"
                      onClick={() => {
                        setAddOpen(false);
                        setImportMode("local");
                      }}
                    >
                      <mao-icon name="folder-input" size={14} />
                      <span className="option-text">
                        <span className="option-name">{t("pluginImportLocal")}</span>
                        <span className="option-note">{t("pluginImportLocalNote")}</span>
                      </span>
                    </button>
                  </div>
                </Popover>
              </div>
            </header>
            {refreshError === null ? null : (
              <mao-notice className="plugins-notice" tone="danger" aria-live="assertive">
                {refreshError}
              </mao-notice>
            )}
            <div className="plugins-toolbar">
              <div className="plugins-tabs" role="group" aria-label={t("plugins")}>
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={tab === item.id}
                    className="plugins-tab"
                    onClick={() => changeTab(item.id)}
                  >
                    {item.label}
                    {item.count === undefined ? null : (
                      <span className="plugins-tab-count">{item.count}</span>
                    )}
                  </button>
                ))}
              </div>
              {showSearch ? (
                <label className="plugins-search">
                  <mao-icon name="search" size={14} />
                  <input
                    ref={searchRef}
                    value={query}
                    placeholder={placeholder}
                    aria-label={placeholder}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  {query === "" ? null : (
                    <button
                      type="button"
                      className="plugins-search-clear"
                      aria-label={t("clear")}
                      title={t("clear")}
                      onClick={() => {
                        setQuery("");
                        searchRef.current?.focus();
                      }}
                    >
                      <mao-icon name="x" size={12} />
                    </button>
                  )}
                </label>
              ) : null}
            </div>
            {renderList()}
          </>
        ) : (
          renderDetail()
        )}
      </div>
      {importMode === null ? null : (
        <PluginImportDialog
          key={importMode}
          mode={importMode}
          onClose={() => setImportMode(null)}
          onImported={async () => {
            await refresh();
          }}
        />
      )}
    </main>
  );
}
