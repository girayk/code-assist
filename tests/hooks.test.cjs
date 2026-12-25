const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync, execFileSync } = require("node:child_process");
function setup(t, env = {}) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "assist-hook-")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "project");
  const plugin = path.join(dir, "plugin copy");
  fs.cpSync(path.resolve("plugins/claude"), plugin, { recursive: true });
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ dependencies: { next: "^16" } }));
  put(
    "package-lock.json",
    '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
  );
  put("app/items/page.tsx", "export default function Page(){}");
  const target = path.join(root, "app/items/route.ts");
  const doc = path.join(plugin, "dist/nextjs.md");
  function run(mode, event = {}) {
    const out = spawnSync(
      process.execPath,
      [path.join(plugin, "dist/cli.cjs"), mode],
      {
        cwd: root,
        input: JSON.stringify({ session_id: "test", cwd: root, ...event }),
        encoding: "utf8",
        env: { PATH: process.env.PATH, CLAUDE_PROJECT_DIR: root, ...env },
      },
    );
    return {
      code: out.status,
      err: out.stderr,
      json: out.stdout ? JSON.parse(out.stdout) : {},
    };
  }
  const hook = (hook_event_name, tool_name, tool_input = {}, extra = {}) =>
    run("hook", { hook_event_name, tool_name, tool_input, ...extra });
  return { root, put, target, plugin, run, hook, doc };
}
test("default off, protected map, read evidence, deny new issue and retain old issue", (t) => {
  const { root, put, target, run, hook, doc } = setup(t);
  const proposed = {
    file_path: target,
    content: "export function GET(){return new Response(null)}",
  };
  const pre = () => hook("PreToolUse", "Write", proposed);
  assert.deepEqual(pre().json, {});
  assert.equal(fs.existsSync(path.join(root, ".code-assist")), false);
  put(".code-assist/config.json", '{"enabled":true}');
  assert.equal(hook("SessionStart").code, 0);
  const read = (content) =>
    hook(
      "PostToolUse",
      "Read",
      { file_path: doc },
      { tool_response: { file: { content } } },
    );
  read("partial");
  assert.match(pre().json.hookSpecificOutput.permissionDecisionReason, /Read/);
  read(fs.readFileSync(doc, "utf8"));
  const decision = pre();
  assert.equal(decision.json.hookSpecificOutput.permissionDecision, "deny");
  assert.match(
    decision.json.hookSpecificOutput.permissionDecisionReason,
    /NEXT-APP-001/,
  );
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(
    hook("PreToolUse", "Write", {
      ...proposed,
      file_path: path.join(root, "app/api/route.ts"),
    }).json,
    {},
  );
  // Normal shell commands defer to Claude Code's own permission system by default
  assert.deepEqual(
    hook("PreToolUse", "Bash", { command: "grep -rn foo src" }).json,
    {},
  );
  // Read-only shell inspection and staging of .code-assist pass without nagging
  for (const safeCmd of [
    "grep -n raw .code-assist/policy.json | head -20; git log -1 -- .code-assist 2>/dev/null; ls -la .code-assist",
    "cd .code-assist && ls -la",
    "ls .code-assist >/dev/null 2>&1",
    "find .code-assist -type f",
    "git -C . status .code-assist",
    'git add .code-assist && git commit -q -m "chore: add .code-assist; update\n\nCo-Authored-By: Bot <noreply@example.com>" && git push origin main 2>&1 | tail -1',
    "cd .code-assist && cd .. && rm -f unrelated.tmp",
  ]) {
    assert.deepEqual(
      hook("PreToolUse", "Bash", { command: safeCmd }).json,
      {},
      `expected safe command to defer: ${safeCmd}`,
    );
  }
  // Shell commands that may modify .code-assist state/config always ask
  for (const riskyCmd of [
    "rm -rf .code-assist/policy.json",
    "cd .code-assist && rm -f config.json",
    "cd .code-assist/state && cd .. && rm -f config.json",
    "echo '{}' > .code-assist/config.json",
    "find .code-assist -delete",
    "git checkout -- .code-assist/config.json",
    'echo "$(rm .code-assist/x)"',
  ]) {
    assert.equal(
      hook("PreToolUse", "Bash", { command: riskyCmd }).json.hookSpecificOutput
        ?.permissionDecision,
      "ask",
      `expected risky command to ask: ${riskyCmd}`,
    );
  }
  assert.equal(
    hook("PreToolUse", "Write", {
      ...proposed,
      file_path: path.join(root, ".code-assist/map.json"),
    }).code,
    2,
  );
  put("app/items/route.ts", proposed.content);
  assert.match(
    hook("PostToolUse", "Write", proposed).json.hookSpecificOutput
      .additionalContext,
    /NEXT-APP/,
  );
  assert.equal(hook("Stop").code, 2);
  assert.equal(hook("TaskCompleted").code, 2);
  assert.equal(hook("Stop", undefined, {}, { stop_hook_active: true }).code, 0);
  assert.deepEqual(
    hook("PreToolUse", "Edit", {
      file_path: target,
      old_string: "GET",
      new_string: "POST",
    }).json,
    {},
  );
  assert.equal(run("map").json.filter((x) => x.kind === "owner").length, 2);
});
test("broken packs fail, disabled project does not load them", (t) => {
  const { plugin, put, run } = setup(t);
  fs.unlinkSync(path.join(plugin, "packs/npm/next/v16/pack.json"));
  assert.equal(run("check").code, 0);
  put(".code-assist/config.json", '{"enabled":true}');
  assert.match(run("check").err, /Missing or modified|Missing pack file/);
});
test("tampered release pin fails integrity while docs edits are ignored", (t) => {
  const { plugin, put, run } = setup(t);
  put(".code-assist/config.json", '{"enabled":true}');
  const docsDir = path.join(plugin, "packs/npm/next/v16/docs");
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, "notes.md"), "extra evidence\n");
  assert.doesNotMatch(run("check").err, /Missing or modified/);
  fs.unlinkSync(path.join(plugin, "packs/npm/next/v16/releases/16.3.5.json"));
  assert.match(run("check").err, /Missing or modified/);
});
test("staged conflict survives worktree-only fix", (t) => {
  const { root, put, run, target } = setup(t);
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
  put(".code-assist/config.json", '{"enabled":true}');
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "Fixture");
  put("app/items/route.ts", "export function GET(){return new Response(null)}");
  git("add", "app/items/route.ts");
  fs.unlinkSync(target);
  const result = run("staged");
  assert.equal(result.code, 1, result.err);
  assert.equal(result.json.added[0].rule, "NEXT-APP-001");
  assert.equal(run("check").code, 0);
});
test("retry prompts retain only outstanding checked changes, normal turns start fresh", (t) => {
  const { root, put, hook, target } = setup(t);
  put(".code-assist/config.json", '{"enabled":true}');
  const route = "export function GET(){return new Response(null)}";
  assert.equal(hook("UserPromptSubmit").code, 0);
  put("app/items/route.ts", route);
  assert.equal(hook("PostToolUse", "Write").code, 0);
  assert.equal(hook("Stop", undefined, {}, { stop_hook_active: true }).code, 0);
  put("app/other/page.tsx", "export default function P(){}");
  put("app/other/route.ts", route);
  assert.equal(hook("SessionStart").code, 0);
  assert.match(
    hook("UserPromptSubmit").json.hookSpecificOutput.additionalContext,
    /1 unresolved/,
  );
  assert.match(hook("Stop").err, /NEXT-APP-001/);
  fs.unlinkSync(target);
  assert.equal(hook("Stop").code, 0);
  put("app/items/route.ts", route);
  assert.equal(hook("UserPromptSubmit").code, 0);
  assert.equal(hook("TaskCompleted").code, 0);
  assert.equal(hook("Stop").code, 0);
});
test("damaged or incompatible baselines cannot suppress completion diagnostics", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true}');
  assert.equal(hook("SessionStart").code, 0);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.match(hook("Stop").err, /Stale or damaged/);
  put(".code-assist/config.json", '{"enabled":true}');
  const dir = path.join(root, ".code-assist/state");
  const file = path.join(
    dir,
    fs.readdirSync(dir).find((x) => x.endsWith(".json")),
  );
  const stored = JSON.parse(fs.readFileSync(file, "utf8"));
  stored.payload.pending.push("bogus");
  fs.writeFileSync(file, JSON.stringify(stored));
  assert.match(hook("UserPromptSubmit").err, /Stale or damaged/);
  fs.writeFileSync(file, "{");
  const outside = hook("PreToolUse", "Write", {
    file_path: path.join(root, "notes.txt"),
    content: "notes",
  });
  assert.equal(outside.code, 0);
  assert.match(
    outside.json.hookSpecificOutput.additionalContext,
    /Outside the source/,
  );
  assert.equal(hook("Stop").code, 2);
  assert.equal(
    hook("UserPromptSubmit", undefined, {}, { session_id: "fresh" }).code,
    0,
  );
  // Legitimate between-turn config/policy change (valid checksum, new revision)
  // refreshes the baseline on the next UserPromptSubmit without killing the session.
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  const refreshed = hook(
    "UserPromptSubmit",
    undefined,
    {},
    { session_id: "fresh" },
  );
  assert.equal(refreshed.code, 0, refreshed.err);
  assert.match(
    refreshed.json.hookSpecificOutput.additionalContext,
    /Session baseline refreshed/,
  );
  assert.equal(hook("Stop", undefined, {}, { session_id: "fresh" }).code, 0);
  // Strict confirmShell: true restores asking before every Bash call
  put(
    ".code-assist/config.json",
    '{"enabled":true,"documentation":false,"confirmShell":true}',
  );
  assert.equal(
    hook("UserPromptSubmit", undefined, {}, { session_id: "fresh" }).code,
    0,
  );
  assert.equal(
    hook("PreToolUse", "Bash", { command: "echo hi" }, { session_id: "fresh" })
      .json.hookSpecificOutput.permissionDecision,
    "ask",
  );
});
test("changes during session capture, preflight and completion invalidate the view", (t) => {
  const env = {},
    { root, put, hook, target } = setup(t, env);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  const inject = path.join(path.dirname(root), "race.cjs");
  fs.writeFileSync(
    inject,
    `const fs=require('node:fs'),open=fs.openSync;let first=true;
 fs.openSync=function(file,...rest){
 if(first&&String(file).endsWith('/app/items/page.tsx')){
 first=false
 fs.writeFileSync(${JSON.stringify(target)},'export function GET(){}')
 }
 return open.call(this,file,...rest)
 }`,
  );
  env.NODE_OPTIONS = '--require="' + inject + '"';
  assert.match(hook("SessionStart").err, /Stale project view/);
  fs.unlinkSync(target);
  delete env.NODE_OPTIONS;
  assert.equal(hook("UserPromptSubmit").code, 0);
  env.NODE_OPTIONS = '--require="' + inject + '"';
  for (const evt of ["PreToolUse", "PostToolUse", "Stop", "TaskCompleted"]) {
    assert.match(
      hook(evt, "Write", {
        file_path: path.join(root, "app/new/page.tsx"),
        content: "",
      }).err,
      /Stale project view/,
    );
    fs.unlinkSync(target);
  }
});

