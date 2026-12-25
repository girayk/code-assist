const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync, execFileSync } = require("node:child_process");
const { analyze, compare, reconcile } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const packs = loadPacks("packs");
const base = {
  "package.json": '{"dependencies":{"next":"^16"}}',
  "package-lock.json":
    '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
  "app/items/page.tsx": "export default function Page(){}",
};
const route = "app/items/route.ts";
const valid = "export function GET(){return new Response(null)}";
const invalid = "export function GET(){return {}}";
const broken = "export const x = ;";
const check = (files) => analyze({ ...base, ...files }, packs);
const ids = (findings) => findings.map((x) => x.rule).sort();

test("syntax and release gaps do not hide independent checks in one consumer", () => {
  const files = {
    "package.json": '{"dependencies":{"next":"^16","@nestjs/core":"^12"}}',
    "unrelated.ts": broken,
  };
  const a = check(files);
  assert.ok(a.unknown.some((x) => /Syntax error/.test(x.reason)));
  assert.ok(a.unknown.some((x) => /release binding/.test(x.reason)));
  const change = compare(a, check({ ...files, [route]: invalid }));
  assert.deepEqual(ids(change.added), ["NEXT-APP-001", "NEXT-HANDLER-001"]);
  assert.deepEqual(change.uncertain, []);
});

test("an invalid source cannot prove a handler failure or erase a path conflict", () => {
  const a = check({ [route]: invalid + broken });
  assert.deepEqual(ids(a.findings), ["NEXT-APP-001"]);
  const diff = compare(
    a,
    check({ [route]: invalid, "app/other/route.ts": invalid }),
  );
  assert.deepEqual(
    diff.uncertain.map((f) => f.file),
    [route],
  );
  assert.deepEqual(
    diff.added.map((f) => f.file),
    ["app/other/route.ts"],
  );
});

test("a recovered application call cannot hide an independent missing registration", () => {
  const imports =
    "import {NestFactory} from '@nestjs/core';import {Module,Inject,Injectable} from '@nestjs/common';";
  const files = {
    "package.json":
      '{"dependencies":{"@nestjs/core":"^12","@nestjs/common":"^12"}}',
    "package-lock.json":
      '{"packages":{"node_modules/@nestjs/common":{"version":"12.7.2"},"node_modules/@nestjs/core":{"version":"12.7.2"}}}',
    "broken.ts": imports + "NestFactory.create(;",
  };
  const after = check({
    ...files,
    "main.ts":
      imports +
      "@Injectable() class X{constructor(@Inject('MISSING') key:string){}} @Module({providers:[X]}) class App{} NestFactory.create(App)",
  });
  assert.deepEqual(ids(compare(check(files), after).added), ["NEST-DI-006"]);
});

test("syntax in a transitive configuration input makes path selection unreliable", () => {
  const files = {
    [route]: valid,
    "next.config.ts":
      "import {extensions} from './barrel'; export default {pageExtensions:extensions}",
    "barrel.ts": "export {extensions} from './ext'",
    "ext.ts": "export const extensions = ['ts','tsx'];",
  };
  const a = check({ ...files, "ext.ts": files["ext.ts"] + broken });
  assert.deepEqual(a.findings, []);
  const diff = compare(a, check(files));
  assert.deepEqual(ids(diff.uncertain), ["NEXT-APP-001"]);
  assert.deepEqual(diff.added, []);
});

test("ambiguous owners affect only their own directory", () => {
  const a = check({ "app/items/page.js": "" });
  const b = check({
    [route]: valid,
    "app/new/route.ts": valid,
    "app/new/page.tsx": "",
  });
  const diff = compare(a, b);
  assert.deepEqual(
    diff.added.map((x) => x.subject),
    ["app/new"],
  );
  assert.deepEqual(
    diff.uncertain.map((x) => x.subject),
    ["app/items"],
  );
});

function project(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "assist-lifecycle-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (file, content) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  for (const [file, content] of Object.entries(base)) put(file, content);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  const run = (hook_event_name, tool_input, tool_name) => {
    const out = spawnSync(
      process.execPath,
      [
        path.resolve("plugins/claude/dist/cli.cjs"),
        hook_event_name ? "hook" : "staged",
      ],
      {
        cwd: root,
        env: { PATH: process.env.PATH, CLAUDE_PROJECT_DIR: root },
        input: JSON.stringify({
          session_id: "test",
          cwd: root,
          hook_event_name,
          tool_input,
          tool_name,
        }),
        encoding: "utf8",
      },
    );
    return {
      code: out.status,
      err: out.stderr,
      json: out.stdout ? JSON.parse(out.stdout) : {},
    };
  };
  return { root, put, run };
}

