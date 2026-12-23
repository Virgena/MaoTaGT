# 在 Windows 上安装

[English](install.md) | 中文

MaoTaGT 以两个文件发布：用于常规桌面安装的 Kachina 安装器，以及无需安装的便携 7z 压缩包。本文说明两者会在机器上留下什么、数据存在哪里、安装器如何处理 Microsoft Edge WebView2，以及更新会对已安装副本做什么。

## 目录

- [两种获取方式](#两种获取方式)
- [用安装器安装](#用安装器安装)
- [运行便携 7z](#运行便携-7z)
- [文件与数据位置](#文件与数据位置)
- [更新](#更新)
- [卸载](#卸载)
- [安装器没有显示窗口](#安装器没有显示窗口)
- [相关文档](#相关文档)

-----

<a id="两种获取方式"></a>
## 两种获取方式

| 文件 | 适用场景 | 行为 |
|---|---|---|
| `MaoTaGT.Install.<version>.exe` | 想要带快捷方式和更新器的常规桌面安装 | 执行 Kachina 的运行库检查，把载荷解包到 `%ProgramFiles%\MaoTaGT`，在旁边放入 `MaoTaGT.update.exe` 和 `MaoTaGT.uninst.exe`，并写入快捷方式和卸载注册表项 |
| `MaoTaGT-<version>-win32-x64.7z` | 无法安装软件，或想把程序放在可移动介质上 | 什么都不做。解压到任意位置后运行 `maota.exe` |

安装器使用 [Kachina](https://github.com/YuehaiTeam/kachina-installer) 打包，程序文件全部内嵌在可执行文件里。

<a id="用安装器安装"></a>
## 用安装器安装

运行 `MaoTaGT.Install.<version>.exe` 并接受提权提示。安装器需要管理员权限，因为它要写入 `%ProgramFiles%` 和 `HKEY_LOCAL_MACHINE`。

安装器窗口由 Microsoft Edge WebView2 绘制：

- WebView2 已安装且能正常启动时，Kachina 打开它的 WebView2 窗口。
- 缺少 WebView2 时，Kachina 先显示自带的 Windows 对话框。选择安装会下载微软的 WebView2 引导程序（需要联网）、安装运行库，然后打开 WebView2 窗口。如果下载或安装失败，Kachina 会报错并终止安装。
- WebView2 已安装但无法初始化时，Kachina 会报错，而不是显示窗口。

安装器还会检查配置中声明的 Microsoft Visual C++ 2015 及以后版本 x64 运行库，缺失时安装它。它会创建开始菜单文件夹（程序快捷方式和卸载快捷方式各一个）以及桌面快捷方式。程序文件就在可执行文件内部，安装本身不需要下载；只有运行库检查和 WebView2 引导可能联网，且仅在缺少这些运行库时。

<a id="运行便携-7z"></a>
## 运行便携 7z

用 7-Zip 或其他支持 7z 的解压工具解压整个压缩包，再从里面运行 `maota.exe`。不要在压缩软件的预览窗口里直接运行程序：Windows 只会把单个文件解到临时目录，其余目录树是缺失的。

便携副本不写注册表，也不创建快捷方式。它与已安装副本共用配置和会话，因为这些数据存在程序目录之外。

<a id="文件与数据位置"></a>
## 文件与数据位置

| 内容 | 位置 |
|---|---|
| 程序文件 | `%ProgramFiles%\MaoTaGT` |
| 配置与会话 | `%USERPROFILE%\.maota`（可用 `MAOTA_HOME` 覆盖） |
| 日志与缓存 | `%LOCALAPPDATA%\MaoTa` |
| 卸载注册表项 | `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\MaoTaGT` |

缓存目录以应用名而不是产品名命名，所以已安装副本和便携副本共用它，重装和卸载都会保留它。配置与会话和 CLI 共用 `~/.maota`。

<a id="更新"></a>
## 更新

`MaoTaGT.update.exe` 是更新器，由安装器放在安装目录中。它把已安装的目录树与最新版本比对，只下载有差异的部分。它的来源在构建时固定为 GitHub 发布地址模板，Kachina 从仓库最新发布标签解析 `${version}`：

```
https://github.com/Virgena/MaoTaGT/releases/download/v${version}/MaoTaGT.Install.${version}.exe#versionRegex=v(.+)
```

更新器内嵌在安装包中一同交付。便携副本通过用更新的压缩包覆盖旧目录来更新。

<a id="卸载"></a>
## 卸载

在「应用」里卸载，或直接运行安装目录里的 `MaoTaGT.uninst.exe`。

卸载会移除程序文件、快捷方式和注册表项。它会保留 `%USERPROFILE%\.maota` 和 `%LOCALAPPDATA%\MaoTa`，所以配置、会话和日志在重装后仍然存在。要彻底清除，需要手动删除这两个目录。

<a id="安装器没有显示窗口"></a>
## 安装器没有显示窗口

WebView2 窗口把配置文件存放在 `%TEMP%\KachinaInstaller`，该目录不可用时改用 `%LOCALAPPDATA%\KachinaInstaller\WebView2`。系统里必须装有能正常启动的 WebView2 运行时。按顺序检查：

- 在资源管理器里双击，而不是在受限的终端或沙箱里运行；
- 确认你的账户能写入 `%TEMP%` 和 `%LOCALAPPDATA%`：WebView2 无法访问配置文件目录时会启动失败；
- 在任务管理器中结束残留的 `MaoTaGT.Install*.exe`，然后重新启动；
- 把安装包加入安全软件的信任区：产物没有代码签名，自解压加写入程序目录很容易被判为可疑；
- 机器没有 WebView2 时，按对话框提示下载并安装 WebView2 运行时（需要联网）。

真实报错在「事件查看器 → Windows 日志 → 应用程序」里，找 `Application Error` 或 `.NET Runtime` 条目。

<a id="相关文档"></a>
## 相关文档

- [后台任务](background-tasks.zh.md)：在工具调用返回之后仍在继续运行的工作。
- [权限](permission.zh.md)：程序运行起来之后可以在机器上做什么。