test("a stale prompt cannot overwrite a concurrent hook's pending conflict", (t) => {
  const env = {};
  const { root, put, hook } = setup(t, env);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  const dir = path.join(root, ".code-assist/state");
  const file = path.join(
    dir,
    fs.readdirSync(dir).find((x) => x.endsWith(".json")),
  );
  const initial = fs.readFileSync(file);
  put("app/items/route.ts", "export function GET(){return new Response(null)}");
  assert.equal(hook("PostToolUse", "Write").code, 0);
  const winner = fs.readFileSync(file);
  assert.equal(JSON.parse(winner).payload.pending.length, 1);
  const race = path.join(path.dirname(root), "publish.cjs");
  const saved = path.join(path.dirname(root), "winner.json");
  fs.writeFileSync(saved, winner);
  // Replay a real competing publication after the reader captured its baseline.
  fs.writeFileSync(
    race,
    `const fs=require("node:fs"),open=fs.openSync;let first=true;
  fs.openSync=function(f,...args){
    if(first && String(f).endsWith("/app/items/page.tsx")){
      first=false;
      fs.copyFileSync(${JSON.stringify(saved)},${JSON.stringify(file)});
    }
    return open.call(this,f,...args);
  }`,
  );
  for (const event of ["UserPromptSubmit", "SessionStart", "PostToolUse"]) {
    fs.writeFileSync(file, initial);
    env.NODE_OPTIONS = '--require="' + race + '"';
    const result = hook(event);
    assert.equal(result.code, 2, event);
    assert.match(result.err, /Session changed/);
    assert.deepEqual(fs.readFileSync(file), winner);
  }
  delete env.NODE_OPTIONS;
  assert.equal(hook("UserPromptSubmit").code, 0);
  assert.match(hook("Stop").err, /NEXT-APP-001/);
});

