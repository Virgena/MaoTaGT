import assert from "node:assert/strict";

import {
  keyOf,
  pickCells,
  pickSingle,
  recordFailure,
  registerContribution,
  registerOfficial,
  slotFailures,
  subscribe,
  unregisterByPlugin,
} from "../ui/src/lib/slotStore.ts";
import { planUiPlugins, scriptImportProblem, signatureOf } from "../ui/src/lib/uiPluginPlan.ts";

let changes = 0;
const off = subscribe(() => {
  changes += 1;
});

const disposeOfficialCard = registerOfficial("composer.card", { id: "official", render: () => null });
const disposePluginCard = registerContribution("composer.card", {
  id: "card",
  plugin: "ui.card",
  render: () => null,
});
assert.equal(pickSingle("composer.card")?.plugin, "ui.card");
const pluginKey = keyOf({ slot: "composer.card", id: "card", plugin: "ui.card" });
const beforeFailure = changes;
recordFailure(pluginKey, new Error("mount boom"));
assert.ok(changes > beforeFailure, "recording a failure notifies subscribers");
assert.equal(pickSingle("composer.card")?.id, "official", "a failed plugin card falls back to the official occupant");
assert.equal(slotFailures().length, 1);
disposePluginCard();
assert.equal(slotFailures().length, 0, "removing a contribution clears its failure");
disposeOfficialCard();

const disposeOfficialTool = registerOfficial("composer.tools", { id: "skill-picker", order: 0, render: () => null });
const disposePluginTool = registerContribution("composer.tools", {
  id: "skill-picker",
  plugin: "ui.tool",
  order: 0,
  render: () => null,
});
assert.equal(pickCells("composer.tools")[0]?.pick?.plugin, "ui.tool");
recordFailure(keyOf({ slot: "composer.tools", id: "skill-picker", plugin: "ui.tool" }), new Error("render boom"));
assert.equal(pickCells("composer.tools")[0]?.pick?.id, "skill-picker");
assert.equal(pickCells("composer.tools")[0]?.pick?.plugin, undefined, "the official tool returns after a failure");
disposePluginTool();
unregisterByPlugin("ui.tool");
disposeOfficialTool();
off();

const entry = {
  capability: "ui.demo",
  slot: "composer.tools",
  id: "demo",
  order: 5,
  script: "export default function mount() {}",
};
const signature = signatureOf(entry);
let plan = planUiPlugins({ entries: [entry], installed: new Map(), failed: new Map(), force: false });
assert.deepEqual(plan.remove, []);
assert.equal(plan.install.length, 1);
assert.equal(plan.rejections.length, 0);
plan = planUiPlugins({
  entries: [entry],
  installed: new Map([["ui.demo", signature]]),
  failed: new Map(),
  force: false,
});
assert.equal(plan.install.length, 0, "an unchanged installed contribution is not reinstalled");
const failed = new Map([["ui.demo", { signature, message: "boom" }]]);
plan = planUiPlugins({ entries: [entry], installed: new Map(), failed, force: false });
assert.equal(plan.install.length, 0, "an unchanged failed signature is skipped");
plan = planUiPlugins({ entries: [entry], installed: new Map(), failed, force: true });
assert.equal(plan.install.length, 1, "a forced sync retries a failed signature");
plan = planUiPlugins({
  entries: [{ ...entry, script: "import other from './other.js';" }],
  installed: new Map(),
  failed: new Map(),
  force: false,
});
assert.equal(plan.install.length, 0);
assert.match(plan.rejections[0]?.message ?? "", /self-contained/);
plan = planUiPlugins({
  entries: [{ ...entry, slot: "unknown.slot" }],
  installed: new Map(),
  failed: new Map(),
  force: false,
});
assert.equal(plan.rejections[0]?.message, 'unknown slot "unknown.slot"');
plan = planUiPlugins({
  entries: [{ ...entry, script: "" }],
  installed: new Map([["ui.demo", signature]]),
  failed: new Map(),
  force: false,
});
assert.deepEqual(plan.remove, ["ui.demo"], "an empty script removes the stale contribution");
assert.equal(plan.install.length, 0);
assert.equal(scriptImportProblem("export default function mount() {}"), null);
assert.equal(scriptImportProblem("const load = () => import('data:text/javascript,1');"), null);
assert.match(scriptImportProblem("const load = () => import('./x.js');") ?? "", /dynamically import/);

console.log("ui-slots ok: fallback, failure clearing, plan diff, forced retry and script rejection");
