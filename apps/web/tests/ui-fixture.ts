#!/usr/bin/env node
/// A test plugin that contributes one interface entry and answers its call.
import { isPluginEntry, runPlugin, type Definition } from "@maota/plugin-kit";

let toggled = false;

export const definition: Definition = {
  provides: ["ui.demo"],
  hostCalls: [],
  registrations: [{ service: "web", capability: "ui.demo" }],
  injects: [{ capability: "web" }],
  configKeys: [],

  methods: {
    describe() {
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
