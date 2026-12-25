import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { useT } from "../lib/i18n.ts";
import { call, type SkillSummary } from "../lib/rpc.ts";
import { Popover } from "./Popover.tsx";

/// Picking a skill attaches it inline at the caret rather than the instructions:
/// the model still loads the skill itself, and the composer keeps the skill
/// apart from the message a person edits. Only a skill open to both sides is
/// offered, because naming one the model may not load would be a dead end.
export function SkillPicker({
  cwd,
  disabled,
  onPick,
}: {
  cwd: string;
  disabled: boolean;
  onPick: (name: string) => void;
}) {
  const t = useT();
  const idBase = useId().replace(/:/g, "");
  const listId = `skill-list-${idBase}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);

  /// The list is read when the menu opens, so a skill added to the tree shows
  /// up on the next look without anything watching the directory.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    call<{ skills?: SkillSummary[] }>("skills.list", { cwd, explicit: true })
      .then((reply) => {
        if (!live) return;
        setSkills(reply.skills ?? []);
        setLoading(false);
        setActive(0);
      })
      .catch(() => {
        if (!live) return;
        setSkills([]);
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [open, cwd]);

  const usable = skills.filter((skill) => skill.invocation.userInvocable && skill.invocation.modelInvocable);
  const needle = query.trim().toLowerCase();
  const hits = usable.filter((skill) => `${skill.name} ${skill.description}`.toLowerCase().includes(needle));
  const activeIndex = hits.length === 0 ? -1 : Math.min(active, hits.length - 1);
  const activeSkill = activeIndex < 0 ? undefined : hits[activeIndex];

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId]);

  const choose = (name: string): void => {
    onPick(name);
    setOpen(false);
    setQuery("");
    setActive(0);
  };

  const move = (delta: number): void => {
    if (hits.length === 0) return;
    setActive((current) => ((Math.min(current, hits.length - 1) + delta + hits.length) % hits.length));
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
      return;
    }
    if (event.key === "Home" && hits.length > 0) {
      event.preventDefault();
      setActive(0);
      return;
    }
    if (event.key === "End" && hits.length > 0) {
      event.preventDefault();
      setActive(hits.length - 1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (activeSkill !== undefined) choose(activeSkill.name);
    }
  };

  return (
    <Popover
      className="skills"
      title={t("add")}
      open={open}
      disabled={disabled}
      onToggle={() => {
        if (!open) setLoading(true);
        setOpen((was) => !was);
        setQuery("");
        setActive(0);
      }}
      onClose={() => setOpen(false)}
      label={<mao-icon name="plus" size={14} />}
    >
      <div className="skill-picker">
        <div className="skill-picker-search">
          <mao-icon name="search" size={14} />
          <input
            ref={inputRef}
            autoFocus
            className="skill-picker-input"
            role="combobox"
            aria-label={t("skillSearch")}
            aria-expanded="true"
            aria-controls={listId}
            aria-haspopup="listbox"
            aria-autocomplete="list"
            aria-activedescendant={activeSkill === undefined ? undefined : `${listId}-${activeIndex}`}
            placeholder={t("skillSearch")}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={handleKeyDown}
          />
          {query === "" ? null : (
            <button
              type="button"
              className="skill-picker-clear"
              title={t("clear")}
              aria-label={t("clear")}
              onClick={() => {
                setQuery("");
                setActive(0);
                inputRef.current?.focus();
              }}
            >
              <mao-icon name="x" size={12} />
            </button>
          )}
        </div>
        <div
          id={listId}
          className="skill-picker-results"
          role={loading || hits.length === 0 ? undefined : "listbox"}
          aria-label={t("skillAdd")}
          aria-busy={loading ? "true" : undefined}
        >
          {loading ? (
            <div className="skill-picker-loading" role="status" aria-label={t("skills")}>
              <mao-skeleton lines={4} animated />
            </div>
          ) : hits.length === 0 ? (
            <mao-empty icon="sparkles" title={t("noSkills")} />
          ) : (
            hits.map((skill, index) => (
              <button
                key={skill.name}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={`skill-option${index === activeIndex ? " is-active" : ""}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(skill.name)}
              >
                <mao-icon name="sparkles" size={15} className="skill-option-icon" />
                <span className="skill-option-name">{skill.name}</span>
                <span className="skill-option-note">{skill.description}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </Popover>
  );
}
