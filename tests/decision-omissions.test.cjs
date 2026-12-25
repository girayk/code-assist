const { test } = require("node:test");
const assert = require("node:assert/strict");
const { files, packs, analyze, rules } = require("./decision-fixture.cjs");
const { CheckPlan } = require("../.build/coverage");
const participants = require("../.build/participants");

// Simulate a silent evaluator failure through the real analysis path. The
// inventory, not the evaluator's trace, determines which IDs must be tested.
test("dropping one terminal result for each packaged rule fails its analysis", (t) => {
  const emit = CheckPlan.prototype.result;
  let target, dropped;
  t.mock.method(
    CheckPlan.prototype,
    "result",
    function (candidate, rule, ...rest) {
      if (rule.id === target && !dropped) {
        dropped = JSON.stringify([rule.id, candidate]);
        return;
      }
      return emit.call(this, candidate, rule, ...rest);
    },
  );
  let total = 0;
  for (const pack of packs)
    for (const rule of rules(pack)) {
      target = rule.id;
      dropped = undefined;
      assert.throws(
        () => analyze(files, [pack]),
        (error) =>
          !!dropped && error.message === "Missing check result " + dropped,
        pack.name + " " + target,
      );
      total++;
    }
  t.diagnostic("Missing results rejected for " + total + " packaged rules");
});

test("a skipped participant collector cannot certify its own bootstrap scan", (t) => {
  const pack = packs.find((x) => x.name === "nest-bullmq");
  t.mock.method(participants, "participants", () => {});
  assert.throws(
    () => analyze(files, [pack]),
    /Missing check result.*participant boot/,
  );
});

test("a missing selector plan cannot appear as an empty result", (t) => {
  const pack = packs.find((x) => x.name === "nest-jwt");
  t.mock.method(require("../.build/sites"), "planSelectorSites", () => []);
  assert.throws(
    () => analyze(files, [pack]),
    /Missing check plan for NEST-JWT-001/,
  );
});
