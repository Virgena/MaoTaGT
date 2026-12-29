#!/usr/bin/env node
/// A test plugin that contributes interface entries and answers their calls.
import { isPluginEntry, runPlugin, type Definition } from "@maota/plugin-kit";

let toggled = false;

export const definition: Definition = {
  provides: ["ui.demo", "ui.badslot", "ui.broken"],
  hostCalls: [],
  registrations: [
    { service: "web", capability: "ui.demo" },
    { service: "web", capability: "ui.badslot" },
    { service: "web", capability: "ui.broken" },
  ],
  injects: [{ capability: "web" }],
  configKeys: [],

  methods: {
    describe(_params, call) {
      if (call?.capability === "ui.badslot") {
        return { slot: "unknown.slot", id: "bad", script: "export default function mount() {}" };
      }
      if (call?.capability === "ui.broken") {
        throw new Error("describe exploded");
      }
      return {
        slot: "composer.tools",
        id: "demo-switch",
        order: 5,
        title: "Demo",
        script: "export default function mount(el) { el.textContent = 'demo'; }",
      };
    },
    call(params: unknown) {
      const action = (params ?? {}) as { action?: unknown };
      if (action.action === "toggle") toggled = !toggled;
      return { toggled };
    },
  },
};

if (isPluginEntry(import.meta.url)) runPlugin(definition);
