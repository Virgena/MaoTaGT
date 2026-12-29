# 插件

[English](plugins.md) | 中文

本文讲一个等待改动生效的人会看到的插件部分：哪些行属于随包发出的组合包，另一个组合包覆盖它时会怎样；应用运行期间插件怎样加载、修改、重载和卸载；插件可以往哪些界面插槽里贡献内容；以及桌面窗口怎样到达界面。

## 目录

- [官方行与覆盖](#official-rows-and-overrides)
- [热加载、热修改、热重载与热卸载](#hot-load-modify-reload-and-unload)
- [界面插槽](#interface-slots)
- [贡献一个界面条目](#contributing-an-interface-entry)
- [编写并安装用户插件](#authoring-a-user-plugin)
- [桌面窗口](#the-desktop-window)
- [相关文档](#related-documentation)

-----

<a id="official-rows-and-overrides"></a>
## 官方行与覆盖

一个 profile 启动一组组合包。每个组合包声明一份 patch：它插入的行，以及按 id 更新的行。后面的组合包压过前面的，机器层（`blmoadll.local.toml`）压过组合包。

`@maota/base` 与 `@maota/web-bundle` 是随包发出的组合包，它们定义的行就是官方行。当另一个组合包或机器层改了一行的名字、禁用状态或配置时，这一行会被标为被覆盖。覆盖行无法加载或启动时，只要官方行与它不同且未禁用，运行时就会启动官方行来代替它，并发布 `kernel.plugin.fallback`，带上插件 id、触发原因、错误和两个包名。重启和配置变更引起的重载遵循同一规则。从配置里删掉覆盖，覆盖行就会回来；一个有问题的覆盖绝不会让能力失去提供者。

`resolveBundleRows` 在 `rows` 里报告生效的行，在 `overriddenBy` 里记录每行最后覆盖它的组合包，在 `official` 里给出仅由随包组合包定义的行。

<a id="hot-load-modify-reload-and-unload"></a>
## 热加载、热修改、热重载与热卸载

应用运行期间，插件集合由运行时管理。配置变更会在原地对账：

- **加载**：新行被加载、初始化并启动，它的能力进入路由表。
- **修改**：变动的行按新配置卸载再加载。失败时回滚到上一行（`kernel.plugin.rolled_back`），上一行本身失败时回退到官方行。
- **重载**：`restart` 用同一行重载单个插件；开发用的 `hmr` 插件发出的 `dev.source.changed` 会重启模块图或入口目录包含改动文件的插件。
- **卸载**：被移除或禁用的行失去能力、流、订阅和注册，并在排空后停止。

对账结果给出 `added`、`changed`、`removed`、`rolledBack`、`fellBack` 与 `failed`。因为缺少能力而被扣住的运行会用 `kernel.plugin.blocked` 报告，提供者一出现就会启动。

<a id="interface-slots"></a>
## 界面插槽

网页界面有三个插槽。输入框的每一块可见部分都是其中一个插槽的占用者，所以官方组件只是默认占用者：

| 插槽 | 类型 | 官方占用者 | 用途 |
|---|---|---|---|
| `composer.card` | single | `official` | 整张输入框卡片。priority 数字更小的插件条目会替换它，抛错时重新显示官方卡片。 |
| `composer.tools` | list | `skill-picker`（`+` 按钮） | 输入框工具栏左侧的控件。按 `order` 排列，插件的 `order` 更大时排在 `+` 右边。 |
| `composer.actions` | list | `git`、`context`、`send` | 输入框工具栏右侧的控件。复用同一个 id 会替换那个官方动作，替换失败时官方动作重新生效。 |

每个占用者都渲染在带 `data-slot` 与 `data-plugin` 标记的节点里。渲染时抛错或挂载函数抛错的占用者会被隔离：改渲染那个格子的下一个候选。single 插槽按 priority 依次尝试候选直到有一个渲染成功；list 格子里被遮住的条目（包括官方条目）就是后备。失败会被记录，并可通过 `window.MaoTaUI.failures()` 查看。

<a id="contributing-an-interface-entry"></a>
## 贡献一个界面条目

插件向 `web` 服务声明一个注册到它上面的 `ui.<name>` 能力，就可以贡献界面内容。注册规则与工具相同：插件声明 `registrations: [{ service: "web", capability: "ui.<name>" }]` 与 `injects: [{ capability: "web" }]`。

这个能力实现两个方法：

| 方法 | 输入 | 返回 |
|---|---|---|
| `describe` | 无 | `{ slot, id, order?, priority?, title?, script? }`。`script` 是一个 ES 模块，默认导出为 `mount(el, api)`。 |
| `call` | 页面经由 `ui.call` 的 `params` 传进来的内容 | 任意 JSON 值。页面在挂载的控件里通过 `api.call(params)` 访问它。 |

`ui.list` 返回每个已注册条目、它的提供者，以及 `describe` 失败的条目的 `problems`。`ui.call` 接收 `{ capability, params }`，把 `params` 转给这个能力的 `call` 方法。页面在 `uiPlugins.ts` 里加载客户端模块；导入或挂载失败的模块会被报告，并让官方占用者保持原位。宿主发布 `kernel.plugin.started`、`kernel.plugin.stopped`、`kernel.plugin.fallback` 或 `kernel.plugin.rolled_back` 时会重新加载界面条目。

一个最小的客户端模块：

```js
export default function mount(el, api) {
  const button = document.createElement("button");
  button.textContent = "Toggle";
  button.addEventListener("click", () => {
    void api.call({ action: "toggle" }).then((state) => {
      button.textContent = state.toggled ? "On" : "Off";
    });
  });
  el.appendChild(button);
  return () => button.remove();
}
```

priority 数字更小者获胜；官方条目的 priority 是 100，插件条目默认是 50。`order` 决定 list 条目从左到右的位置。`mount` 可以不返回清理函数；返回函数时，它会在条目被移除或替换时运行。

<a id="authoring-a-user-plugin"></a>
## 编写并安装用户插件

用户插件住在 `$MAOTA_HOME` 下，安装在 profile 的 `node_modules` 里，不需要改动安装目录。一个用户组合包目录包含 bundle 包（`package.json` 声明 `maota.bundle.patch` 与 `maota.bundle.protocol`，`peerDependencies` 声明 `@maota/plugin-kit`，`dependencies` 拥有它插入的行）、`patch.toml` 以及插件包目录。本地插件依赖写成 `"<name>": "link:./plugin"`，不需要 pnpm 或 node_modules 链接。

常用命令（`--profile` 缺省为桌面使用的 `serve`）：

| 命令 | 作用 |
|---|---|
| `maota plugin init <name>` | 在 profile 的 `node_modules/<name>` 下生成 bundle 与 `plugin/` 脚手架的纯 JavaScript 插件，含一个可运行的 `ui.<slug>` 贡献；显式传路径时生成在该路径。 |
| `maota plugin add <dir>` | 把本地 bundle 复制到 profile 的 `node_modules/<bundle 名>`，写入指向该副本的 `file:` 依赖并启用。 |
| `maota plugin dev <dir>` | 以同样方式安装 bundle，并在 `blmoadll.local.toml` 写入托管块，打开 `hmr` 行、把安装副本里的插件入口目录加入 `config.roots`；`--stop` 移除托管块。 |
| `maota plugin check [dir]` | 用 `--check` 校验 profile 行或指定的 bundle 目录，报告缺失服务与重复 capability 提供者。 |
| `maota plugin remove <name-or-dir>` | 移除本地 bundle 依赖及其安装副本。 |
| `maota doctor [--json] [--no-check]` | 离线报告 profile、组合包、生效行、入口解析、插件检查、hmr 配置与 profile 锁。 |

插件入口按包名导入 `@maota/plugin-kit`，宿主与 `--check` 会解析到已安装的那一份，不需要写死安装路径。客户端 `script` 必须是自包含的 ES 模块字符串，只能默认导出 `mount(el, api)`（可返回清理函数），不能包含静态导入、相对导入或裸包导入；`mao-*` 自定义元素与 MaoTaUI 样式已经全局可用。客户端模块加载、编译、挂载或渲染失败时，该格子回退到下一个候选（通常是官方占用者），原因显示在插件页的界面扩展区，`window.MaoTaUI.failures()` 也可读取。

同一 profile 同时只允许一个运行时：第二个桌面实例或 `maota serve` 会因为 profile 锁被占用而退出并报告持有者 pid。运行时保留第一份 capability 提供者，并在 `kernel.plugin.conflict` 与 `maota doctor` 中报告重复提供者。

<a id="the-desktop-window"></a>
## 桌面窗口

桌面可执行文件只内嵌启动页。窗口从运行中宿主的回环地址加载界面，和浏览器打开的是同一个页面，并在页面 URL 里带上每次启动的令牌。设置了 `MAOTA_WEB_TOKEN` 时，宿主会要求 `/rpc` 与 `/events` 带上这个令牌；桌面启动器还会设置 `MAOTA_WEB_PORT=0`，让宿主选一个空闲端口。因此更新插件、客户端模块或网页界面都不需要重新构建可执行文件，安装的插件也留在 `$MAOTA_HOME` 下。

<a id="related-documentation"></a>
## 相关文档

- [技能](skills.zh.md)：两层、frontmatter 契约与用户调用。
- [包](../packages.zh.md)：插件包住在哪。
- [架构](../architecture.zh.md)：配置分层与启动路径。