test("a constructor advisory informs the user without denying an edit or completion", (t) => {
  const { root, put, hook, run } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put(
    "package.json",
    JSON.stringify({
      dependencies: { "@nestjs/common": "12.7.2", "@nestjs/core": "12.7.2" },
    }),
  );
  put(
    "package-lock.json",
    JSON.stringify({
      packages: {
        "node_modules/@nestjs/core": { version: "12.7.2" },
        "node_modules/@nestjs/common": { version: "12.7.2" },
      },
    }),
  );
  const content =
    "import {StandardSchemaValidationPipe} from '@nestjs/common'; new StandardSchemaValidationPipe({exceptionFactory:true})";
  assert.equal(hook("SessionStart").code, 0);
  const result = hook("PreToolUse", "Write", {
    file_path: path.join(root, "main.ts"),
    content,
  });
  assert.equal(result.code, 0);
  assert.equal(result.json.hookSpecificOutput.permissionDecision, undefined);
  assert.match(
    result.json.hookSpecificOutput.additionalContext,
    /Advisory NEST-VALIDATE-001/,
  );
  put("main.ts", content);
  assert.equal(run("check").code, 0);
  assert.equal(hook("Stop").code, 0);
});

test("a prompt cannot absorb an edit during post-action analysis", (t) => {
  const env = {};
  const { root, plugin, put, hook, target } = setup(t, env);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  const race = path.join(path.dirname(root), "nested-prompt.cjs");
  const log = path.join(path.dirname(root), "result.json");
  // Run the real prompt hook after the outer hook has read its baseline.
  // A synchronous barrier makes the publication order independent of timing.
  fs.writeFileSync(
    race,
    `const fs=require("node:fs"),open=fs.openSync;let first=true;
  fs.openSync=function(f,...args){
    if(first && String(f).endsWith("/app/items/page.tsx")){
      first=false;
      const env={...process.env};delete env.NODE_OPTIONS;
      const result=require("node:child_process").spawnSync(process.execPath,
        [${JSON.stringify(path.join(plugin, "dist/cli.cjs"))},"hook"],{
        env,encoding:"utf8",input:JSON.stringify({session_id:"test",cwd:process.cwd(),hook_event_name:"UserPromptSubmit"})
      });
      fs.writeFileSync(${JSON.stringify(log)},JSON.stringify([result.status,result.stderr]));
    }
    return open.call(this,f,...args);
  }`,
  );
  const overlap = (event) => {
    env.NODE_OPTIONS = '--require="' + race + '"';
    const outer = hook(event, "Write");
    delete env.NODE_OPTIONS;
    const [status, error] = JSON.parse(fs.readFileSync(log, "utf8"));
    fs.unlinkSync(log);
    assert.equal(status, 2, event);
    assert.match(error, /Session write in progress/);
    return outer;
  };
  put("app/items/route.ts", "export function GET(){return new Response(null)}");
  assert.equal(overlap("PostToolUse").code, 0);
  assert.match(
    hook("UserPromptSubmit").json.hookSpecificOutput.additionalContext,
    /1 unresolved/,
  );
  const lock = path.join(root, "package-lock.json");
  const saved = fs.readFileSync(lock);
  fs.writeFileSync(lock, "{}");
  assert.match(
    overlap("PostToolUse").json.hookSpecificOutput.additionalContext,
    /cannot be verified/,
  );
  assert.equal(hook("UserPromptSubmit").code, 0);
  fs.writeFileSync(lock, saved);
  for (const event of ["TaskCompleted", "Stop"])
    assert.match(overlap(event).err, /NEXT-APP-001/);
  fs.unlinkSync(target);
  assert.equal(overlap("PostToolUse").code, 0);
  assert.equal(hook("UserPromptSubmit").code, 0);
  assert.equal(hook("Stop").code, 0);
});

