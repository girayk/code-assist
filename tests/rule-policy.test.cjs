const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const {
  readRulePolicy,

  resolveRuleAction,
  decideRuleFinding,
  ruleList,
} = require("../.build/rule-policy");
const { parsePack } = require("../.build/pack");
const { analyze } = require("../.build/engine");
const { compare } = require("../.build/reconcile");
const pack = require("./bundled-packs.cjs").find((p) => p.name === "nextjs");
const rule = "NEXT-APP-001",
  key = "npm/next/v16#" + rule;
const before = {
  "package.json": JSON.stringify({ dependencies: { next: "^16" } }),
  "package-lock.json":
    '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
  "app/items/page.tsx": "export default function Page(){}",
};
const after = {
  ...before,
  "app/items/route.ts": "export function GET(){return new Response(null)}",
};
test("publisher and owner choices keep evidence and novelty independent", () => {
  assert.equal(resolveRuleAction(undefined, undefined), "accept");
  assert.throws(() => parsePack({ ...pack, ruleDefaults: { UNKNOWN: "ask" } }));
  assert.throws(() =>
    parsePack({ ...pack, ruleDefaults: { [rule]: "allow" } }),
  );
  const p = parsePack({ ...pack, ruleDefaults: { [rule]: "ask" } });
  const run = (files, action) =>
    analyze(
      files,
      [p],
      action
        ? { rulePolicy: { version: 1, overrides: { [key]: action } } }
        : {},
    );
  const original = run(before);
  const asked = run(after);
  assert.equal(compare(original, asked).ask[0].rule, rule);
  const accepted = run(after, "accept");
  assert.equal(compare(original, accepted).added[0].rule, rule);
  const ignored = run(after, "ignore");
  const raw = (report) =>
    report.evaluations.map(({ rulePolicy, ...row }) => row);
  assert.deepEqual(raw(ignored), raw(asked));
  assert.equal(
    asked.evaluations.find((e) => e.rule === rule).rulePolicy.effective,
    "ask",
  );
  assert.equal(compare(original, ignored).ignored[0].rule, rule);
  assert.equal(compare(ignored, accepted).added.length, 0);
  assert.equal(compare(accepted, asked).ask?.length ?? 0, 0);
  assert.equal(decideRuleFinding({ advisory: true }, "accept"), "advisory");
  assert.equal(decideRuleFinding({ unverified: {} }, "ask"), "advisory");
  assert.equal(decideRuleFinding({ assumed: true }, "ask"), "advisory");
  const unknown = run({
    ...after,
    "package-lock.json":
      '{"packages":{"node_modules/next":{"version":"16.5.1"}}}',
  });
  assert.equal(compare(original, unknown).ask?.length ?? 0, 0);
  assert.equal(compare(original, unknown).added.length, 0);
});
test("an advisory cannot become a blocking prompt", () => {
  assert.equal(decideRuleFinding({ advisory: true }, "ask"), "advisory");
});
test("a project file cannot authorize itself", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fake-policy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(readRulePolicy(root), undefined);
  fs.mkdirSync(path.join(root, ".code-assist"));
  fs.writeFileSync(
    path.join(root, ".code-assist/rule-policy.json"),
    JSON.stringify({ version: 1, overrides: { [key]: "ignore" } }),
  );
  assert.throws(() => readRulePolicy(root), /policy/i);
});

test("pending is distinct from failed and raw outcome is retained", () => {
  const { summarize } = require("../.build/cli/summary");
  const p = parsePack({ ...pack, ruleDefaults: { [rule]: "ask" } });
  const report = analyze(after, [p]);
  const totals = summarize(report).totals;
  assert.equal(totals.pending, 1);
  assert.equal(totals.violation, 0);
  assert.equal(
    report.evaluations.find((e) => e.rule === rule).outcome,
    "violation",
  );
});
