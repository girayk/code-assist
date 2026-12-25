const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks, parsePack } = require("../.build/pack");

const shipped = loadPacks("packs");
const deps = { "@nestjs/common": "12.7.2", "@nestjs/core": "12.7.2" };
const reader = (token, imports = "") =>
  `import {Inject,Injectable,Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core';${imports}@Injectable() class Reader {constructor(@Inject(${token}) a:string){}} @Module({providers:[Reader]}) class Root{} void NestFactory.create(Root);`;
const project = (files) => ({
  "package.json": JSON.stringify({ name: "app", dependencies: deps }),
  "package-lock.json": JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "app", dependencies: deps },
      ...Object.fromEntries(
        Object.entries(deps).map(([name, version]) => [
          "node_modules/" + name,
          { version },
        ]),
      ),
    },
  }),
  ...files,
});
const reasons = (report) =>
  [
    ...report.unknown.map((x) => x.reason),
    ...report.findings.map((x) => x.message),
  ].join("\n");
// The result of an edit must be the same with and without the earlier report,
// also for the smallest budget. The edit must change the result.
const steps = (files, prior, packs) => {
  let low = 0;
  let high = 1 << 20;
  while (low + 1 < high) {
    const budget = (low + high) >> 1;
    try {
      analyze(files, packs, { budget }, prior);
      high = budget;
    } catch {
      low = budget;
    }
  }
  return high;
};
const check = (before, edit, packs = shipped) => {
  const files = { ...before, ...edit };
  for (const file of Object.keys(files))
    if (files[file] === undefined) delete files[file];
  const report = analyze(before, packs);
  const fresh = analyze(files, packs);
  const prior = { report, changed: Object.keys(edit) };
  const next = analyze(files, packs, {}, structuredClone(prior));
  assert.notEqual(reasons(fresh), reasons(report));
  assert.deepEqual(next, fresh);
  assert.equal(steps(files, prior, packs), steps(files, undefined, packs));
  // And from there back again.
  const back = { report: next, changed: Object.keys(edit) };
  assert.deepEqual(analyze(before, packs, {}, back), report);
};
const boxes =
  "export const first = {value:'A'};export const second = {value:'A'};";

test("a file is scanned again when a file that it loads changes", () => {
  const before = project({
    "src/boxes.ts": boxes,
    "src/alias.ts": "export {first as box} from './boxes';",
    "src/barrel.ts": "export * from './alias';",
    "src/helper.ts":
      "export function longest(rows: string[]) { return rows.map((row) => row.trim()).filter((row) => row.length > 3); }",
    "src/writer.ts":
      "import {box} from './barrel';export function write() { box.value = 'C'; }",
    "src/main.ts": reader("first.value", "import {first} from './boxes';"),
  });
  check(before, { "src/alias.ts": "export {second as box} from './boxes';" });
});

test("a file is scanned again when an import leads to another file", () => {
  const before = project({
    "src/boxes.ts": boxes,
    "src/alias/index.ts": "export {first as box} from '../boxes';",
    "src/writer.ts":
      "import {box} from './alias';export function write() { box.value = 'C'; }",
    "src/main.ts": reader("first.value", "import {first} from './boxes';"),
  });
  // Here the new file hides the old one without a change to it.
  check(before, { "src/alias.ts": "export {second as box} from './boxes';" });
});

test("every file is scanned again when a file declares for all files", () => {
  const box = "const box = {value:'A'};";
  const before = project({
    "src/global.ts": box,
    "src/writer.ts": "export function write() { box.value = 'C'; }",
    "src/main.ts": reader("box.value"),
  });
  // The numbers of the nodes and the owner of the name change.
  check(before, {
    "src/global.ts": "const other = {value:'B'};" + "const free = 1;".repeat(4),
  });
  check(before, { "src/global.ts": undefined });
  check(before, { "src/global.ts": "export " + box });
  const without = { ...before };
  delete without["src/global.ts"];
  check(without, { "src/global.ts": box });
});