test("an occupied baseline stage prevents a misleading resume or edit preflight", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  const dir = path.join(root, ".code-assist/state");
  const saved = path.join(
    dir,
    fs.readdirSync(dir).find((f) => f.endsWith(".json")),
  );
  const bytes = fs.readFileSync(saved);
  const stage = saved + ".tmp";
  fs.writeFileSync(stage, "another writer", { flag: "wx" });
  const proposed = {
    file_path: path.join(root, "app/new/page.tsx"),
    content: "export default function Page(){}",
  };
  for (const event of [
    "SessionStart",
    "PreToolUse",
    "UserPromptSubmit",
    "PostToolUse",
    "Stop",
    "TaskCompleted",
  ]) {
    const result = hook(event, "Write", proposed);
    assert.equal(result.code, 2, event);
    assert.match(result.err, /Session write in progress/);
  }
  assert.deepEqual(fs.readFileSync(saved), bytes);
  assert.equal(fs.readFileSync(stage, "utf8"), "another writer");
  assert.equal(
    hook("SessionStart", undefined, {}, { session_id: "other" }).code,
    0,
  );
  fs.unlinkSync(stage);
  assert.equal(hook("PreToolUse", "Write", proposed).code, 0);
  assert.equal(hook("Stop").code, 0);
});

test("a prompt recovers the combined result of two preflights if post-action delivery was interrupted", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put("next.config.js", "module.exports={pageExtensions:['js']}");
  put("app/join/page.jsx", "export default function Page(){}");
  const route =
    "export function GET(){return new Response('fixture-only-bytes')}";
  const config = path.join(root, "next.config.js");
  const target = path.join(root, "app/join/route.js");
  const edit = {
    file_path: config,
    old_string: "['js']",
    new_string: "['js','jsx']",
  };
  const write = { file_path: target, content: route };
  const preflight = () => {
    for (const [tool, input] of [
      ["Edit", edit],
      ["Write", write],
    ]) {
      const result = hook("PreToolUse", tool, input);
      assert.equal(result.code, 0, result.err);
      assert.notEqual(
        result.json.hookSpecificOutput?.permissionDecision,
        "deny",
      );
    }
  };
  assert.equal(hook("UserPromptSubmit").code, 0);
  preflight();
  const dir = path.join(root, ".code-assist/state");
  for (const file of fs.readdirSync(dir))
    assert.ok(
      !fs
        .readFileSync(path.join(dir, file), "utf8")
        .includes("fixture-only-bytes"),
    );
  put("app/join/route.js", route);
  put("next.config.js", "module.exports={pageExtensions:['js','jsx']}");
  const retry = hook("UserPromptSubmit");
  assert.match(retry.json.hookSpecificOutput.additionalContext, /1 unresolved/);
  assert.match(hook("Stop").err, /NEXT-APP-001/);
  fs.unlinkSync(target);
  assert.equal(hook("TaskCompleted").code, 0);
  put("app/join/route.js", route);
  assert.equal(hook("UserPromptSubmit").code, 0);
  assert.equal(hook("Stop").code, 0);
});

test("an abandoned preview cannot assign unrelated disk edits to the next prompt", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  for (const [file, content] of [
    ["page.js", "export default function P(){}"],
    ["route.js", "export function GET(){}"],
  ]) {
    const result = hook("PreToolUse", "Write", {
      file_path: path.join(root, "app/pair", file),
      content,
    });
    assert.equal(result.code, 0, result.err);
  }
  put("app/pair/page.js", "export default function P(){}");
  put(
    "app/pair/route.js",
    "export function GET(){return new Response('different')}",
  );
  put("app/items/route.ts", "export function GET(){}");
  assert.equal(hook("UserPromptSubmit").code, 0);
  assert.equal(hook("Stop").code, 0);
});

