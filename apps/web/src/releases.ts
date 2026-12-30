import { CallError } from "@maota/plugin-kit";

import type { AppUpdates, ReleaseEntry } from "./protocol.ts";

const RELEASES_REPO = "Virgena/MaoTaGT";
const RELEASES_URL = `https://github.com/${RELEASES_REPO}/releases`;
const RELEASES_API = `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=8`;
const TIMEOUT_MS = 8_000;

interface ParsedVersion {
  core: [number, number, number];
  pre: string[];
}

function parseVersion(raw: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw.trim());
  if (match === null) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] === undefined ? [] : match[4].split("."),
  };
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (a === null || b === null) return 0;
  for (let index = 0; index < 3; index += 1) {
    const delta = a.core[index]! - b.core[index]!;
    if (delta !== 0) return delta;
  }
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const length = Math.max(a.pre.length, b.pre.length);
  for (let index = 0; index < length; index += 1) {
    const x = a.pre[index];
    const y = b.pre[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) {
      if (nx !== ny) return nx - ny;
    } else if (nx !== null) {
      return -1;
    } else if (ny !== null) {
      return 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

export function parseReleases(raw: unknown): ReleaseEntry[] {
  if (!Array.isArray(raw)) return [];
  const releases: ReleaseEntry[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    const release = item as Record<string, unknown>;
    if (release.draft === true) continue;
    const tag = typeof release.tag_name === "string" ? release.tag_name : "";
    const version = tag.replace(/^v/i, "");
    if (version === "") continue;
    releases.push({
      version,
      name: typeof release.name === "string" ? release.name : tag,
      published_at: typeof release.published_at === "string" ? release.published_at : "",
      url: typeof release.html_url === "string" ? release.html_url : "",
      notes: typeof release.body === "string" ? release.body : "",
      prerelease: release.prerelease === true,
    });
  }
  return releases;
}

export async function fetchUpdates(current: string): Promise<AppUpdates> {
  const releases = await requestReleases();
  const latest = releases.find((release) => !release.prerelease) ?? releases[0] ?? null;
  return {
    current,
    latest,
    releases,
    releases_url: RELEASES_URL,
    update_available:
      latest !== null &&
      compareVersions(latest.version, current) > 0 &&
      (!latest.prerelease || current.includes("-")),
  };
}

async function requestReleases(): Promise<ReleaseEntry[]> {
  let response: Response;
  try {
    response = await fetch(RELEASES_API, {
      headers: { accept: "application/vnd.github+json", "user-agent": "maota-web" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CallError(-32603, `could not reach the release service: ${reason}`);
  }
  if (!response.ok) {
    throw new CallError(-32603, `the release service answered ${response.status}`);
  }
  return parseReleases(await response.json());
}
