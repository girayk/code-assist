const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const packs = loadPacks("packs");
const deps = { "@nestjs/common": "12.7.2", "@nestjs/core": "12.7.2" };
const lock = {
  lockfileVersion: 3,
  packages: {
    api: { name: "api", dependencies: deps },
    web: { name: "web", dependencies: deps },
    ...Object.fromEntries(
      Object.entries(deps).map(([name, version]) => ["node_modules/" + name, { version }]),
    ),
  },
};
const service = (body) =>
  "import {Inject,Injectable,Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core';" + body;
const before = {
  "package.json": '{"name":"root","workspaces":["api","web"]}',
  "package-lock.json": JSON.stringify(lock),
  "api/package.json": JSON.stringify({ name: "api", dependencies: deps }),
  "web/package.json": JSON.stringify({ name: "web", dependencies: deps }),
  "api/src/main.ts": service(
    "@Injectable() class Reader {constructor(@Inject('A') a:string){}} @Module({providers:[Reader]}) class Root{} void NestFactory.create(Root);",
  ),
  "api/src/other.ts": "export const other = 1;",
  "web/src/token.ts": "export const token = 'B';",
  "web/src/main.ts": service(
    "import {token} from '../../shared/token';import {later} from '../../api/src/later';@Injectable() class Reader {constructor(@Inject(token) a:string,@Inject(later) b:string){}} @Module({providers:[Reader]}) class Root{} void NestFactory.create(Root);",
  ),
  "shared/token.ts": "export const token = 'B';",
};
const marker = { consumer: "web", reason: "kept from the prior report" };

test("a package keeps its results only when an edit cannot affect them", () => {
  const report = analyze(before, packs);
  assert.ok(report.findings.some((f) => f.consumer === "api"));
  const check = (label, edit, kept) => {
    const files = { ...before, ...edit };
    for (const file of Object.keys(files)) if (files[file] === undefined) delete files[file];
    const prior = { report, changed: Object.keys(edit) };
    assert.deepEqual(analyze(files, packs, {}, prior), analyze(files, packs), label);
    const marked = { ...report, unknown: [...report.unknown, marker] };
    assert.equal(
      analyze(files, packs, {}, { ...prior, report: marked }).unknown.some(
        (x) => x.reason === marker.reason,
      ),
      kept,
      label,
    );
  };
  check("nothing", {}, true);
  check("a file of another package", { "api/src/other.ts": "export const other = 2;" }, true);
  check("a new file of another package", { "api/src/more.ts": "export const more = 2;" }, true);
  check("a deleted file of another package", { "api/src/other.ts": undefined }, true);
  check("its own file", { "web/src/token.ts": "export const token = 'C';" }, false);
  check("a file that it imports", { "shared/token.ts": "export const token = 'C';" }, false);
  check("a deleted file that it imports", { "shared/token.ts": undefined }, false);
  check("a file that it looked for", { "api/src/later.ts": "export const later = 'D';" }, false);
  check("a manifest", { "api/package.json": JSON.stringify({ name: "api" }) }, false);
  check("a compiler setting", { "tsconfig.json": '{"compilerOptions":{}}' }, false);
});

test("results without a record of their inputs are never kept", () => {
  const report = analyze(before, packs);
  const { inputs, ...bare } = { ...report, unknown: [...report.unknown, marker] };
  assert.equal(inputs.length, 3);
  const next = analyze(before, packs, {}, { report: bare, changed: [] });
  assert.ok(!next.unknown.some((x) => x.reason === marker.reason));
});

test("programs that share a file resolve its names on their own", () => {
  // The same path and text, but the imported file differs.
  const run = (token) =>
    analyze({ ...before, "shared/token.ts": "export const token = " + token + ";" }, packs)
      .findings.filter((f) => f.consumer === "web")
      .map((f) => f.message);
  const first = run("'B'");
  assert.ok(first.some((m) => m.includes("string:B")));
  assert.ok(run("'C'").some((m) => m.includes("string:C")));
  assert.deepEqual(run("'B'"), first);
});

