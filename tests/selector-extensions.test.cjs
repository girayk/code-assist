const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parsePack, rules } = require("../.build/pack");
const { analyze } = require("../.build/engine");

const rule = (id, requirement) => ({
  id,
  source: "https://example.com/docs#" + id,
  requirement,
  fix: "Fix " + id,
});

const pack = parsePack({
  format: 1,
  type: "library",
  name: "sample-lib",
  dependency: "sample-lib",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/evidence"],
  selectors: [
    {
      feature: "multiArg",
      kind: "call",
      from: "sample-lib",
      names: ["ns.record", "record", "default.record"],
      argumentContract: {
        argument: 1,
        test: { kind: "nonNullish" },
        rule: rule("SL-MULTI-001", "record requires a value schema"),
      },
    },
    {
      feature: "plainOpts",
      kind: "call",
      from: "sample-lib",
      names: ["useQuery", "useSuspenseQuery"],
      argumentContract: {
        argument: 0,
        test: { kind: "plainObject" },
        rule: rule("SL-OBJ-001", "query hook requires a plain options object"),
      },
    },
    {
      feature: "arrayField",
      kind: "call",
      from: "sample-lib",
      names: ["useQuery", "useSuspenseQuery"],
      checks: [
        {
          argument: 0,
          fields: ["queryKey"],
          expect: "array",
          rule: rule("SL-ARR-001", "queryKey must be an array"),
        },
      ],
    },
    {
      feature: "nonEmptyKey",
      kind: "call",
      from: "sample-lib",
      names: ["discriminated"],
      argumentContract: {
        argument: 0,
        test: { kind: "nonEmptyString" },
        rule: rule("SL-STR-001", "discriminator must be a non-empty string"),
      },
    },
    {
      feature: "removedApi",
      kind: "call",
      from: "sample-lib",
      names: ["Client.initSync", "legacyCall"],
      prohibit: rule("SL-REM-001", "Removed API is not supported in v1"),
    },
  ],
});

const run = (src) =>
  analyze(
    {
      "package.json": '{"dependencies":{"sample-lib":"1.0.0"}}',
      "package-lock.json":
        '{"packages":{"node_modules/sample-lib":{"version":"1.0.0"}}}',
      "main.ts": src,
    },
    [pack],
  );

test("multi-name argumentContract uses one rule ID across all import forms", () => {
  assert.equal(
    rules(pack).filter((r) => r.id === "SL-MULTI-001").length,
    1,
  );
  const bad = run(`
    import def, { ns, record } from 'sample-lib';
    const a = ns.record('k');
    const b = record('k');
    const c = def.record('k');
  `);
  assert.deepEqual(
    bad.findings.map((f) => f.rule),
    ["SL-MULTI-001", "SL-MULTI-001", "SL-MULTI-001"],
  );
  const good = run(`
    import def, { ns, record } from 'sample-lib';
    const a = ns.record('k', 'v');
    const b = record('k', 'v');
    const c = def.record('k', 'v');
  `);
  assert.deepEqual(good.findings, []);
});

test("plainObject and multi-name checks expect: array classify valid, invalid, and unknown", () => {
  const r = run(`
    import { useQuery, useSuspenseQuery } from 'sample-lib';
    declare const dyn: any;
    useQuery({ queryKey: ['ok'] });
    useSuspenseQuery({ queryKey: ['ok'] });
    useQuery(['legacy']);
    useSuspenseQuery(null);
    useQuery({ queryKey: 'not-array' });
    useQuery({ queryKey: dyn });
    useQuery(dyn);
  `);
  assert.deepEqual(
    r.findings.map((f) => f.rule).sort(),
    ["SL-ARR-001", "SL-ARR-001", "SL-OBJ-001", "SL-OBJ-001"],
  );
  assert.ok(r.unknown.length > 0);
});