test("pnpm disk, index and hook previews use independent release evidence", (t) => {
  const { root, put, hook, run, target } = setup(t);
  fs.unlinkSync(path.join(root, "package-lock.json"));
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  const lock = (version) => `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      next: {specifier: ^16, version: ${version}}
packages:
  next@${version}: {}
snapshots:
  next@${version}: {}
`;
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  put("pnpm-lock.yaml", lock("16.5.2"));
  git("add", "app", "package.json", "pnpm-lock.yaml");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "baseline",
  );
  const proposal = { file_path: target, content: "export function GET(){}" };
  assert.equal(hook("SessionStart").code, 0);
  assert.equal(
    hook("PreToolUse", "Write", proposal).json.hookSpecificOutput
      .permissionDecision,
    "deny",
  );
  put("pnpm-lock.yaml", lock("16.3.5"));
  assert.equal(
    hook("PreToolUse", "Write", proposal).json.hookSpecificOutput
      .permissionDecision,
    "deny",
  );
  put("pnpm-lock.yaml", lock("16.3.6"));
  const advice = hook("PreToolUse", "Write", proposal).json.hookSpecificOutput;
  assert.equal(advice.permissionDecision, undefined);
  assert.match(
    advice.additionalContext,
    /Advisory.*16.3.6.*16.5.2.*NEXT-APP-001/,
  );
  put("app/items/route.ts", proposal.content);
  git("add", "app");
  assert.equal(run("staged").code, 1);
  assert.equal(run("check").code, 0);
  assert.equal(hook("Stop").code, 0);
  git("add", "pnpm-lock.yaml");
  assert.equal(run("staged").json.advisory[0].rule, "NEXT-APP-001");
});
test("a similar method is named once, with the edit that brings the copy", (t) => {
  const { root, put, hook } = setup(t);
  const text = (name) => `export const ${name} = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB"];
  let step = 0;
  while (bytes >= 1024 && step < units.length - 1) { bytes /= 1024; step++; }
  return bytes.toFixed(step ? 1 : 0) + " " + units[step];
};
`;
  put("src/size.ts", text("readableSize"));
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  assert.equal(hook("UserPromptSubmit").code, 0);
  const send = (event, file, content) => {
    const { json } = hook(event, "Write", {
      file_path: path.join(root, file),
      content,
    });
    return JSON.stringify(json);
  };
  assert.match(
    send("PreToolUse", "src/label.ts", text("sizeLabel")),
    /Possible reuse for sizeLabel — inspect readableSize at src\/size\.ts/,
  );
  put("src/label.ts", text("sizeLabel"));
  const later = [send("PostToolUse", "src/label.ts", text("sizeLabel"))];
  const other = "export const two = 2;\n";
  later.push(send("PreToolUse", "src/two.ts", other));
  put("src/two.ts", other);
  later.push(send("PostToolUse", "src/two.ts", other));
  later.push(JSON.stringify(hook("Stop").json));
  for (const x of later) assert.doesNotMatch(x, /Possible reuse/);
  // A shell command shows it afterwards, because nothing saw its content before.
  assert.equal(hook("UserPromptSubmit").code, 0);
  put("src/text.ts", text("sizeText"));
  assert.match(
    JSON.stringify(hook("PostToolUse", "Bash", { command: "cp a b" }).json),
    /Possible reuse for sizeText/,
  );
});
test("files that the engine does not read can be written", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put(".gitignore", "tmp/\n");
  assert.equal(hook("SessionStart").code, 0);
  const send = (file) =>
    hook("PreToolUse", "Write", {
      file_path: path.resolve(root, file),
      content: "text",
    });
  for (const file of [
    "docker-compose.yml",
    ".github/workflows/ci.yml",
    "Dockerfile",
    ".gitignore",
    "docs/docs.json",
    "docs/start.mdx",
    "scripts/run.sh",
    "scripts/run.py",
    "db/001.sql",
    "src/env.d.ts",
    "tmp/scratch.ts",
    "../notes.ts",
  ]) {
    const { code, err, json } = send(file);
    assert.equal(code, 0, file + " " + err);
    assert.equal(json.hookSpecificOutput?.permissionDecision, undefined, file);
  }
  const settings = send(".code-assist/config.json");
  assert.equal(settings.code, 2);
  assert.match(settings.err, /Protected/);
});
test("deleting a provider is denied while the start of a script is unknown", (t) => {
  const { root, put, hook } = setup(t);
  const deps = { "@nestjs/common": "12.7.2", "@nestjs/core": "12.7.2" };
  put("package.json", JSON.stringify({ name: "demo", dependencies: deps }));
  put(
    "package-lock.json",
    JSON.stringify({
      lockfileVersion: 3,
      packages: Object.fromEntries(
        Object.entries(deps).map(([name, version]) => [
          "node_modules/" + name,
          { version },
        ]),
      ),
    }),
  );
  put(
    "tsconfig.json",
    '{"compilerOptions":{"experimentalDecorators":true,"emitDecoratorMetadata":true}}',
  );
  const items = (providers) => `import { Controller, Module } from '@nestjs/common'; import { PageService } from './page.service';
@Controller() export class ItemsController { constructor(private readonly page: PageService) {} }
@Module({ controllers: [ItemsController], providers: [${providers}] }) export class ItemsModule {}`;
  put(
    "src/page.service.ts",
    "import { Injectable } from '@nestjs/common'; @Injectable() export class PageService {}",
  );
  put("src/items.module.ts", items("PageService"));
  put(
    "src/main.ts",
    "import { NestFactory } from '@nestjs/core'; import { ItemsModule } from './items.module'; void NestFactory.create(ItemsModule);",
  );
  put(
    "scripts/task.ts",
    "import { NestFactory } from '@nestjs/core'; void NestFactory.create((globalThis as any).other);",
  );
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  assert.equal(hook("UserPromptSubmit").code, 0);
  const file_path = path.join(root, "src/items.module.ts");
  const edit = { file_path, old_string: "[PageService]", new_string: "[]" };
  const denied = hook("PreToolUse", "Edit", edit).json.hookSpecificOutput;
  assert.equal(denied.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason, /NEST-DI-006/);
  // The same change made by a shell command is found when the work ends.
  put("src/items.module.ts", items(""));
  assert.match(hook("Stop").err, /NEST-DI-006/);
});

