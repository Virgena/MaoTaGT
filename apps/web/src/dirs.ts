import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface PickReply {
  path: string | null;
  native: boolean;
}

let cachedDocuments: string | null = null;

function platformDocumentsDir(): string {
  const home = homedir();
  if (process.platform === "win32") {
    try {
      const out = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments')",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 4000 },
      ).trim();
      if (out !== "") return resolve(out);
    } catch {
    }
    return join(home, "Documents");
  }
  if (process.platform === "darwin") return join(home, "Documents");
  const config = process.env.XDG_CONFIG_HOME?.trim() || join(home, ".config");
  try {
    const text = readFileSync(join(config, "user-dirs.dirs"), "utf8");
    const match = /^XDG_DOCUMENTS_DIR="(.+)"$/m.exec(text);
    if (match !== null) {
      const dir = match[1]!.replace(/^\$HOME/, home);
      if (dir !== "") return resolve(dir);
    }
  } catch {
  }
  return join(home, "Documents");
}

export function documentsDir(): string {
  if (cachedDocuments === null) {
    const override = process.env.MAOTA_DOCUMENTS_DIR?.trim();
    cachedDocuments = override !== undefined && override !== "" ? resolve(override) : platformDocumentsDir();
  }
  return cachedDocuments;
}

export function defaultProjectDir(): string {
  const dir = join(documentsDir(), "maota-work");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

class CommandError extends Error {
  readonly exitCode: number | null;
  readonly detail: string;

  constructor(exitCode: number | null, detail: string) {
    super(`command exited with code ${exitCode}: ${detail}`);
    this.exitCode = exitCode;
    this.detail = detail;
  }
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    let detail = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      detail += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise(output);
      else reject(new CommandError(code, detail));
    });
  });
}

const WINDOWS_PICKER = `
$code = @'
using System;
using System.Runtime.InteropServices;

public static class MaotaFolderPicker
{
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    private interface IShellItem
    {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, out IntPtr ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("d57c7288-d4ad-4768-be02-9d969532d960")]
    private interface IFileOpenDialog
    {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
        void AddPlace(IShellItem psi, int fdap);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
        void Close(int hr);
        void SetClientGuid(ref Guid guid);
        void ClearClientData();
        void SetFilter(IntPtr pFilter);
        void GetResults(out IntPtr ppenum);
        void GetSelectedItems(out IntPtr ppsai);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

    public static string Pick(string title, string initial)
    {
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        try
        {
            uint options;
            dialog.GetOptions(out options);
            dialog.SetOptions(options | 0x20u | 0x40u | 0x800u);
            if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
            if (!string.IsNullOrEmpty(initial))
            {
                Guid iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                IShellItem item;
                if (SHCreateItemFromParsingName(initial, IntPtr.Zero, ref iid, out item) == 0 && item != null)
                {
                    dialog.SetFolder(item);
                }
            }
            int hr = dialog.Show(IntPtr.Zero);
            if (hr != 0) return null;
            IShellItem result;
            dialog.GetResult(out result);
            IntPtr psz;
            result.GetDisplayName(0x80058000u, out psz);
            string path = Marshal.PtrToStringUni(psz);
            Marshal.FreeCoTaskMem(psz);
            return path;
        }
        finally
        {
            Marshal.ReleaseComObject(dialog);
        }
    }
}
'@
Add-Type -TypeDefinition $code -Language CSharp
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$result = [MaotaFolderPicker]::Pick('Select a project folder', $env:MAOTA_PICK_START)
if ($null -ne $result) { [Console]::Out.Write($result) }
`;

async function windowsDialog(start: string): Promise<string> {
  const encoded = Buffer.from(WINDOWS_PICKER, "utf16le").toString("base64");
  return await run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
    { ...process.env, MAOTA_PICK_START: start },
  );
}

async function macDialog(start: string): Promise<string> {
  const escaped = start.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `POSIX path of (choose folder with prompt "Select a project folder" default location POSIX file "${escaped}")`;
  try {
    return await run("osascript", ["-e", script]);
  } catch (error) {
    if (error instanceof CommandError && /-128/.test(error.detail)) return "";
    throw error;
  }
}

async function linuxDialog(start: string): Promise<string> {
  const filename = start.endsWith("/") ? start : `${start}/`;
  if (process.env.WAYLAND_DISPLAY === undefined && process.env.DISPLAY === undefined) {
    throw new Error("no display is available for a native folder dialog");
  }
  try {
    return await run("zenity", ["--file-selection", "--directory", "--title=Select a project folder", `--filename=${filename}`]);
  } catch (error) {
    if (error instanceof CommandError && error.exitCode === 1) return "";
    try {
      return await run("kdialog", ["--getexistingdirectory", start, "--title", "Select a project folder"]);
    } catch (fallback) {
      if (fallback instanceof CommandError && fallback.exitCode === 1) return "";
      throw fallback;
    }
  }
}

async function nativeDialog(start: string): Promise<string | null> {
  const output = process.platform === "win32"
    ? await windowsDialog(start)
    : process.platform === "darwin"
      ? await macDialog(start)
      : await linuxDialog(start);
  const selected = output.trim();
  return selected === "" ? null : resolve(selected);
}

export async function pickDirectory(defaultPath: unknown): Promise<PickReply> {
  let start: string;
  try {
    start = defaultProjectDir();
  } catch {
    start = documentsDir();
  }
  if (typeof defaultPath === "string" && defaultPath.trim() !== "" && isDirectory(defaultPath)) start = resolve(defaultPath);
  try {
    return { path: await nativeDialog(start), native: true };
  } catch {
    return { path: null, native: false };
  }
}
