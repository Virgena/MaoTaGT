import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { packageDir } from "@maota/app-boot";
import { PROTOCOL_VERSION } from "@maota/plugin-kit";

import { describeProfile, profileContext } from "./plugin-profile.ts";

export interface InitCommand {
  args: string[];
  cwd: string;
  installAnchor: string;
  profile?: string | undefined;
}

function isBareName(argument: string): boolean {
  return (
    argument !== "." &&
    argument !== ".." &&
    !argument.startsWith(".") &&
    !/[\\/]/.test(argument) &&
    !/^[A-Za-z]:/.test(argument)
  );
}

function slugOf(dir: string): string {
  const raw = basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "");
  const valid = raw === "" ? "plugin" : raw;
  return /^[0-9]/.test(valid) ? `plugin-${valid}` : valid;
}

function pluginKitVersion(installAnchor: string): string {
  const dir = packageDir("@maota/plugin-kit", installAnchor);
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version?: unknown };
  if (typeof manifest.version !== "string" || manifest.version === "") {
    throw new Error("cannot read the installed @maota/plugin-kit version");
  }
  return manifest.version;
}

function writeNew(path: string, content: string): void {
  writeFileSync(path, content.endsWith("\n") ? content : `${content}\n`);
}

export function runPluginInit(command: InitCommand): number {
  const argument = command.args[0];
  if (argument === undefined || argument === "") {
    console.error("maota plugin init: needs a target directory");
    return 2;
  }
  if (command.args.length > 1) {
    console.error(`maota plugin init: takes one directory, got extra ${command.args[1]}`);
    return 2;
  }
  let target: string;
  if (isBareName(argument)) {
    try {
      const context = profileContext(command);
      console.log(describeProfile(context));
      target = join(context.dir, "node_modules", argument);
    } catch (error) {
      console.error(`maota plugin init: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  } else {
    target = resolve(command.cwd, argument);
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    console.error(`maota plugin init: ${target} is not empty`);
    return 1;
  }
  mkdirSync(join(target, "plugin"), { recursive: true });
  const slug = slugOf(target);
  const kitVersion = pluginKitVersion(command.installAnchor);

  writeNew(
    join(target, "package.json"),
    JSON.stringify(
      {
        name: `${slug}-bundle`,
        version: "0.1.0",
        private: true,
        type: "module",
        maota: { bundle: { patch: "patch.toml", protocol: PROTOCOL_VERSION } },
        peerDependencies: { "@maota/plugin-kit": `^${kitVersion}` },
        dependencies: { [slug]: "link:./plugin" },
      },
      undefined,
      2,
    ),
  );
  writeNew(
    join(target, "patch.toml"),
    `[[patch]]\ninsert = [\n  { id = "${slug}", name = "${slug}" },\n]\n`,
  );
  writeNew(
    join(target, "plugin", "package.json"),
    JSON.stringify(
      {
        name: slug,
        version: "0.1.0",
        private: true,
        type: "module",
        main: "index.js",
        exports: { ".": "./index.js", "./package.json": "./package.json" },
        peerDependencies: { "@maota/plugin-kit": `^${kitVersion}` },
      },
      undefined,
      2,
    ),
  );
  writeNew(
    join(target, "plugin", "index.js"),
    `import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { CallError, isPluginEntry, runPlugin } from "@maota/plugin-kit";

const UI_CAPABILITY = "ui.${slug}";
const CLIENT_FILE = fileURLToPath(new URL("./client.js", import.meta.url));
let enabled = false;

const definition = {
  provides: [UI_CAPABILITY],
  hostCalls: [],
  registrations: [{ service: "web", capability: UI_CAPABILITY }],
  injects: [{ capability: "web", optional: true }],
  configKeys: [],
  methods: {
    describe(_params, call) {
      if (call?.capability !== UI_CAPABILITY) {
        throw new CallError(-32601, \`no describe for \${String(call?.capability ?? "")}\`);
      }
      return {
        slot: "composer.tools",
        id: "${slug}",
        order: 50,
        title: "${slug}",
        script: readFileSync(CLIENT_FILE, "utf8"),
      };
    },
    call(params, call) {
      if (call?.capability !== UI_CAPABILITY) {
        throw new CallError(-32601, \`no call for \${String(call?.capability ?? "")}\`);
      }
      const asked = params?.enabled;
      if (asked === undefined) return { enabled };
      if (typeof asked !== "boolean") throw new CallError(-32602, "enabled must be a boolean");
      enabled = asked;
      return { enabled };
    },
  },
  selfCheck() {
    return [];
  },
};

if (isPluginEntry(import.meta.url)) runPlugin(definition);
export { definition };
`,
  );
  writeNew(
    join(target, "plugin", "client.js"),
    `export default function mount(el, api) {
  const button = document.createElement("mao-button");
  let enabled = false;
  function paint() {
    button.textContent = enabled ? "Enabled" : "Disabled";
  }
  button.addEventListener("click", () => {
    void api.call({ enabled: !enabled }).then((reply) => {
      enabled = reply?.enabled === true;
      paint();
    });
  });
  paint();
  void api.call({}).then((reply) => {
    enabled = reply?.enabled === true;
    paint();
  }).catch(() => {});
  el.appendChild(button);
  return () => button.remove();
}
`,
  );
  writeNew(
    join(target, "README.md"),
    `# ${slug}

User-plugin scaffold generated by \`maota plugin init\`.

- \`package.json\` + \`patch.toml\`: a bundle that inserts one plugin row into a profile.
- \`plugin/\`: the plugin package (\`index.js\` registers \`ui.${slug}\`, \`client.js\` mounts a widget).

Common commands (the desktop app uses the \`serve\` profile):

\`\`\`
maota plugin add ${target}
maota plugin dev ${target}
maota plugin check ${target}
maota plugin remove ${slug}-bundle
maota doctor
\`\`\`
`,
  );
  console.log(`created ${target}`);
  console.log(`next: maota plugin add "${target}"`);
  console.log(`      maota plugin dev "${target}"`);
  console.log(`      maota plugin check "${target}"`);
  return 0;
}
