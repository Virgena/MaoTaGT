---
description: "The shipped-skill provider: the bundled skills inside its own directory, the lowest rank, and how a project replaces one."
kind: "package-reference"
---

# skill-bundled

English | [中文](README.zh.md)

## Summary

The skills a deployment ships to end users. They live under `skills/` in this package, one directory with one `SKILL.md` each, and the provider offers them at rank 600: below every local root, so a project that writes a skill with the same name replaces the shipped one instead of colliding with it. The skills for developing the MaoTa repository itself live in the checkout's `.agents/skills` directory, not in this package. It answers `list` and `load` and nothing else.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further exploration](#further-exploration)

-----

<a id="use-this-package"></a>
## Use this package

### The shipped skills

Each shipped skill is a `skills/<kebab-name>/SKILL.md` directory whose frontmatter `name` equals the directory name. None of them declares `paths`: every shipped skill is active in every session. The repository-only skills live under the MaoTa checkout's `.agents/skills`; the project root provider (rank 100) discovers them there, so they reach repository sessions without being shipped to users.

### Configuration

None. This provider reads no config key and has no root to point anywhere else: its skills are the directories beside its own source.

### The two methods

| Method | Parameters | Answer |
|---|---|---|
| `list` | `{ cwd? }` | `{ candidates }`, one per shipped skill, all at rank 600 with `source` `bundled`. |
| `load` | `{ locator }` | `{ content }`: the body with the frontmatter removed. A locator without a path is refused with `-32602`. |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The provider: where `skills/` is, `list`, `load` and `selfCheck`. |
| [`skills/`](skills/) | The shipped skills, each `<name>/SKILL.md`. |

### Why the skills share one package

A provider can ship as many skills as it wants, and one package is one provider. Splitting the shipped skills into several packages would buy nothing: they share a rank, a lifecycle and a reason to exist, and the registry does not care how many candidates one provider offers. A second package earns its place when a set of skills is mounted by a different profile, or when its content grows enough to be released on its own.

### The rank

600 is below every local root, which is the whole point: a project replaces a shipped skill by writing one with the same name in `.agents/skills`, and the shipped text stays as the fallback. Nothing in this package knows which skills a project has.

### Adding a skill

Add `skills/<kebab-name>/SKILL.md`, with frontmatter whose `name` equals the directory. `selfCheck` reads this directory the way the registry does, so a name that does not parse, an empty description, or a wrong rank fails `pnpm check:plugins` before a session ever runs.

The skills are content rather than code: they are prose a model reads, so changing what one does is editing a document, and `selfCheck` can only check their shape. A deployment that wants one gone switches it off with the registry's `disable` rather than editing this package.

Shipped skills are user-facing. Anything that describes the MaoTa repository's own layout belongs in `.agents/skills` instead of this package.

-----

<a id="further-exploration"></a>
## Further exploration

- [skill](../skill/README.md): the dialect these files are written in, and the registry that serves them.
- [skill-filesystem](../skill-filesystem/README.md): the provider whose rank beats this one.
- [skills](../../../docs/user/skills.md): the frontmatter contract and the two levels, from the user's side.
