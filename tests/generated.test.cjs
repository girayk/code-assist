const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePack } = require("../.build/pack");
const { analyze } = require("../.build/engine");

const SRC = "https://example.com/docs/v1#L1";
const pack = parsePack({
  format: 1,
  type: "orm",
  name: "demo-orm",
  dependency: "demo-orm",
  version: "1.0.0",
  requires: {},
  evidence: [SRC],
  generated: [
    {
      name: "Client",
      factory: {
        from: ["demo-orm/runtime", "demo-orm/runtime-edge"],
        name: "createClass",
      },
      output: {
        document: "model.demo",
        field: "output",
        modules: ["client", "index"],
      },
    },
  ],
  selectors: [
    {
      feature: "options",
      kind: "new",
      from: "demo-orm",
      names: ["Client"],
      argumentContract: {
        argument: 0,
        test: { kind: "present" },
        rule: { id: "DEMO-NEW", source: SRC, fix: "Pass options." },
      },
    },
    {
      feature: "removed",
      kind: "instance",
      from: "demo-orm",
      names: ["Client"],
      members: ["$old"],
      prohibit: { id: "DEMO-OLD", source: SRC, fix: "Remove the call." },
    },
  ],
});
const run = (files) =>
  analyze(
    {
      "package.json": JSON.stringify({ dependencies: { "demo-orm": "1.0.0" } }),
      "package-lock.json": JSON.stringify({
        packages: { "node_modules/demo-orm": { version: "1.0.0" } },
      }),
      ...files,
    },
    [pack],
  )
    .findings.map((f) => f.rule)
    .sort();
const both = ["DEMO-NEW", "DEMO-OLD"];
const use = (spec) =>
  `import { Client } from '${spec}'; new Client(); const c = new Client({ a: 1 }); c.$old();`;
const generated = (dir, runtime = "demo-orm/runtime") => ({
  [dir + "/client.ts"]:
    "import * as inner from './internal/class'; export const Client = inner.getClass(); export type Client = inner.Client;",
  [dir + "/internal/class.ts"]:
    `import * as runtime from '${runtime}'; export interface Client {} export function getClass(): new () => Client { return runtime.createClass({}) as unknown as new () => Client; }`,
});
const model = (output) => `generator client {
  provider = "demo"
  output   = "${output}"
}`;

test("a class that the package runtime creates counts as the class of the package", () => {
  assert.deepEqual(run({ "src/db.ts": use("demo-orm") }), both);
  assert.deepEqual(
    run({ "src/db.ts": use("./gen/client"), ...generated("src/gen") }),
    both,
  );
  assert.deepEqual(
    run({
      "src/db.ts": use("./gen/client"),
      ...generated("src/gen", "demo-orm/runtime-edge"),
    }),
    both,
  );
  // Another runtime function, or a class of the project, is something else.
  assert.deepEqual(
    run({
      "src/db.ts": use("./gen/client"),
      ...generated("src/gen", "other-orm/runtime"),
    }),
    [],
  );
  assert.deepEqual(
    run({
      "src/db.ts": use("./gen/client"),
      "src/gen/client.ts": "export class Client { $old() {} }",
    }),
    [],
  );
});

test("the setting that names the folder is evidence when Git ignores the generated files", () => {
  const settings = { "db/model.demo": model("../src/gen") };
  assert.deepEqual(
    run({ "src/db.ts": use("./gen/client"), ...settings }),
    both,
  );
  assert.deepEqual(
    run({ "src/db.ts": use("./gen/client.js"), ...settings }),
    both,
  );
  assert.deepEqual(run({ "src/db.ts": use("./gen"), ...settings }), both);
  assert.deepEqual(
    run({ "src/lib/db.ts": use("../gen/client"), ...settings }),
    both,
  );
  assert.deepEqual(
    run({
      "src/db.ts": use("@/gen/client"),
      "tsconfig.json": JSON.stringify({
        compilerOptions: { paths: { "@/*": ["./src/*"] } },
      }),
      ...settings,
    }),
    both,
  );
  for (const [reason, files] of [
    ["no setting", { "src/db.ts": use("./gen/client") }],
    ["another folder", { "src/db.ts": use("./other/client"), ...settings }],
    ["another module", { "src/db.ts": use("./gen/browser"), ...settings }],
    [
      "another file name",
      {
        "src/db.ts": use("./gen/client"),
        "db/other.demo": model("../src/gen"),
      },
    ],
    [
      "an absolute folder",
      { "src/db.ts": use("./gen/client"), "db/model.demo": model("/src/gen") },
    ],
    [
      "a comment",
      {
        "src/db.ts": use("./gen/client"),
        "db/model.demo": '// output = "../src/gen"',
      },
    ],
    [
      "an existing file wins",
      {
        "src/db.ts": use("./gen/client"),
        "src/gen/client.ts": "export class Client {}",
        ...settings,
      },
    ],
  ])
    assert.deepEqual(run(files), [], reason);
});
