const test = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
test("consumers use only their locked revision even when pack names match", () => {
  const first = loadPacks("packs").find((p) => p.name === "vite");
  const second = { ...first };
  const files = {};
  for (const dir of ["a", "b", "c"]) {
    files[dir + "/package.json"] = JSON.stringify({
      dependencies: { vite: first.version },
    });
    files[dir + "/package-lock.json"] = JSON.stringify({
      lockfileVersion: 3,
      packages: { "node_modules/vite": { version: first.version } },
    });
    files[dir + "/app.ts"] = "export {}";
  }
  const revisions = new Map([
    ["1.0.0", first],
    ["1.0.1", second],
  ]);
  const report = analyze(files, [second, first], {
    revisionFor: (consumer, dep) => {
      const version = { a: "1.0.0", b: "1.0.1" }[consumer];
      if (dep === "vite" && version)
        return { pack: revisions.get(version), key: "npm/vite/v8@" + version };
    },
  });
  assert.deepEqual(
    report.bindings.map((b) => [b.consumer, b.packVersion]),
    [
      ["a", "1.0.0"],
      ["b", "1.0.1"],
    ],
  );
  assert.ok(report.unsupported.includes("c/package.json vite"));
});
