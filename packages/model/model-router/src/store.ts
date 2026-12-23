import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { CallError } from "@maota/plugin-kit";
import { MODEL_FAILURE, readCatalog, type ModelCatalog, type ProviderProfile } from "@maota/model-protocol";

const OWNER_ONLY = 0o600;
const OWNER_DIR = 0o700;
const GROUP_OTHER_BITS = 0o077;

export interface StoreSettings {
  file: string;
  credentials: string;
}

export function storeSettings(config: Record<string, unknown>): StoreSettings {
  const home = process.env.MAOTA_HOME?.trim() || join(homedir(), ".maota");
  return {
    file: typeof config.file === "string" && config.file.trim() !== "" ? resolve(config.file) : join(home, "models.json"),
    credentials: join(home, "credentials"),
  };
}

export function emptyCatalog(): ModelCatalog {
  return { revision: 0, providers: [], models: [], default_route: null };
}

export function readCatalogFile(settings: StoreSettings): ModelCatalog {
  if (!existsSync(settings.file)) return emptyCatalog();
  try {
    return readCatalog(JSON.parse(readFileSync(settings.file, "utf8")));
  } catch (error) {
    throw new CallError(
      -32603,
      `models.json could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export function writeCatalogFile(settings: StoreSettings, catalog: ModelCatalog): void {
  mkdirSync(dirname(settings.file), { recursive: true });
  const temp = `${settings.file}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(temp, `${JSON.stringify(catalog, null, 2)}\n`, { encoding: "utf8", mode: OWNER_ONLY });
    renameSync(temp, settings.file);
    chmodSync(settings.file, OWNER_ONLY);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function keyPath(settings: StoreSettings, provider: string): string {
  return join(settings.credentials, `${provider}.key`);
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function assertOwnerOnly(path: string): void {
  if (process.platform === "win32") return;
  let mode: number;
  try {
    mode = statSync(path).mode;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  if ((mode & GROUP_OTHER_BITS) !== 0) {
    throw new CallError(
      -32603,
      `credential file ${path} is readable by other users (mode ${(mode & 0o777).toString(8)}); run chmod 600 on it`,
    );
  }
}

export function maskCredential(value: string): string {
  const chars = Array.from(value);
  if (chars.length === 0) return "";
  const hidden = chars.length - 8;
  if (hidden < 8) return "•".repeat(chars.length);
  return `${chars.slice(0, 4).join("")}${"•".repeat(hidden)}${chars.slice(-4).join("")}`;
}

export function readProviderKey(settings: StoreSettings, provider: ProviderProfile): string {
  if (provider.auth.kind === "env") return (process.env[provider.auth.name] ?? "").trim();
  const path = keyPath(settings, provider.id);
  assertOwnerOnly(path);
  try {
    return readFileSync(path, "utf8").trim();
  } catch (error) {
    if (errorCode(error) === "ENOENT") return "";
    throw error;
  }
}

export function writeProviderKey(settings: StoreSettings, provider: string, value: string): void {
  const path = keyPath(settings, provider);
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: OWNER_DIR });
  if (process.platform !== "win32") chmodSync(dir, OWNER_DIR);
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(temp, value === "" ? "" : `${value}\n`, { encoding: "utf8", mode: OWNER_ONLY });
    if (process.platform !== "win32") chmodSync(temp, OWNER_ONLY);
    renameSync(temp, path);
    if (process.platform !== "win32") chmodSync(path, OWNER_ONLY);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function removeProviderKey(settings: StoreSettings, provider: string): void {
  rmSync(keyPath(settings, provider), { force: true });
}

export function requireRevision(catalog: ModelCatalog, expected: unknown): void {
  if (expected === undefined || expected === null) return;
  if (!Number.isInteger(expected) || expected !== catalog.revision) {
    throw new CallError(MODEL_FAILURE.conflict, "models.json changed in another editor; reload before saving", {
      expected: catalog.revision,
      got: expected,
    });
  }
}

export function findProvider(catalog: ModelCatalog, id: string): ProviderProfile {
  const provider = catalog.providers.find((item) => item.id === id);
  if (provider === undefined) throw new CallError(-32602, `unknown provider: ${id}`);
  return provider;
}

export function findModel(catalog: ModelCatalog, provider: string, model: string) {
  const found = catalog.models.find((item) => item.provider === provider && item.model === model);
  if (found === undefined) throw new CallError(-32602, `unknown model: ${provider}/${model}`);
  return found;
}

export function assertRoute(catalog: ModelCatalog, provider: string, model: string): void {
  findProvider(catalog, provider);
  findModel(catalog, provider, model);
}
