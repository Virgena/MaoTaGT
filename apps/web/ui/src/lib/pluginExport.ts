import { call } from "./rpc.ts";

/// Asks the host for the plugin's bundle archive and hands it to the browser.
export async function exportPluginArchive(id: string): Promise<void> {
  const reply = await call<{ filename?: unknown; data?: unknown }>("plugins.export", { id });
  if (typeof reply.filename !== "string" || typeof reply.data !== "string") {
    throw new Error("the export response was incomplete");
  }
  const binary = atob(reply.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = reply.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}
