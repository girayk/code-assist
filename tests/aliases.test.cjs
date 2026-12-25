const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { parsePack } = require("../.build/pack");

const rule = (id) => ({
  id,
  source: "https://example.com/lib",
  requirement: "needs a value",
  fix: "pass a value",
});
const pack = parsePack({
  format: 1,
  type: "library",
  name: "lib",
  dependency: "lib",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/lib"],
  aliases: [
    { from: "lib/deep/open", to: "lib", names: { default: "open", open: "open" } },
    { from: "lib", to: "lib", names: { launch: "open" } },
    { from: "lib/deep", to: "lib", names: { Client: "Client" } },
  ],
  selectors: [
    {
      feature: "open",
      kind: "call",
      from: "lib",
      names: ["open", "Client.create"],
      argumentContract: {
        argument: 0,
        test: { kind: "nonNullish" },
        rule: rule("LIB-001"),
      },
    },
    {
      feature: "event",
      kind: "call",
      from: "lib",
      names: ["on"],
      argumentContract: {
        argument: 0,
        test: { kind: "string" },
        rule: rule("LIB-002"),
      },
    },
  ],
});
const outcome = (code) => {
  const report = analyze(
    {
      "package.json": '{"dependencies":{"lib":"1.0.0"}}',
      "package-lock.json": '{"packages":{"node_modules/lib":{"version":"1.0.0"}}}',
      "src/a.ts": code,
    },
    [pack],
  );
  return report.evaluations.map((e) => e.rule + " " + e.outcome);
};

test("a second module path or name of an export has the same rules", () => {
  for (const [head, call] of [
    ["import { open } from 'lib';", "open"],
    ["import { open } from 'lib/deep/open';", "open"],
    ["import start from 'lib/deep/open';", "start"],
    ["import { launch } from 'lib';", "launch"],
    ["import * as lib from 'lib/deep/open';", "lib.open"],
    ["const { open } = require('lib/deep/open');", "open"],
  ]) {
    assert.deepEqual(outcome(head + call + "(null)"), ["LIB-001 violation"], head);
    assert.deepEqual(outcome(head + call + "(1)"), ["LIB-001 pass"], head);
  }
  // Only the listed names are the same export.
  assert.deepEqual(outcome("import { close } from 'lib/deep/open';close(null)"), []);
  assert.deepEqual(outcome("import { open } from 'lib/other';open(null)"), []);
});

test("a constant that holds undefined is a known argument", () => {
  const open = "import { open } from 'lib';";
  for (const value of ["undefined", "void 0", "undefined as any"])
    assert.deepEqual(
      outcome(open + "const a = " + value + ";const b = a;open(b)"),
      ["LIB-001 violation"],
      value,
    );
  for (const code of [
    "let a = undefined;a = f();open(a)",
    "let a = undefined;open(a)",
    "const { a } = undefined ?? {};open(a)",
    "const f = (undefined: string) => open(undefined)",
  ])
    assert.ok(!outcome(open + code).includes("LIB-001 violation"), code);
});

test("a function is not a string", () => {
  const on = "import { on } from 'lib';";
  for (const code of [
    "on(() => {})",
    "on(function () {})",
    "const h = () => {};on(h)",
    "function h() {};on(h)",
  ])
    assert.deepEqual(outcome(on + code), ["LIB-002 violation"], code);
  assert.deepEqual(outcome(on + "on('ready')"), ["LIB-002 pass"]);
  assert.deepEqual(outcome(on + "export const f = (e) => on(e)"), [
    "LIB-002 unknown",
  ]);
});