test("Edit, staged and Stop agree on a proven conflict with unreliable siblings", (t) => {
  const { root, put, run } = project(t);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: root },
    );
  put("other.ts", broken);
  put("app/other/route.ts", valid);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "Fixture");
  const start = run("UserPromptSubmit");
  assert.equal(start.code, 0, start.err);
  assert.match(
    start.json.hookSpecificOutput.additionalContext,
    /other.ts:1 Syntax error TS/,
  );
  const edit = run(
    "PreToolUse",
    {
      file_path: path.join(root, "app/other/route.ts"),
      old_string: "new Response(null)",
      new_string: "{}",
    },
    "Edit",
  );
  assert.equal(edit.json.hookSpecificOutput.permissionDecision, "deny");
  assert.match(
    edit.json.hookSpecificOutput.permissionDecisionReason,
    /other.ts:1 Syntax error TS/,
  );
  assert.doesNotMatch(
    edit.json.hookSpecificOutput.permissionDecisionReason,
    /Syntax error in a source dependency/,
  );
  assert.match(
    edit.json.hookSpecificOutput.permissionDecisionReason,
    /NEXT-HANDLER-001/,
  );
  // The index has an advisory only. Adding a separate proven violation
  // must change the exit status without losing either diagnostic.
  put("app/wait/page.tsx", "export default function Page(){return null}");
  put("app/wait/loading.tsx", "export default 1");
  git("add", "app/wait");
  const advisory = run();
  assert.equal(advisory.code, 0, advisory.err);
  assert.deepEqual(advisory.json.added, []);
  assert.deepEqual(ids(advisory.json.advisory), ["NEXT-LOADING-001"]);
  put("app/other/route.ts", invalid);
  git("add", "app/other/route.ts");
  put("app/other/route.ts", valid);
  const staged = run();
  assert.equal(staged.code, 1, staged.err);
  assert.deepEqual(ids(staged.json.added), ["NEXT-HANDLER-001"]);
  assert.deepEqual(ids(staged.json.advisory), ["NEXT-LOADING-001"]);
  put("app/other/route.ts", invalid);
  assert.match(run("Stop").err, /NEXT-HANDLER-001/);
});

for (const [name, file, content, restored] of [
  [
    "opaque configuration",
    "next.config.ts",
    "export default {pageExtensions:dynamic()}",
    "export default {}",
  ],
  ["missing binding", "package-lock.json", "{}", base["package-lock.json"]],
])
  test(
    "retry keeps observed findings across " +
      name +
      " until verified correction",
    (t) => {
      const { root, put, run } = project(t);
      assert.equal(run("UserPromptSubmit").code, 0);
      put(route, valid);
      assert.match(run("Stop").err, /NEXT-APP-001/);
      put(file, content);
      assert.match(
        run("UserPromptSubmit").json.hookSpecificOutput.additionalContext,
        /1 unresolved/,
      );
      assert.equal(run("Stop").code, 0);
      put(file, restored);
      put("app/other/page.tsx", base["app/items/page.tsx"]);
      put("app/other/route.ts", valid);
      assert.match(
        run("UserPromptSubmit").json.hookSpecificOutput.additionalContext,
        /1 unresolved/,
      );
      const stop = run("Stop");
      assert.equal(stop.code, 2);
      assert.match(stop.err, /NEXT-APP-001/);
      assert.doesNotMatch(stop.err, /app\/other/);
      fs.unlinkSync(path.join(root, route));
      assert.equal(run("TaskCompleted").code, 0);
      put(route, valid);
      assert.equal(run("UserPromptSubmit").code, 0);
      assert.equal(run("Stop").code, 0);
    },
  );

test("retry respects the pre-existing multiplicity of identical subjects", () => {
  const before = check({ [route]: valid });
  const after = {
    ...before,
    findings: [...before.findings, ...before.findings],
  };
  const first = reconcile(before, after);
  assert.equal(first.pending.length, 1);
  const hidden = check({
    [route]: valid,
    "next.config.ts": "export default configure()",
  });
  const retry = reconcile(before, hidden, first.pending, true);
  assert.equal(retry.pending.length, 1);
  const restored = reconcile(
    { ...hidden, findings: retry.accepted },
    after,
    retry.pending,
  );
  assert.deepEqual(ids(restored.diff.added), ["NEXT-APP-001"]);
  assert.deepEqual(restored.diff.uncertain, []);
  const corrected = reconcile(before, before, first.pending, true);
  assert.deepEqual(corrected.pending, []);
  assert.equal(corrected.accepted.length, 1);
});