test("nonEmptyString rejects empty strings and non-strings while keeping dynamic unknown", () => {
  const r = run(`
    import { discriminated } from 'sample-lib';
    declare const dyn: string;
    discriminated('type');
    discriminated('');
    discriminated(123);
    discriminated(dyn);
  `);
  assert.deepEqual(
    r.findings.map((f) => f.rule),
    ["SL-STR-001", "SL-STR-001"],
  );
  assert.ok(r.unknown.length > 0);
});

test("prohibit flags removed calls and stays clean when absent", () => {
  const bad = run(`
    import { Client, legacyCall } from 'sample-lib';
    Client.initSync();
    legacyCall();
  `);
  assert.deepEqual(
    bad.findings.map((f) => f.rule),
    ["SL-REM-001", "SL-REM-001"],
  );
  const good = run(`export const x = 1;`);
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.unknown, []);
});

test("present argument contract passes call/variable schemas, rejects omitted or nullish args, and keeps spread and opaque args unknown", () => {
  const presentPack = parsePack({
    format: 1,
    type: "library",
    name: "sample-schema",
    dependency: "sample-schema",
    version: "1.0.0",
    requires: {},
    evidence: ["https://example.com/schema"],
    selectors: [
      {
        feature: "recordValue",
        kind: "call",
        from: "sample-schema",
        names: ["s.record"],
        argumentContract: {
          argument: 1,
          test: { kind: "present" },
          rule: rule("SS-001", "record requires both key and value schemas"),
        },
      },
      {
        feature: "initOpts",
        kind: "call",
        from: "sample-schema",
        names: ["s.init"],
        argumentContract: {
          argument: 0,
          test: { kind: "nonNullish" },
          rule: rule("SS-002", "init requires non-nullish options"),
        },
      },
    ],
  });
  const base = {
    "package.json": JSON.stringify({
      name: "app",
      dependencies: { "sample-schema": "1.0.0" },
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "app", dependencies: { "sample-schema": "1.0.0" } },
        "node_modules/sample-schema": { version: "1.0.0" },
      },
    }),
    "node_modules/sample-schema/package.json": JSON.stringify({
      name: "sample-schema",
      version: "1.0.0",
    }),
  };

  // Working neighbor: call expression + variable + nested inside object/chain + always-present ternary + spread object literal for nonNullish
  const ok = analyze(
    {
      ...base,
      "src/ok.ts": `
        import { s } from "sample-schema";
        import { cellSchema, baseConfig } from "./shared";
        declare const flag: boolean;
        s.record(s.string(), s.int());
        s.record(s.string(), cellSchema);
        s.record(s.string(), flag ? s.int() : s.string());
        export const nested = s.object({
          a: s.record(s.string(), s.int()).nullable(),
        });
        s.init({ ...baseConfig, url: "postgres://local" });
      `,
    },
    [presentPack],
  );
  assert.deepEqual(ok.findings, []);
  assert.deepEqual(ok.unknown, []);

  // Violations: omitted arg (including nested in object/chain), explicit undefined/null, constant undefined
  const bad = analyze(
    {
      ...base,
      "src/bad.ts": `
        import { s } from "sample-schema";
        const empty = undefined;
        s.record(s.string());
        s.record(s.string(), undefined);
        s.record(s.string(), null);
        s.record(s.string(), empty);
        export const badNested = s.object({ a: s.record(s.string()).optional() });
      `,
    },
    [presentPack],
  );
  assert.equal(bad.findings.length, 5);
  assert.deepEqual(bad.unknown, []);

  // Unresolved: mixed nullable ternary, spread args, and opaque call for nonNullish. A valid call after && passes.
  const unk = analyze(
    {
      ...base,
      "src/unk.ts": `
        import { s } from "sample-schema";
        import { maybeConfig } from "./shared";
        declare const flag: boolean;
        declare const args: unknown[];
        s.record(s.string(), flag ? s.int() : undefined);
        s.record(...args);
        const maybe = flag && s.record(s.string(), s.int());
        s.init(maybeConfig());
      `,
    },
    [presentPack],
  );
  assert.deepEqual(unk.findings, []);
  assert.equal(unk.unknown.length, 3);
});
