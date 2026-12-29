import { existsSync } from "node:fs";
import { join } from "node:path";

import { ensureProfile } from "@maota/app-boot";

import { runPluginCheck } from "./plugin-check.ts";
import { runPluginDev } from "./plugin-dev.ts";
import {
  anchorPathSpec,
  describeProfile,
  installLocalBundle,
  localPathOf,
  profileContext,
  readBundleDir,
  readProfileManifest,
  reconcile,
  requirePnpm,
  runPnpm,
  unlinkLocalBundle,
  type PluginCommand,
} from "./plugin-profile.ts";
import { runPluginInit } from "./plugin-scaffold.ts";

export type { PluginCommand } from "./plugin-profile.ts";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runPluginCommand(command: PluginCommand): Promise<number> {
  if (command.action === "init") {
    return runPluginInit(command);
  }
  if (command.action === "dev") return runPluginDev(command);
  if (command.action === "check") return runPluginCheck(command);

  let context;
  try {
    context = profileContext(command);
  } catch (error) {
    console.error(`maota plugin ${command.action}: ${messageOf(error)}`);
    return 2;
  }
  console.log(describeProfile(context));

  if (command.action === "why") {
    try {
      requirePnpm();
    } catch (error) {
      console.error(messageOf(error));
      return 1;
    }
    return runPnpm(context.dir, ["why", ...command.args]);
  }
  if (command.action !== "add" && command.action !== "remove" && command.action !== "update") {
    console.error(`maota: unknown plugin action ${JSON.stringify(command.action)}`);
    return 2;
  }
  if (command.args.length !== 1) {
    console.error(`maota plugin ${command.action}: needs exactly one argument`);
    return 2;
  }
  const argument = command.args[0]!;

  if (command.action === "update") {
    try {
      requirePnpm();
    } catch (error) {
      console.error(messageOf(error));
      return 1;
    }
    const previous = readProfileManifest(context.dir);
    const status = runPnpm(context.dir, ["update", ...command.args]);
    if (status !== 0) return status;
    reconcile(context.dir, previous);
    await ensureProfile(context.home, context.profile, context.installAnchor);
    return 0;
  }

  if (command.action === "add") {
    const installed = join(context.dir, "node_modules", ...argument.split("/"));
    const local = localPathOf(argument, command.cwd) ?? (existsSync(installed) ? installed : undefined);
    if (local !== undefined) {
      if (!existsSync(local)) {
        console.error(`maota plugin add: ${local} does not exist`);
        return 1;
      }
      try {
        const bundle = await installLocalBundle(context, local);
        console.log(`installed ${bundle.name} -> ${bundle.dir}`);
        return 0;
      } catch (error) {
        console.error(`maota plugin add: ${messageOf(error)}`);
        return 1;
      }
    }
    try {
      requirePnpm();
    } catch (error) {
      console.error(messageOf(error));
      return 1;
    }
    const previous = readProfileManifest(context.dir);
    const args = command.args.map((arg) => anchorPathSpec(arg, command.cwd));
    const status = runPnpm(context.dir, ["add", ...args]);
    if (status !== 0) return status;
    const updated = reconcile(context.dir, previous);
    const bundles = updated.maota?.profile?.bundles ?? [];
    for (const name of Object.keys(updated.dependencies ?? {})) {
      if (!bundles.includes(name)) {
        console.error(`maota: ${name} is installed but declares no maota.bundle.patch, so it was not activated`);
      }
    }
    await ensureProfile(context.home, context.profile, context.installAnchor);
    return 0;
  }

  const installed = join(context.dir, "node_modules", ...argument.split("/"));
  const local = localPathOf(argument, command.cwd) ?? (existsSync(installed) ? installed : undefined);
  let name = argument;
  if (local !== undefined) {
    if (!existsSync(local)) {
      console.error(`maota plugin remove: ${local} does not exist`);
      return 1;
    }
    try {
      name = readBundleDir(local).name;
    } catch (error) {
      console.error(`maota plugin remove: ${messageOf(error)}`);
      return 1;
    }
  }
  const previous = readProfileManifest(context.dir);
  const spec = previous.dependencies?.[name];
  if (local !== undefined || (typeof spec === "string" && (spec.startsWith("link:") || spec.startsWith("file:")))) {
    const removed = await unlinkLocalBundle(context, name);
    if (!removed) {
      console.error(`maota plugin remove: ${name} is not a local bundle in profile ${context.profile}`);
      return 1;
    }
    console.log(`removed ${name}`);
    return 0;
  }
  try {
    requirePnpm();
  } catch (error) {
    console.error(messageOf(error));
    return 1;
  }
  const status = runPnpm(context.dir, ["remove", name]);
  if (status !== 0) return status;
  reconcile(context.dir, previous);
  await ensureProfile(context.home, context.profile, context.installAnchor);
  return 0;
}
