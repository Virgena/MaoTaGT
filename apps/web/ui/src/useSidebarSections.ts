import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "maota.sidebar.sections";

interface SidebarSections {
  projectsOpen: boolean;
  recentOpen: boolean;
  pinnedOpen: boolean;
  collapsedProjects: string[];
}

const DEFAULT_SECTIONS: SidebarSections = {
  projectsOpen: true,
  recentOpen: true,
  pinnedOpen: true,
  collapsedProjects: [],
};

function storedSections(): SidebarSections {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as {
      pinnedOpen?: unknown;
      recentOpen?: unknown;
      projectsOpen?: unknown;
      collapsedProjects?: unknown;
      pinned?: unknown;
      recent?: unknown;
      projects?: unknown;
    } | null;
    if (raw === null) return DEFAULT_SECTIONS;
    const collapsed = Array.isArray(raw.collapsedProjects)
      ? raw.collapsedProjects
      : Array.isArray(raw.projects)
        ? raw.projects
        : [];
    return {
      projectsOpen: raw.projectsOpen !== false,
      recentOpen: raw.recentOpen !== undefined ? raw.recentOpen === true : raw.recent !== false,
      pinnedOpen: raw.pinnedOpen !== undefined ? raw.pinnedOpen === true : raw.pinned !== false,
      collapsedProjects: collapsed.filter((item): item is string => typeof item === "string"),
    };
  } catch {
    return DEFAULT_SECTIONS;
  }
}

export function useSidebarSections() {
  const [sections, setSections] = useState(storedSections);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sections));
    } catch {
    }
  }, [sections]);

  const toggleSection = useCallback((key: "projects" | "recent" | "pinned"): void => {
    setSections((current) => {
      if (key === "projects") return { ...current, projectsOpen: !current.projectsOpen };
      if (key === "recent") return { ...current, recentOpen: !current.recentOpen };
      return { ...current, pinnedOpen: !current.pinnedOpen };
    });
  }, []);

  const toggleProject = useCallback((cwd: string): void => {
    setSections((current) => ({
      ...current,
      collapsedProjects: current.collapsedProjects.includes(cwd)
        ? current.collapsedProjects.filter((item) => item !== cwd)
        : [...current.collapsedProjects, cwd],
    }));
  }, []);

  return { sections, toggleSection, toggleProject };
}
