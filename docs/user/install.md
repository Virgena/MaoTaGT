# Installing on Windows

English | [中文](install.zh.md)

MaoTaGT ships as two files: the Kachina installer for a normal desktop install, and a portable 7z archive that needs nothing installed. This document covers what each one places on the machine, where the data lives, how the installer handles Microsoft Edge WebView2, and what an update does to an installed copy.

## Table of Contents

- [Two ways to get it](#two-ways-to-get-it)
- [Installing with the installer](#installing-with-the-installer)
- [Running the portable 7z](#running-the-portable-7z)
- [Where files and data live](#where-files-and-data-live)
- [Updating](#updating)
- [Uninstalling](#uninstalling)
- [If the installer does not show a window](#if-the-installer-does-not-show-a-window)
- [Related documentation](#related-documentation)

-----

<a id="two-ways-to-get-it"></a>
## Two ways to get it

| File | Use it when | What it does |
|---|---|---|
| `MaoTaGT.Install.<version>.exe` | You want a desktop install with shortcuts and an updater | Runs the Kachina runtime checks, unpacks the payload to `%ProgramFiles%\MaoTaGT`, places `MaoTaGT.update.exe` and `MaoTaGT.uninst.exe` beside it, and writes the shortcuts and the uninstall registry entry |
| `MaoTaGT-<version>-win32-x64.7z` | You cannot install software, or you want to carry the program on removable media | Nothing. Extract it anywhere and run `maota.exe` |

The installer is built with [Kachina](https://github.com/YuehaiTeam/kachina-installer) and carries the whole program inside the executable.

<a id="installing-with-the-installer"></a>
## Installing with the installer

Run `MaoTaGT.Install.<version>.exe` and accept the elevation prompt. The installer asks for administrator rights, because it writes under `%ProgramFiles%` and into `HKEY_LOCAL_MACHINE`.

The installer window is drawn with Microsoft Edge WebView2:

- When WebView2 is installed and starts normally, Kachina opens its WebView2 window.
- When WebView2 is missing, Kachina first shows its built-in Windows dialog. Choosing install downloads Microsoft's WebView2 bootstrapper (this needs a network connection), installs the runtime, and then opens the WebView2 window. If the download or installation fails, Kachina reports an error and the install stops.
- When WebView2 is installed but cannot initialize, Kachina reports an error instead of showing its window.

The installer also checks for the Microsoft Visual C++ 2015 and later x64 runtime declared in its configuration, installing it when it is missing. It creates a Start menu folder with a shortcut to the program and one to the uninstaller, plus a desktop shortcut. The program files are inside the executable, so the install itself needs no download; only the runtime checks and the WebView2 bootstrap can reach the network, and only when those runtimes are missing.

<a id="running-the-portable-7z"></a>
## Running the portable 7z

Extract the whole archive with 7-Zip or another 7z-capable archiver, then run `maota.exe` from inside it. Do not run the program from within the archiver's viewer: Windows unpacks a single file to a temporary folder and the rest of the tree is missing.

The portable copy registers nothing and creates no shortcuts. It shares configuration and sessions with an installed copy, because those live outside the program folder.

<a id="where-files-and-data-live"></a>
## Where files and data live

| Content | Location |
|---|---|
| Program files | `%ProgramFiles%\MaoTaGT` |
| Configuration and sessions | `%USERPROFILE%\.maota` (overridable with `MAOTA_HOME`) |
| Logs and caches | `%LOCALAPPDATA%\MaoTa` |
| Uninstall registry entry | `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\MaoTaGT` |

The cache folder is keyed on the application name rather than the product name, so it is shared by the installed and the portable copy and survives reinstalling and uninstalling. Configuration and sessions live in `~/.maota`, shared with the CLI.

<a id="updating"></a>
## Updating

`MaoTaGT.update.exe`, placed in the install folder by the installer, is the updater. It compares the installed tree against the latest release and downloads only what differs. Its source is fixed at build time as a GitHub release URL template; Kachina resolves `${version}` from the repository's latest release tag:

```
https://github.com/Virgena/MaoTaGT/releases/download/v${version}/MaoTaGT.Install.${version}.exe#versionRegex=v(.+)
```

The updater ships inside the installer. A portable copy updates by extracting a newer archive over the old folder.

<a id="uninstalling"></a>
## Uninstalling

Use Apps & features, or run `MaoTaGT.uninst.exe` in the install folder.

Uninstalling removes the program files, the shortcuts and the registry entry. It keeps `%USERPROFILE%\.maota` and `%LOCALAPPDATA%\MaoTa`, so configuration, sessions and logs survive a reinstall. Delete those two folders by hand to remove every trace.

<a id="if-the-installer-does-not-show-a-window"></a>
## If the installer does not show a window

The WebView2 window keeps its profile under `%TEMP%\KachinaInstaller`, falling back to `%LOCALAPPDATA%\KachinaInstaller\WebView2` when that folder cannot be used. The WebView2 runtime itself must be installed and able to start. Check, in order:

- Double click in File Explorer, not from a restricted terminal or sandbox;
- Make sure your account can write to `%TEMP%` and `%LOCALAPPDATA%`: WebView2 fails to start when it cannot access its profile folder;
- End any leftover `MaoTaGT.Install*.exe` in Task Manager, then start it again;
- Add the installer to the trust list of the security software: the artifact is not code signed, and self extraction plus writing the program folder is easy to flag;
- On a machine without WebView2, follow the dialog that offers to download and install the WebView2 runtime (network required).

The real error is in Event Viewer under Windows Logs > Application, as an `Application Error` or `.NET Runtime` entry.

<a id="related-documentation"></a>
## Related documentation

- [Background tasks](background-tasks.md): work that keeps running after the tool call returns.
- [Permission](permission.md): what the program may do on the machine once it runs.
