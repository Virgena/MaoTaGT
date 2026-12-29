---
description: "随包发货的技能提供者：它自己目录里的随包技能、最低的 rank，以及项目怎么替换其中一个。"
kind: "package-reference"
---

# skill-bundled

[English](README.md) | 中文

## 概述

部署发给最终用户的技能。它们住在这个包的 `skills/` 下，一个目录一个 `SKILL.md`，提供者以 rank 600 把它们交出去：低于每一个本地根，所以写了一个同名技能的项目会替换掉随包那个，而不是与之相撞。开发 MaoTa 仓库本身用的技能住在 checkout 的 `.agents/skills` 里，不在这个包。它只回答 `list` 与 `load`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)

-----

<a id="use-this-package"></a>
## 使用本包

### 随包技能

每个随包技能是一个 `skills/<kebab-name>/SKILL.md` 目录，frontmatter 的 `name` 等于目录名。它们都没有声明 `paths`：随包发出的每个技能在每个会话里都生效。只服务本仓库的技能住在 MaoTa checkout 的 `.agents/skills`；项目根提供者（rank 100）在那里发现它们，因此仓库会话能用到它们，而它们不会发给用户。

### 配置

没有。这个提供者不读任何配置键，也没有可以改指的根：它的技能就在自己源码旁边的那些目录里。

### 两个方法

| 方法 | 参数 | 回答 |
|---|---|---|
| `list` | `{ cwd? }` | `{ candidates }`，每个随包技能一份，rank 都是 600，`source` 都是 `bundled`。 |
| `load` | `{ locator }` | `{ content }`：去掉 frontmatter 的正文。没有 path 的 locator 用 `-32602` 拒绝。 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 提供者：`skills/` 在哪、`list`、`load` 与 `selfCheck`。 |
| [`skills/`](skills/) | 随包技能，各是一个 `<name>/SKILL.md`。 |

### 为什么随包技能放在一个包里

一个提供者想发多少个技能都行，而一个包就是一个提供者。把随包技能拆成几个包什么也换不来：它们共享一个 rank、一个生命周期和同一个存在的理由，而注册表并不关心一个提供者交出多少候选。当一组技能会被另一个 profile 挂载、或者内容大到要单独发布时，第二个包才有它的位置。

### rank

600 低于每一个本地根，这正是关键：项目在 `.agents/skills` 里写一个同名技能就替换掉随包那个，而随包的文本留下当兜底。这个包里没有任何东西知道项目有哪些技能。

### 新增技能

加 `skills/<kebab-name>/SKILL.md`，frontmatter 的 `name` 等于目录名。`selfCheck` 会像注册表那样读这个目录，所以一个解析不了的名字、一个空的描述、或者一个错的 rank，都会在会话跑起来之前让 `pnpm check:plugins` 失败。

这些技能是内容而不是代码：它们是模型读的散文，所以改动其中一个的行为就是改一份文档，`selfCheck` 能查的只有它们的形状。想让其中某一个消失的部署，用注册表的 `disable` 关掉它，而不是改这个包。

随包技能是面向用户的。任何描述 MaoTa 仓库自身布局的技能都应该放进 `.agents/skills`，而不是这个包。

-----

<a id="further-exploration"></a>
## 进一步探索

- [skill](../skill/README.zh.md)：这些文件所用的方言，以及服务它们的注册表。
- [skill-filesystem](../skill-filesystem/README.zh.md)：rank 压过这一位的那个提供者。
- [技能](../../../docs/user/skills.zh.md)：从使用者角度看 frontmatter 契约与两层。
