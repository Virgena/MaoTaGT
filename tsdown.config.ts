export default {
  workspace: {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/test?(s)/**",
      "**/t?(e)mp/**",
      "**/docsweb/**",
      "**/apps/document/**",
    ],
  },
  entry: ["src/index.ts"],
  outDir: "lib",
  format: ["esm"],
  platform: "node",
  target: "es2023",
  fixedExtension: false,
  dts: true,
  clean: false,
  deps: { neverBundle: ["vite"] },
  checks: { pluginTimings: false },
  suppressWarnings: ["TypeScript 7.0 does not yet have a stable API"],
};