test("an edited package keeps only what an edit of a source file cannot change", () => {
  const helper = (name) =>
    `export function ${name}(rows: { id: string; size: number }[], limit: number) { return rows.filter((row) => row.size > limit).map((row) => row.id.trim()); }`;
  const files = {
    ...before,
    "api/src/first.ts": helper("largeRows"),
    "api/src/second.ts": helper("bigItems"),
  };
  const report = analyze(files, packs);
  const own = report.inputs.find((x) => x.consumer === "api");
  assert.ok(Object.values(own.releases).includes("12.7.2"));
  // Mark what the earlier report holds, to see where it is used again.
  const marked = structuredClone(report);
  const answers = marked.inputs.find((x) => x.consumer === "api").releases;
  for (const question of Object.keys(answers)) answers[question] = null;
  for (const row of marked.methods) row.words = "kept";
  const run = (edit, prior) => {
    const next = { ...files, ...edit };
    for (const file of Object.keys(next))
      if (next[file] === undefined) delete next[file];
    return analyze(
      next,
      packs,
      {},
      prior && { report: prior, changed: Object.keys(edit) },
    );
  };
  const words = (r, file) => r.methods.find((x) => x.file === file)?.words;
  const bound = (r) => r.bindings.some((x) => x.consumer === "api");

  const source = {
    "api/src/first.ts": helper("largeRows") + "\n" + helper("more"),
  };
  assert.deepEqual(run(source, report), run(source));
  const edited = run(source, marked);
  assert.equal(words(edited, "api/src/second.ts"), "kept");
  assert.notEqual(words(edited, "api/src/first.ts"), "kept");
  assert.equal(bound(edited), false);

  const removed = { "api/src/first.ts": undefined };
  assert.deepEqual(run(removed, report), run(removed));

  // A lock or a manifest is read again.
  const relocked = {
    "package-lock.json": JSON.stringify(lock).replaceAll(
      '"12.7.2"',
      '"12.6.3"',
    ),
  };
  assert.deepEqual(run(relocked, report), run(relocked));
  assert.equal(
    bound(run({ "package-lock.json": JSON.stringify(lock) + " " }, marked)),
    true,
  );
  const nested = { "api/src/package.json": '{"name":"inner"}' };
  assert.deepEqual(run(nested, report), run(nested));
  assert.ok(run(nested, marked).methods.every((x) => x.words !== "kept"));

  // The files of a removed inner package move to a package that has no rows
  // for them.
  const inner = { ...files, ...nested };
  const split = analyze(inner, packs);
  assert.equal(
    split.methods.find((x) => x.file === "api/src/second.ts").consumer,
    "api/src",
  );
  const merged = analyze(files, packs, {}, {
    report: split,
    changed: Object.keys(nested),
  });
  assert.equal(
    merged.methods.find((x) => x.file === "api/src/second.ts")?.consumer,
    "api",
  );
  assert.deepEqual(merged, analyze(files, packs));
});

test("a package that was not analyzed leaves nothing to keep", () => {
  const helper = (name) =>
    `export function ${name}(rows: { id: string; size: number }[], limit: number) { return rows.filter((row) => row.size > limit).map((row) => row.id.trim()); }`;
  const settings = { partial: true };
  const good = { ...before, "api/src/first.ts": helper("largeRows") };
  const check = (broken, reason) => {
    const report = analyze({ ...good, ...broken }, packs, settings);
    assert.ok(report.unknown.some((x) => x.stopped && x.reason.includes(reason)));
    const run = (files, changed) => {
      const fresh = analyze(files, packs, settings);
      const prior = { report, changed };
      assert.deepEqual(analyze(files, packs, settings, prior), fresh);
      return fresh;
    };
    run(good, Object.keys(broken));
    // The state stays while another file changes.
    const more = { ...good, ...broken, "api/src/more.ts": helper("more") };
    run(more, ["api/src/more.ts"]);
  };
  // One file is too deep for the compiler, one lock file cannot be read.
  check(
    { "api/src/deep.ts": "export const deep = " + "[".repeat(60_000) + "]".repeat(60_000) + ";" },
    "too deeply nested",
  );
  check({ "package-lock.json": "<<<<<<< HEAD" }, "cannot be read");
});

test("reports are compared without the compiler", () => {
  const { spawnSync } = require("node:child_process");
  const script =
    "const { compare } = require('./.build/reconcile');" +
    "if (typeof compare !== 'function') process.exit(2);" +
    "process.exit(Object.keys(require.cache).some((f) => /[\\\\/]typescript[\\\\/]|engine\\.js$/.test(f)) ? 1 : 0);";
  assert.equal(spawnSync(process.execPath, ["-e", script]).status, 0);
});
