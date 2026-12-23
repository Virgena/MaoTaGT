---
description: "Host-owned locale, theme and trace display preferences with revisioned, atomic JSON storage."
kind: "package-reference"
---

# settings

English | [中文](README.zh.md)

## Summary

`@maota/settings` owns the user preferences the Web interface asks the Host to remember: locale, theme and the agent trace display options. It exposes `settings.get` and `settings.update`, validates every accepted value, refuses stale revisions with `-32060`, and writes the accepted document atomically to `$MAOTA_HOME/settings.json`. A successful change publishes `settings.changed`, so other clients can converge without polling.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further exploration](#further-exploration)

-----

<a id="use-this-package"></a>
## Use this package

### Config

| Key | Type | Default | Meaning |
|---|---|---|---|
| `file` | string | `$MAOTA_HOME/settings.json` | The settings document this plugin reads and writes. |

### Methods

| Method | Parameters | Answer |
|---|---|---|
| `get` | none | `{ revision, locale, theme, max_steps, trace_progress, trace_verbosity, trace_collapse_completed, trace_auto_expand_failures, trace_terminal_simple, trace_stats, trace_stats_tokens, trace_phrases }`. The current user preferences. A missing file reads as the revision zero view with every field `null`. |
| `update` | `{ patch, expected_revision? }` | The accepted view after a merge. `patch` accepts `locale`, `theme`, `max_steps` and the `trace_*` fields; omitted fields keep their stored values. A stale revision is `-32060`, and an unknown or malformed field is `-32602`. Updating a field to its stored value returns the current view without a write or event. |

### Values

| Value | Accepted values | Meaning |
|---|---|---|
| `locale` | `null`, `system`, or a BCP 47-style id such as `en` or `zh-CN` | `null` delegates to the i18n profile or system locale. `system` explicitly selects the machine locale. |
| `theme` | `null`, `system`, `dark`, or `light` | `null` delegates to the Web default, which is `system`. |
| `max_steps` | `null` or a positive integer | How many model calls one turn may make. `null` leaves the step ceiling to the `agent-core` configuration, which defaults to `50`. |
| `trace_progress` | `null`, `draw`, `drawMonochrome`, `drawMonochromeNoIcon`, or `off` | The running indicator style. `null` uses `draw`; `off` hides the indicator and falls back to the legacy execution record. |
| `trace_verbosity` | `null`, `verbose`, `compact`, or `conversation` | How much reasoning and tool work a response shows. `null` uses `compact`. |
| `trace_collapse_completed` | `null` or boolean | Whether finished work folds into one row. `null` uses `true`. |
| `trace_auto_expand_failures` | `null` or boolean | Whether failed tool calls open their output automatically. `null` uses `true`. |
| `trace_terminal_simple` | `null` or boolean | Whether command tools show as a command line plus output instead of argument JSON. `null` uses `true`. |
| `trace_stats` | `null`, `off`, `title`, `progress`, or `progressWithMessage` | Where elapsed time and output tokens show while a response runs. `null` uses `progressWithMessage`. |
| `trace_stats_tokens` | `null`, `count`, or `speed` | How response stats report output tokens. `count` shows the running total, `speed` shows the latest model call's output speed in tk/s. `null` uses `count`. |
| `trace_phrases` | `null` or `{ mode, phrases }` | Custom running phrases. `mode` is `append` or `replace`; `phrases` is an array of strings, trimmed with empty entries dropped. `null` uses the built-in phrases. |
| `revision` | Non-negative integer | The optimistic concurrency token returned by `get` and required when the caller wants stale-write protection. |

### Events

| Topic | Payload |
|---|---|
| `settings.changed` | The complete accepted view: `revision` plus every field `get` returns. |

The event is best effort. A client that missed it can call `get` and compare revisions.

### The stored document

| Field | Meaning |
|---|---|
| `schema_version` | `1` for every document this version writes. |
| `revision` | Incremented by every accepted change. |
| `locale` | The explicit locale, or `null`. |
| `theme` | The explicit theme, or `null`. |
| `trace_*` | The explicit trace display options, each `null` until set. |

### Declarations

| Field | Value |
|---|---|
| `provides` | `settings` |
| `injects` | None |
| `registrations` | None |
| `hostCalls` | None |
| `configKeys` | `file` |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The capability: patch validation, revision checks, events and `selfCheck`. |
| [`src/store.ts`](src/store.ts) | The document model: value readers, defaults, atomic writes and revision comparison. |

### Revisioned writes

`update` reads the current document, checks `expected_revision`, merges the accepted fields and writes the next revision only when something changed. The write goes to a temporary sibling file, is renamed into place and is chmodded to `0600`, so readers see either the previous document or the next one, never a partial file. The `settings.changed` event is published only after that rename.

### Reads and failures

A missing document produces the empty revision zero view. An unreadable or malformed document is refused with `-32603` instead of being replaced by defaults. Locale, theme and trace display values are validated at the durable boundary, so a malformed value cannot enter the JSON document.

-----

<a id="further-exploration"></a>
## Further exploration

- [i18n-native](../../../i18n/i18n-native/README.md): the consumer that reads `locale` and follows `settings.changed`.
- [web bridge](../../../apps/web/src/bridge.ts): the RPC surface that exposes these methods to the browser.
- [base bundle](../../bundle/base/README.md): the row list that mounts this capability.
