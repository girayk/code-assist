// Needs packs that only the full packs repository has.
const path = require("node:path");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../../.build/engine");
const { loadPacks } = require("../../.build/pack");
const catalog = path.resolve(
  process.env.CODE_ASSIST_PACKS ?? ".build/code-assist-packs",
);

test("a package inside a route folder keeps the releases that it declares itself", () => {
  const packs = loadPacks(catalog).filter((p) =>
    ["nextjs", "react-dom", "zod"].includes(p.name),
  );
  const entry = (version, extra) => ({ version, ...extra });
  for (const [root, manifest, react] of [
    [
      "app",
      { name: "ui", dependencies: { "react-dom": "18.3.1", zod: "4.6.5" } },
      "18.3.1",
    ],
    ["src/app", { dependencies: { "react-dom": "18.3.1" } }, "18.3.1"],
    ["pages", { dependencies: { "react-dom": "18.3.1" } }, "18.3.1"],
    // Without a dependency its code gets the releases of the package above it.
    ["app", { name: "ui" }, "19.3.1"],
  ]) {
    const report = analyze(
      {
        "package.json": JSON.stringify({
          workspaces: [root],
          dependencies: { next: "16.5.2", "react-dom": "19.3.1" },
        }),
        "package-lock.json": JSON.stringify({
          lockfileVersion: 3,
          packages: {
            "": {
              workspaces: [root],
              dependencies: { next: "16.5.2", "react-dom": "19.3.1" },
            },
            [root]: manifest,
            "node_modules/next": entry("16.5.2"),
            "node_modules/react-dom": entry("19.3.1"),
            "node_modules/zod": entry("4.6.5"),
            ...(react === "18.3.1"
              ? { [root + "/node_modules/react-dom"]: entry(react) }
              : {}),
          },
        }),
        [root + "/package.json"]: JSON.stringify(manifest),
        [root + "/ui/main.jsx"]:
          "import {render} from 'react-dom'; render(null, document.body);",
      },
      packs,
    );
    const inner = react === "18.3.1" ? root : "";
    assert.equal(
      report.bindings.find(
        (x) => x.pack === "react-dom" && x.consumer === inner,
      )?.version,
      react,
    );
    assert.equal(
      report.findings.some((f) => f.rule === "REACT-DOM-004" && !f.advisory),
      react === "19.3.1",
      root + react,
    );
    if (manifest.dependencies?.zod)
      assert.ok(
        report.bindings.some((x) => x.consumer === root && x.pack === "zod"),
      );
  }
});

test("a package below one that declares the framework keeps its own releases", () => {
  const packs = loadPacks(catalog).filter((p) =>
    ["nextjs", "zod"].includes(p.name),
  );
  const auth = { name: "@x/auth", dependencies: { zod: "4.6.5" } };
  for (const outer of ["", "packages/features/"]) {
    const above = { name: "@x/features", dependencies: { next: "16.5.2" } };
    const files = {
      "package.json": JSON.stringify(
        outer ? { workspaces: ["packages/**"] } : above,
      ),
      [outer + "package.json"]: JSON.stringify(above),
      [outer + "auth/package.json"]: JSON.stringify(auth),
      [outer + "auth/a.ts"]:
        "import {z} from 'zod'; export const a = z.string();",
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": outer ? {} : above,
          ...(outer ? { "packages/features": above } : {}),
          [outer + "auth"]: auth,
          "node_modules/next": { version: "16.5.2" },
          "node_modules/zod": { version: "4.6.5" },
        },
      }),
    };
    assert.deepEqual(
      analyze(files, packs)
        .bindings.filter((x) => x.pack === "zod")
        .map((x) => x.consumer),
      [outer + "auth"],
    );
  }
});
