import { call, type PickView } from "./rpc.ts";

export async function pickNative(defaultPath?: string | null): Promise<PickView> {
  try {
    const reply = await call<PickView>("workspace.pick", defaultPath === undefined || defaultPath === null || defaultPath === ""
      ? {}
      : { default_path: defaultPath });
    return {
      path: typeof reply?.path === "string" && reply.path !== "" ? reply.path : null,
      native: reply?.native !== false,
    };
  } catch {
    return { path: null, native: false };
  }
}

export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== "");
  return parts.at(-1) ?? path;
}
