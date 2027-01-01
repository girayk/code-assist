const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { challenge, claim, profile } = require("../.build/managed-rules");
const consume = (dir, e, scope) => claim(dir, e)?.(scope) ?? false;
const event = {
  tool_name: "Write",
  session_id: "s",
  tool_use_id: "t",
  permission_mode: "default",
  tool_input: { file_path: "/project/a.ts", content: "x" },
};
const spec = {
  root: "/project",
  revision: "lock-and-policy",
  before: "one",
  after: "two",
  findings: ["A"],
};
test("managed profile denies alternate writers without prompting every command", () => {
  const p = profile("/project");
  assert.equal(p.allowManagedHooksOnly, true);
  assert.equal(p.allowManagedMcpServersOnly, true);
  assert.equal(p.sandbox.allowUnsandboxedCommands, false);
  assert.equal(p.sandbox.failIfUnavailable, true);
  assert.ok(p.sandbox.filesystem.denyWrite.includes("/project/.code-assist"));
  assert.equal(
    p.pluginConfigs["cc-plugin-sec-default@builtin"].options
      .allowManagedModsOnly,
    true,
  );
  assert.equal(p.hooks.PreToolUse[0].hooks[0].onFailure, "block");
  assert.equal(p.hooks.PermissionRequest, undefined);
  assert.ok(!p.permissions.ask?.includes("Bash"));
});
test("one tool approval is bound to the exact view, evidence, project, session, input and revision", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "managed-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  for (const [i, patch] of [
    { sequence: 1 },
    { revision: "other" },
    { root: "other" },
    { before: "different" },
    { after: "different" },
    { findings: ["B"] },
  ].entries()) {
    const e = { ...event, tool_use_id: "t" + i };
    assert.ok(challenge(dir, e, spec));
    assert.equal(consume(dir, e, { ...spec, ...patch }), false);
    assert.equal(consume(dir, e, spec), false);
  }
  assert.equal(
    challenge(dir, { ...event, permission_mode: "bypassPermissions" }, spec),
    false,
  );
  assert.ok(challenge(dir, event, spec));
  assert.equal(challenge(dir, event, spec), false);
  assert.equal(consume(dir, { ...event, session_id: "other" }, spec), false);
  assert.ok(consume(dir, event, spec));
  assert.equal(consume(dir, event, spec), false);
  assert.equal(challenge(dir, event, spec), false);
  const other = { ...event, tool_use_id: "new" };
  assert.ok(challenge(dir, other, spec));
  assert.equal(consume(dir, { ...other, tool_input: {} }, spec), false);
  const expired = { ...event, tool_use_id: "expired" };
  assert.ok(challenge(dir, expired, spec, 1));
  assert.equal(consume(dir, expired, spec), false);
});
test("simultaneous consumers cannot reuse a manual transition", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "managed-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  assert.ok(challenge(dir, event, spec));
  const run = require("node:util").promisify(require("node:child_process").execFile);
  const attempt = () => run(process.execPath, ["-e",
    "const [dir,e,s]=JSON.parse(process.argv[1]); console.log(require('./.build/managed-rules').claim(dir,e)?.(s) ?? false)",
    JSON.stringify([dir, event, spec])]);
  const results = await Promise.all([attempt(), attempt()]);
  assert.deepEqual(results.map(r => r.stdout.trim()).sort(), ["false", "true"]);
});

test("abandoned verification retires the request even when the old lock returns", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "managed-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  assert.ok(challenge(dir, event, spec));
  const verify = claim(dir, event);
  assert.equal(claim(dir, event), undefined);
  assert.equal(verify({...spec, revision:"changed"}), false);
  assert.equal(verify(spec), false);
});