test("an edit of a bundled file is not checked and does not stop the session", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put("static/vendor.js", "var a=1;".repeat(20000));
  const file_path = path.join(root, "static/vendor.js");
  for (const [tool, input] of [
    ["Edit", { file_path, old_string: "var a=1;var", new_string: "var b=1;var", replace_all: true }],
    ["Write", { file_path: path.join(root, "static/new.js"), content: "var a=1;".repeat(20000) }],
  ]) {
    const out = hook("PreToolUse", tool, input);
    assert.equal(out.code, 0, out.err);
    assert.match(out.json.hookSpecificOutput.additionalContext, /not checked/);
  }
});

test("text that does not run cannot turn the check of an edit off", (t) => {
  const { put, target, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  const bad = "export function GET(){return new Response(null)}\n";
  const long = "x".repeat(60000);
  for (const [name, content] of [
    ["NUL in a comment", bad + "// \0"],
    ["NUL in a string", bad + "const a = '\0';"],
    ["replacement character in a comment", bad + "// \uFFFD"],
    ["replacement character in a string", bad + "const a = '\uFFFD';"],
    ["long comment line", bad + "//" + long],
    ["long block comment", "/*" + long + "*/\n" + bad],
    ["long string", bad + "const a = '" + long + "';"],
    ["long template", bad + "const a = `" + long + "`;"],
    [
      "generated data after an import",
      "import a from './a';\n" + bad + "const b = [" + "1,".repeat(40000) + "];",
    ],
  ]) {
    const out = hook("PreToolUse", "Write", { file_path: target, content });
    const decision = out.json.hookSpecificOutput;
    assert.equal(decision.permissionDecision, "deny", name + out.err);
    assert.match(decision.permissionDecisionReason, /NEXT-APP-001/, name);
  }
  // The same file on disk, written by a shell command.
  assert.equal(hook("UserPromptSubmit").code, 0);
  put("app/items/route.ts", bad + "// \0" + long);
  assert.match(hook("Stop").err, /NEXT-APP-001/);
});

for (const policy of [undefined, "deny"])
test(`a package that is not checked does not block edits elsewhere${policy ? ", with a policy" : ""}`, (t) => {
  const { root, put, target, hook, run } = setup(t);
  const deep = "export const d = " + "(".repeat(20000) + "1" + ")".repeat(20000) + ";\n";
  put(".code-assist/config.json", '{"enabled":true,"documentation":false,"exclude":["gen/**"]}');
  if (policy)
    put(
      ".code-assist/policy.json",
      JSON.stringify({
        version: 1,
        rawSql: { enforce: policy, calls: ["rawExec"] },
        standards: { naming: policy, dtsContracts: policy },
      }),
    );
  put("lib/package.json", '{"name":"lib"}');
  put("lib/deep.ts", deep);
  put("gen/a.ts", "export const a = 1;\n");
  const start = hook("SessionStart");
  assert.equal(start.code, 0, start.err);
  const notes = start.json.hookSpecificOutput.additionalContext;
  assert.match(notes, /lib\/deep\.ts.*too deeply nested/);
  assert.match(notes, /1 file\(s\) are excluded in the settings: gen\/a\.ts/);
  const write = (file, content) => {
    const out = hook("PreToolUse", "Write", { file_path: path.join(root, file), content });
    assert.equal(out.code, 0, out.err);
    return out.json.hookSpecificOutput ?? {};
  };
  // The other package is still checked, in both directions.
  const bad = write("app/items/route.ts", "export function GET(){return new Response(null)}");
  assert.equal(bad.permissionDecision, "deny");
  assert.match(bad.permissionDecisionReason, /NEXT-APP-001/);
  assert.equal(fs.existsSync(target), false);
  assert.notEqual(write("app/other.ts", "export const x = 1;").permissionDecision, "deny");
  if (policy)
    assert.match(
      write("app/sql.ts", "declare function rawExec(s: string): void;\nexport class A { b() { rawExec('SELECT 1'); } }\n").permissionDecisionReason,
      /SQL/,
    );
  // An edit of the unchecked file says that it is not checked.
  assert.match(write("lib/deep.ts", deep + "//").additionalContext, /too deeply nested/);
  assert.match(write("gen/a.ts", "export {}").additionalContext, /Excluded in the settings/);
  // An edit that switches the check off is refused.
  const off = write("app/deep.ts", deep);
  assert.equal(off.permissionDecision, "deny");
  assert.match(off.permissionDecisionReason, /stops the check/);
  put("app/other.ts", "export const x = 1;\n");
  assert.equal(hook("Stop").code, 0);
  const check = (mode) => {
    const out = run(mode);
    assert.doesNotMatch(out.err, /call stack/);
    assert.ok(out.json);
  };
  check("check");
  check("analyze");
});

test("a broken manifest does not block other edits, and can be repaired", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put("fixture/package.json", '{ "name": ');
  const start = hook("SessionStart");
  assert.equal(start.code, 0, start.err);
  assert.match(
    start.json.hookSpecificOutput.additionalContext,
    /fixture Package not checked: package\.json is not valid JSON/,
  );
  const write = (file, content) => {
    const out = hook("PreToolUse", "Write", { file_path: path.join(root, file), content });
    assert.equal(out.code, 0, out.err);
    return out.json.hookSpecificOutput ?? {};
  };
  const route = "export function GET(){return new Response(null)}";
  assert.match(write("app/items/route.ts", route).permissionDecisionReason, /NEXT-APP-001/);
  assert.notEqual(write("app/other.ts", "export const x = 1;").permissionDecision, "deny");
  assert.notEqual(write("fixture/package.json", '{"name":"x"}').permissionDecision, "deny");
  const off = write("package.json", "{");
  assert.equal(off.permissionDecision, "deny");
  assert.match(off.permissionDecisionReason, /stops the check.*not valid JSON/);
  // After the repair the package is checked again.
  put("package.json", "{");
  assert.match(write("app/items/route.ts", route).additionalContext, /not checked/);
  put("package.json", JSON.stringify({ dependencies: { next: "^16" } }));
  assert.match(write("app/items/route.ts", route).permissionDecisionReason, /NEXT-APP-001/);
});

