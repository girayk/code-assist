// Bundle the engine and the CLI into plugins/claude/dist. The TypeScript
// compiler is a file of its own, because a plugin directory can refuse large
// files. Only this third-party file is minified. action.yml starts this script
// from another directory.
const { build } = require("esbuild");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const dist = path.join(root, "plugins/claude/dist");
const common = {
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  target: "node22",
  logLevel: "info",
};
// Every `import ts from "typescript"` in src/ gets the one object that
// dist/typescript.cjs exports. The path is relative to engine.cjs, so the
// compiler of a checked project is never loaded. An external import in each file
// would copy the namespace of the compiler once per file at startup.
const compiler = {
  name: "compiler",
  setup(build) {
    build.onResolve({ filter: /^typescript$/ }, () => ({
      path: "typescript",
      namespace: "compiler",
    }));
    build.onLoad({ filter: /.*/, namespace: "compiler" }, () => ({
      contents: 'import ts from "./typescript.cjs"; export default ts;',
    }));
    build.onResolve({ filter: /.*/, namespace: "compiler" }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};
// cli.cjs and engine.cjs are in one directory. A file in a folder of src/ writes
// the path as "../engine.cjs".
const engine = {
  name: "engine",
  setup(build) {
    build.onResolve({ filter: /^\.{1,2}\/engine\.cjs$/ }, () => ({
      path: "./engine.cjs",
      external: true,
    }));
  },
};
async function main() {
  const { version } = require("typescript/package.json");
  await build({
    ...common,
    entryPoints: ["typescript"],
    outfile: path.join(dist, "typescript.cjs"),
    minify: true,
    legalComments: "inline",
    banner: { js: `// typescript ${version}, minified by scripts/bundle.cjs` },
  });
  // cli.ts keys its cache with the text of engine.cjs. The hash of the compiler
  // in that text makes a new compiler a new engine.
  const sha256 = createHash("sha256")
    .update(fs.readFileSync(path.join(dist, "typescript.cjs")))
    .digest("hex");
  const { metafile } = await build({
    ...common,
    entryPoints: ["src/engine.ts"],
    outfile: path.join(dist, "engine.cjs"),
    banner: { js: `// typescript.cjs sha256 ${sha256}` },
    plugins: [compiler],
    metafile: true,
  });
  const copies = Object.keys(metafile.inputs).filter((file) =>
    file.includes("node_modules/typescript/"),
  );
  if (copies.length)
    throw Error("engine.cjs contains TypeScript: " + copies.join(", "));
  await build({
    ...common,
    entryPoints: ["src/cli.ts"],
    outfile: path.join(dist, "cli.cjs"),
    plugins: [engine],
  });
}
main().catch((error) => {
  // esbuild has already printed its own errors.
  if (!error.errors) console.error(error);
  process.exitCode = 1;
});
