#!/usr/bin/env node
/// Packages the staged desktop tree into the single Windows installer with
/// Kachina. Input: dist/desktop/work from desktop.ts. Output:
/// dist/desktop/installer/MaoTaGT.Install.<version>.exe.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { failure, line, status } from "../status.ts";
import { sign } from "./sign.ts";

const root = join(import.meta.dirname, "..", "..");
const out = join(root, "dist", "desktop");
const work = join(out, "work");
const dist = join(out, "installer");
const tools = join(out, "tools");
const build = join(root, "apps", "desktop", "build");
const version =
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ??
  "0.0.0";

/// The builder is downloaded once and pinned: an upstream release must not be
/// able to change what ships inside the installer.
const KACHINA = "2.0.1";
const KACHINA_SHA256 =
  "cfdcabd67fdabb6dd0d5189beb0f7bd6fd6ffbd3535f6fd474dbe8aad7891ae1";
/// An unreleased Kachina build can be supplied for local packaging; the
/// release channel stays the pinned download unless this names a file.
const KACHINA_LOCAL = process.env.MAOTA_KACHINA_BUILDER ?? "";
const KACHINA_LOCAL_SHA256 = process.env.MAOTA_KACHINA_BUILDER_SHA256 ?? "";
const REQUIRED = [
  "maota.exe",
  "node.exe",
  "apps/cli/lib/index.js",
  "apps/web/dist/index.html",
];
/// Products from earlier packaging runs that are no longer published.
const STALE = [
  "MaoTaGT_Setup.exe",
  "MaoTaGT.Install.exe",
  "MaoTaGT.update.exe",
];
/// Run artefacts appear in the staging tree as soon as anyone launches the app
/// from it; they are user data, not payload.
const VOLATILE = [".cache", ".maota", ".webview", "tmp"];

function attempt(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  };
}

function run(command, args, cwd) {
  const { status, output } = attempt(command, args, cwd);
  if (status !== 0)
    throw new Error(
      `installer: ${basename(command)} exited ${status}\n${output.slice(-6000)}`,
    );
  return output;
}

function digest(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function dropTree(path) {
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });
}

function fetchTool(url, target, sha256) {
  if (existsSync(target) && digest(target) === sha256) return target;
  line("Downloading", basename(target));
  run("curl.exe", [
    "-fL",
    "--retry",
    "3",
    "--retry-delay",
    "2",
    "-o",
    target,
    url,
  ]);
  const actual = digest(target);
  if (actual !== sha256) {
    dropTree(target);
    throw new Error(
      `installer: ${basename(target)} hashes to ${actual}, expected ${sha256}`,
    );
  }
  return target;
}

function kachinaBuilder() {
  if (KACHINA_LOCAL) {
    if (!existsSync(KACHINA_LOCAL))
      throw new Error(
        `installer: MAOTA_KACHINA_BUILDER names no file: ${KACHINA_LOCAL}`,
      );
    if (
      KACHINA_LOCAL_SHA256 &&
      digest(KACHINA_LOCAL) !== KACHINA_LOCAL_SHA256
    ) {
      throw new Error(
        `installer: MAOTA_KACHINA_BUILDER_SHA256 does not match ${KACHINA_LOCAL}`,
      );
    }
    return KACHINA_LOCAL;
  }
  return fetchTool(
    `https://github.com/YuehaiTeam/kachina-installer/releases/download/${KACHINA}/kachina-builder.exe`,
    join(tools, `kachina-builder-${KACHINA}.exe`),
    KACHINA_SHA256,
  );
}

/// Kachina 2.0.1 runs one compression task per staged path, so files with
/// identical contents race on the same hashed output and can panic at
/// gen.rs:242. Keep one copy of each content for the gen pass, then restore
/// the tree and add the duplicate paths back to the metadata.
function stashDuplicates(cache) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(relative(work, path));
    }
  };
  walk(work);
  const seen = new Map();
  const duplicates = [];
  for (const file of files) {
    const hash = createHash("sha256")
      .update(readFileSync(join(work, file)))
      .digest("hex");
    const twin = seen.get(hash);
    if (twin === undefined) seen.set(hash, file);
    else duplicates.push({ file, twin });
  }
  if (duplicates.length === 0) return { duplicates, restore() {} };
  const stash = join(cache, "dedup");
  mkdirSync(stash, { recursive: true });
  const moved = [];
  for (const [index, duplicate] of duplicates.entries()) {
    const stored = join(stash, String(index));
    renameSync(join(work, duplicate.file), stored);
    moved.push({ ...duplicate, stored });
  }
  return {
    duplicates,
    restore() {
      for (const item of moved) {
        renameSync(item.stored, join(work, item.file));
      }
      dropTree(stash);
    },
  };
}