const marks = "<<<<<<< HEAD\n  a: 1\n=======\n  a: 2\n>>>>>>> other\n";
const locks = {
  "package-lock.json": '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
  "pnpm-lock.yaml":
    "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      next:\n        specifier: ^16\n        version: 16.5.2\npackages:\n  next@16.5.2:\n    resolution: {integrity: sha512-x}\nsnapshots:\n  next@16.5.2: {}\n",
  "yarn.lock": '# yarn lockfile v1\n\nnext@^16:\n  version "16.5.2"\n',
  "bun.lock":
    '{"lockfileVersion":1,"workspaces":{"":{"dependencies":{"next":"^16"}}},"packages":{"next":["next@16.5.2","",{},"x"]}}',
};
for (const [lock, good] of Object.entries(locks))
  test(`an edit or a command that spoils ${lock} does not switch the check off in silence`, (t) => {
    const { root, put, hook } = setup(t);
    put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
    fs.rmSync(path.join(root, "package-lock.json"));
    put(lock, good);
    const write = (file, content) => {
      const out = hook("PreToolUse", "Write", { file_path: path.join(root, file), content });
      assert.equal(out.code, 0, out.err);
      return out.json.hookSpecificOutput ?? {};
    };
    const route = ["app/items/route.ts", "export function GET(){return new Response(null)}"];
    assert.equal(hook("SessionStart").code, 0);
    assert.match(write(...route).permissionDecisionReason, /NEXT-APP-001/);
    // The edit is refused, for text that is no lock file and for an empty one.
    for (const text of ["{", marks + good, "{}", "[" + "1,".repeat(40000) + "1]"]) {
      const off = write(lock, text);
      assert.equal(off.permissionDecision, "deny", text);
      assert.match(off.permissionDecisionReason, /stops the check/);
    }
    assert.notEqual(write(lock, good + "\n").permissionDecision, "deny");
    // A command did it: the next hooks say so.
    assert.equal(hook("UserPromptSubmit").code, 0);
    put(lock, marks + good);
    const shell = hook("PostToolUse", "Bash", { command: "git merge" });
    assert.match(shell.json.hookSpecificOutput.additionalContext, /switched off.*cannot be read/);
    const stop = hook("Stop");
    assert.equal(stop.code, 2);
    assert.match(stop.err, /switched off/);
    assert.ok(stop.err.includes(lock));
    assert.equal(hook("Stop", undefined, {}, { stop_hook_active: true }).code, 0);
    assert.match(write(...route).additionalContext, /not checked.*cannot be read/);
    put(lock, "{}");
    assert.match(
      hook("PostToolUse", "Bash", { command: "x" }).json.hookSpecificOutput.additionalContext,
      /Not checked: No verified release binding for next/,
    );
    assert.match(write(...route).additionalContext, /Not checked: No verified release/);
    // After the repair the package is checked again.
    assert.notEqual(write(lock, good).permissionDecision, "deny");
    put(lock, good);
    assert.match(write(...route).permissionDecisionReason, /NEXT-APP-001/);
    assert.equal(hook("Stop").code, 0);
  });

test("a command that spoils an input file is reported, and the session does not end in silence", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put("tsconfig.json", "{}");
  const route = "export function GET(){return new Response(null)}";
  const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");
  const deep = "export const d = " + "(".repeat(20000) + "1" + ")".repeat(20000) + ";\n";
  assert.equal(hook("SessionStart").code, 0);
  for (const [file, text, repaired] of [
    ["package.json", "{", pkg],
    ["tsconfig.json", "{", "{}"],
    ["app/items/package.json", "{", undefined],
    ["app/items/route.ts", route + deep, undefined],
  ]) {
    assert.equal(hook("UserPromptSubmit").code, 0);
    put("app/items/route.ts", route);
    put(file, text);
    const shell = hook("PostToolUse", "Bash", { command: "x" });
    assert.match(shell.json.hookSpecificOutput.additionalContext, /switched off/, file);
    const stop = hook("Stop");
    assert.equal(stop.code, 2, file);
    assert.match(stop.err, /switched off.*not checked/i, file);
    fs.rmSync(path.join(root, "app/items/route.ts"));
    if (repaired) put(file, repaired);
    else fs.rmSync(path.join(root, file), { force: true });
    assert.equal(hook("Stop").code, 0, file);
  }
});