test("every file is scanned again when a name for all files changes its source", () => {
  // The writer imports nothing: the global name leads to the changed file.
  const before = project({
    "src/boxes.ts": boxes,
    "src/alias.ts": "export {first as box} from './boxes';",
    "src/lib.d.mts":
      "export {box} from './alias';export as namespace shared;",
    "src/writer.ts": "function write() { shared.box.value = 'C'; }",
    "src/main.ts": reader("first.value", "import {first} from './boxes';"),
  });
  check(before, { "src/alias.ts": "export {second as box} from './boxes';" });
  check(before, { "src/lib.d.mts": "export {box} from './alias';" });
});

test("every file is scanned again when an addition from a module changes", () => {
  // Neither writer imports the file that the addition leads to.
  const cases = [
    {
      lib: "export {};declare global { var shared: typeof import('./alias'); }",
      imports: "",
    },
    {
      lib: "export {};declare module './virt' { export const extra: typeof import('./alias'); }",
      imports: "import {extra as shared} from './virt';",
    },
  ];
  for (const { lib, imports } of cases) {
    const before = project({
      "src/boxes.ts": boxes,
      "src/alias.ts": "export {first as box} from './boxes';",
      "src/virt.ts": "export const own = 1;",
      "src/lib.ts": lib,
      "src/writer.ts":
        imports + "export function write() { shared.box.value = 'C'; }",
      "src/main.ts": reader("first.value", "import {first} from './boxes';"),
    });
    check(before, { "src/alias.ts": "export {second as box} from './boxes';" });
    check(before, { "src/lib.ts": "export {};" });
  }
});

test("every file is scanned again when files that declare for all change places", () => {
  // Both declare the same name, and the compiler takes the one it reads first.
  const before = project({
    "src/a.ts": "export const a = 1;",
    "src/main.ts": reader("tokens.reader"),
    "src/one.ts": "const tokens = {reader:'A'};",
    "src/two.ts": "const tokens = {reader:Symbol('B')};",
  });
  check(before, { "src/a.ts": "import './two';export const a = 1;" });
});

test("every file is examined again when a document that a pack reads changes", () => {
  const source = "https://example.com/docs/v1#L1";
  const pack = parsePack({
    format: 1,
    type: "orm",
    name: "demo-orm",
    dependency: "demo-orm",
    version: "1.0.0",
    requires: {},
    evidence: [source],
    generated: [
      {
        name: "Client",
        factory: { from: "demo-orm/runtime", name: "createClass" },
        output: { document: "model.ts", field: "output", modules: ["client"] },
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
          rule: { id: "DEMO-NEW", source, fix: "Pass options." },
        },
      },
    ],
  });
  const model = (folder) => `export default \`\noutput = "${folder}"\n\`;`;
  const before = {
    "package.json": JSON.stringify({ dependencies: { "demo-orm": "1.0.0" } }),
    "package-lock.json": JSON.stringify({
      packages: { "node_modules/demo-orm": { version: "1.0.0" } },
    }),
    "src/model.ts": model("./other"),
    "src/db.ts": "import { Client } from './gen/client'; new Client();",
  };
  check(before, { "src/model.ts": model("./gen") }, [pack]);
});

test("only the files that an edit can affect are examined again", () => {
  const before = project({
    "src/boxes.ts": boxes,
    "src/alias.ts": "export {first as box} from './boxes';",
    "src/writer.ts":
      "import {box} from './alias';export function write() { box.value = 'C'; }",
    "src/main.ts": reader("first.value", "import {first} from './boxes';"),
  });
  const packs = shipped;
  const report = analyze(before, packs);
  const own = ({ kept: [{ names, files }] }, file) => files[names.indexOf(file)];
  assert.ok(own(report, "src/writer.ts").scan);
  assert.ok(own(report, "src/main.ts").scan);
  // Without the recorded effects of the scan, the write is not seen.
  const marked = structuredClone(report);
  own(marked, "src/writer.ts").scan.ops = [];
  const run = (edit) =>
    reasons(
      analyze(
        { ...before, ...edit },
        packs,
        {},
        {
          report: marked,
          changed: Object.keys(edit),
        },
      ),
    );
  assert.notEqual(
    run({ "src/new.ts": "export const more = 1;" }),
    reasons(report),
  );
  assert.equal(
    run({ "src/alias.ts": "export {first as box} from './boxes'; " }),
    reasons(report),
  );
  // Not only source files changed.
  assert.equal(
    run({ "package-lock.json": before["package-lock.json"] + " " }),
    reasons(report),
  );
});
