import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SECTION_ORDERS, type PromptFacts, type SectionInput, type VariableInput } from "./registry.ts";

/// The static prompt is a file of its own beside the package, so its wording is
/// edited as prose and shipped verbatim (`static/` is in `files`). The trailing
/// newline is dropped because assembly trims every block it joins.
function staticPrompt(): string {
  const path = join(dirname(fileURLToPath(import.meta.url)), "..", "static", "prompt.md");
  return readFileSync(path, "utf8").replace(/(?:\r?\n)+$/, "");
}

export const DEFAULTS = {
  persona: staticPrompt(),
};

/// The one line the harness owns and a deployment is not meant to rewrite: a
/// model that does not know which harness is answering it guesses at its tools.
export const HARNESS = "You are MaoTa's coding assistant, running on Windows.";

export function approvalText(mode: string | null): string {
  if (mode === "ask") {
    return (
      "approval: ask. A command pwsh flags as destructive waits for the user's decision, " +
      "and is refused when nobody can answer; a refusal is final, so do not retry it."
    );
  }
  if (mode === "auto") return "approval: auto. A command pwsh flags as destructive is approved without asking.";
  if (mode === "full") return "approval: full. Commands run without asking.";
  return "";
}

export function executionText(mode: string | null): string {
  if (mode === "step") {
    return "execution: step. Complete one step at a time and let the user continue before the next step.";
  }
  if (mode === "plan") {
    return "execution: plan. Research and produce a concrete plan without changing files or running commands; wait for the user before executing it.";
  }
  if (mode === "autopilot") {
    return "execution: autopilot. Work autonomously within the approval policy; do not stop to ask questions the available context can answer.";
  }
  return "";
}

export interface Builtins {
  sections: SectionInput[];
  variables: VariableInput[];
}

/// What the harness always has to say, in the order it has to say it. The facts
/// arrive per turn, so a section that nothing can fill says nothing: a
/// deployment without a working directory or a permission layer reads one
/// paragraph shorter rather than one paragraph of nothing.
export function builtins(persona: string): Builtins {
  return {
    sections: [
      { name: "harness", order: SECTION_ORDERS.HARNESS, text: HARNESS, interpolate: false },
      {
        name: "persona",
        order: SECTION_ORDERS.PERSONA,
        text: (facts: PromptFacts) => facts.persona ?? persona,
        interpolate: false,
      },
      {
        name: "working-directory",
        order: SECTION_ORDERS.WORKING_DIRECTORY,
        text: (facts: PromptFacts) => (facts.cwd === null ? "" : "working directory: {{cwd}}"),
      },
      { name: "approval", order: SECTION_ORDERS.APPROVAL, text: (facts: PromptFacts) => approvalText(facts.approval) },
      { name: "execution", order: SECTION_ORDERS.EXECUTION, text: (facts: PromptFacts) => executionText(facts.execution) },
    ],
    variables: [
      { name: "session_id", value: (facts: PromptFacts) => facts.session_id },
      { name: "cwd", value: (facts: PromptFacts) => facts.cwd ?? "" },
    ],
  };
}