test("a valid manifest inside the route folder does not switch the check off", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put("lib/a.ts", "import {redirect} from 'next/navigation'; export const a = () => redirect('/');");
  const write = (file, content) =>
    hook("PreToolUse", "Write", { file_path: path.join(root, file), content }).json
      .hookSpecificOutput ?? {};
  const route = ["app/items/route.ts", "export function GET(){return new Response(null)}"];
  assert.equal(hook("SessionStart").code, 0);
  for (const text of ['{"name":"q"}', '{"name":"q","scripts":{},"dependencies":{}}']) {
    assert.doesNotMatch(write("app/package.json", text).additionalContext ?? "", /Not checked/);
    put("app/package.json", text);
    assert.match(write(...route).permissionDecisionReason, /NEXT-APP-001/);
    put(...route);
    assert.equal(hook("Stop").code, 2);
    fs.rmSync(path.join(root, route[0]));
    assert.equal(hook("Stop").code, 0);
  }
  // With a dependency it can get other releases, so it is a package. The hook
  // names what that takes away.
  const own = '{"name":"q","dependencies":{"a":"1"}}';
  assert.match(
    write("app/package.json", own).additionalContext,
    /app\/package\.json makes a package of its own that does not declare next/,
  );
  // The first file of such a package is not refused for it.
  put("src/app/package.json", own);
  assert.equal(write("src/app/x/page.tsx", "export default function P(){}").permissionDecision, undefined);
  put("tool/package.json", own);
  assert.equal(write("tool/a.ts", "import 'next/navigation';").permissionDecision, undefined);
  // A framework reads no folder of the project root itself.
  put("tool/b.ts", "export const b = 1;");
  assert.doesNotMatch(write("tool/package.json", '{"name":"tool"}').additionalContext ?? "", /Not checked/);
  // A manifest elsewhere makes a package too.
  assert.match(
    write("lib/package.json", '{"name":"lib"}').additionalContext,
    /lib\/package\.json makes a package of its own that does not declare next/,
  );
  put("lib/package.json", '{"name":"lib"}');
  assert.match(
    hook("PostToolUse", "Bash", { command: "x" }).json.hookSpecificOutput.additionalContext,
    /Not checked: lib\/package\.json makes a package/,
  );
});

test("a release behind a pnpm catalog blocks like a plain one", (t) => {
  const { root, put, hook, target } = setup(t);
  fs.rmSync(path.join(root, "package-lock.json"));
  put("package.json", JSON.stringify({ dependencies: { next: "catalog:" } }));
  put(
    "pnpm-lock.yaml",
    `lockfileVersion: '9.0'
catalogs:
  default:
    next: {specifier: ^16.5.0, version: 16.5.2}
importers:
  .:
    dependencies:
      next: {specifier: 'catalog:', version: 16.5.2}
packages:
  next@16.5.2: {}
snapshots:
  next@16.5.2: {}
`,
  );
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  assert.equal(hook("SessionStart").code, 0);
  const content = "export function GET(){return new Response(null)}";
  assert.match(
    hook("PreToolUse", "Write", { file_path: target, content }).json.hookSpecificOutput
      .permissionDecisionReason,
    /NEXT-APP-001/,
  );
});

test("a session record larger than a source file can be read again", (t) => {
  const { root } = setup(t);
  const { state } = require("../.build/workspace");
  const store = state(root, "large");
  store.set("baseline", { text: "x".repeat(17 * 1024 * 1024) });
  assert.equal(store.get("baseline").text.length, 17 * 1024 * 1024);
});

test("a changed version range is allowed before the lock file follows, with a note", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  const next = (range) => JSON.stringify({ dependencies: { next: range } });
  const write = (file, content) =>
    hook("PreToolUse", "Write", { file_path: path.join(root, file), content }).json
      .hookSpecificOutput ?? {};
  assert.equal(hook("SessionStart").code, 0);
  const out = write("package.json", next("^16.6.0"));
  assert.notEqual(out.permissionDecision, "deny");
  assert.match(out.additionalContext, /Not checked: No verified release binding for next/);
  put("package.json", next("^16.6.0"));
  assert.match(write("app/x.ts", "export {};").additionalContext, /Not checked/);
  assert.equal(hook("Stop").code, 0);
  // Without the dependency there is nothing to check.
  assert.doesNotMatch(write("package.json", "{}").additionalContext ?? "", /Not checked/);
});

test("a page is checked as advice when the framework settings cannot be read", (t) => {
  const { root, put, hook } = setup(t);
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put("next.config.mjs", 'import wrap from "some-plugin";\nexport default wrap({ output: "standalone" });\n');
  assert.equal(hook("SessionStart").code, 0);
  const out = hook("PreToolUse", "Write", {
    file_path: path.join(root, "app/zz/page.tsx"),
    content: 'import React from "react";\nexport default function P(){const [a]=React.useState(1);return <p>{a}</p>}\n',
  }).json.hookSpecificOutput;
  assert.notEqual(out.permissionDecision, "deny");
  assert.match(out.additionalContext, /Advisory NEXT-RSC-001.*assumes the default pageExtensions/);
});