function addDuplicateMetadata(metadataPath, duplicates) {
  if (duplicates.length === 0) return;
  const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
  const byName = new Map(
    metadata.hashed.map((entry) => [
      entry.file_name.replaceAll("\\", "/"),
      entry,
    ]),
  );
  const normalize = (file) => file.replaceAll("\\", "/");
  for (const duplicate of duplicates) {
    const twin = byName.get(normalize(duplicate.twin));
    if (twin === undefined) {
      throw new Error(`installer: no metadata for ${duplicate.twin}`);
    }
    metadata.hashed.push({
      file_name: normalize(duplicate.file),
      size: twin.size,
      xxh: twin.xxh,
    });
  }
  writeFileSync(metadataPath, JSON.stringify(metadata));
}

function buildKachina(builder) {
  const config = join(build, "kachina.config.json");
  const settings = JSON.parse(readFileSync(config, "utf8"));
  const icon = join(build, "icon.ico");
  const cover = join(build, "left.webp");
  if (!existsSync(cover)) throw new Error(`installer: missing ${cover}`);
  const cache = join(dist, ".kachina");
  dropTree(cache);
  mkdirSync(cache, { recursive: true });

  const update = join(cache, settings.updaterName);
  line("Building", "updater");
  run(builder, [
    "pack",
    "-c",
    config,
    "-o",
    update,
    "--icon",
    icon,
    "-t",
    cover,
  ]);

  line("Hashing", "staged tree");
  const metadata = join(cache, "metadata.json");
  const hashed = join(cache, "hashed");
  const staged = stashDuplicates(cache);
  try {
    for (let round = 1; ; round += 1) {
      dropTree(hashed);
      mkdirSync(hashed, { recursive: true });
      const gen = [
        "gen",
        "-j",
        round === 1 ? "8" : "1",
        "-i",
        work,
        "-m",
        metadata,
        "-o",
        hashed,
        "-r",
        settings.appName,
        "-t",
        version,
        "-u",
        update,
      ];
      const result = attempt(builder, gen);
      if (result.status === 0) break;
      const race = /panicked at builder\\src\\gen\.rs/.test(result.output);
      if (!race || round >= 2) {
        throw new Error(
          `installer: ${basename(builder)} exited ${result.status}\n${result.output.slice(-6000)}`,
        );
      }
      line("Retrying", "staged tree hash serially");
    }
  } finally {
    staged.restore();
  }
  addDuplicateMetadata(metadata, staged.duplicates);

  line("Building", "offline installer");
  const install = join(dist, `MaoTaGT.Install.${version}.exe`);
  dropTree(install);
  run(builder, [
    "pack",
    "-c",
    config,
    "-m",
    metadata,
    "-d",
    hashed,
    "-o",
    install,
    "--icon",
    icon,
    "-t",
    cover,
  ]);
  return { builder, cache, install, update, metadata };
}

/// Kachina is content addressed: the metadata maps every staged path to a hash and
/// the package carries one copy of each distinct hash, so the paths never appear in
/// the archive itself. Checking the hashes proves the payload bytes are embedded.
/// The updater is embedded as the package's installer image, described by the
/// metadata `installer` field.
function assertKachina(listing, metadataPath, updatePath, label) {
  const { hashed, installer } = JSON.parse(readFileSync(metadataPath, "utf8"));
  const missing = REQUIRED.filter((path) => {
    const entry = hashed.find(
      (candidate) => candidate.file_name.replaceAll("\\", "/") === path,
    );
    return entry === undefined || !listing.includes(entry.xxh);
  });
  if (missing.length > 0)
    throw new Error(`installer: ${label} is missing ${missing.join(", ")}`);
  if (
    installer === undefined ||
    installer === null ||
    installer.size !== statSync(updatePath).size
  ) {
    throw new Error(`installer: ${label} is missing its embedded updater`);
  }
}

function main() {
  if (!existsSync(join(work, "maota.exe")))
    throw new Error("installer: run `pnpm desktop:pack` first");
  const started = Date.now();
  line("Packaging", `installer ${version}`);
  mkdirSync(tools, { recursive: true });
  mkdirSync(dist, { recursive: true });
  for (const name of VOLATILE) dropTree(join(work, name));
  for (const name of STALE) dropTree(join(dist, name));

  /// kachina-builder stages a scratch exe through std::env::temp_dir() and
  /// panics when %TEMP% is not writable, so it is pinned here.
  const tmp = join(out, "tmp");
  mkdirSync(tmp, { recursive: true });
  process.env.TEMP = tmp;
  process.env.TMP = tmp;

  const kachina = buildKachina(kachinaBuilder());

  line("Verifying", "installer");
  assertKachina(
    run(kachina.builder, ["extract", "-i", kachina.install, "--list"]),
    kachina.metadata,
    kachina.update,
    basename(kachina.install),
  );
  const megabytes = statSync(kachina.install).size / 1024 / 1024;
  if (megabytes < 1)
    throw new Error(
      `installer: ${basename(kachina.install)} is only ${megabytes.toFixed(2)} MB`,
    );

  sign(kachina.install);

  dropTree(kachina.cache);
  dropTree(tmp);
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  console.log(
    `${status("Finished")} ${relative(root, kachina.install)} (${megabytes.toFixed(1)} MB) in ${seconds}s`,
  );
}

try {
  main();
} catch (error) {
  console.error(failure(error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
