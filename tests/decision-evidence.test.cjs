const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  files,
  packs,
  report,
  rules,
  nestFeatureExamples,
  packSelectorExamples,
} = require("./decision-fixture.cjs");
const {
  readEvidenceTable,
  readPackEvidence,
} = require("./decision-evidence-fixture.cjs");

// Research is a test oracle only. The installed plugin reads its own packs.
test("every rule has evidence that agrees with its decision and an aligned witness", () => {
  // The first reviews cover the rules that a pack does not document itself.
  const reviewed = new Map();
  for (const file of [
    "v1-evidence",
    "v1-core-review",
    "v1-next-review",
    "v1-integration-review",
  ])
    readEvidenceTable("docs/research/" + file + ".md", reviewed);
  const deployed = new Set(packs.flatMap(rules).map((r) => r.id));
  assert.deepEqual(
    [...reviewed.keys()].filter((id) => !deployed.has(id)),
    [],
  );
  for (const pack of packs) {
    const evidence = readPackEvidence(pack);
    assert.deepEqual(
      [...evidence.keys()].filter((id) => !deployed.has(id)),
      [],
      pack.name,
    );
    for (const rule of rules(pack)) {
      const advice = !!rule.advisory;
      if (evidence.has(rule.id)) {
        const decision = evidence.get(rule.id);
        assert.ok(decision, "The evidence states no decision for " + rule.id);
        assert.equal(decision, advice ? "advisory" : "blocking", rule.id);
      } else assert.ok(reviewed.has(rule.id), "No evidence for " + rule.id);
      // The first reviews must not contradict the pack either.
      if (reviewed.has(rule.id))
        assert.equal(reviewed.get(rule.id) === "Hold", advice, rule.id);
      const found = report.findings.filter((f) => f.rule === rule.id);
      assert.ok(found.length, rule.id);
      assert.ok(
        found.every((f) => !!f.advisory === advice),
        rule.id,
      );
    }
  }
});

if (files["mikro-orm-repositories.ts"])
  test("MikroORM repository witnesses distinguish matching, mismatched, and opaque registrations", () => {
    const rule = "NEST-MIKRO-002";
    const file = "mikro-orm-repositories.ts";
    assert.deepEqual(
      report.evaluations
        .filter((result) => result.rule === rule && result.file === file)
        .map((result) => result.outcome)
        .sort(),
      ["pass", "unknown", "violation"],
    );
    const findings = report.findings.filter(
      (finding) => finding.rule === rule && finding.file === file,
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /context: archive.*in CatalogModule/);
    assert.ok(!findings[0].advisory);
  });

for (const { rule, file, missing } of nestFeatureExamples) {
  test(rule + " distinguishes visible, missing, and unresolved registrations", () => {
    const evaluations = report.evaluations.filter(
      (result) => result.rule === rule && result.file === file,
    );
    assert.deepEqual(
      evaluations.sort((a, b) => a.line - b.line).map((result) => result.outcome),
      ["pass", "violation", "unknown"],
    );
    const findings = report.findings.filter(
      (finding) => finding.rule === rule && finding.file === file,
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].advisory, true);
    assert.match(findings[0].message, missing);
  });
}

for (const [rule, file] of [
  ["TQ-QUERY-001", "tanstack-query-options.ts"],
  ["TQ-QUERY-002", "tanstack-query-provider.tsx"],
  ["TQ-ROUTER-001", "tanstack-router-path.ts"],
  ["TQ-ROUTER-002", "tanstack-router-id.ts"],
  ["TQ-ROUTER-003", "tanstack-router-path-or-id.ts"],
]) {
  if (!Object.hasOwn(files, file)) continue;
  test(
    rule + " distinguishes a violation, a valid neighbor, and an opaque input",
    () => {
      const outcomes = report.evaluations
        .filter((result) => result.rule === rule && result.file === file)
        .sort((a, b) => a.line - b.line)
        .map((result) => result.outcome);
      assert.deepEqual(outcomes, ["violation", "pass", "unknown"]);
      const findings = report.findings.filter(
        (finding) => finding.rule === rule && finding.file === file,
      );
      assert.equal(findings.length, 1);
      assert.equal(!!findings[0].advisory, rule === "TQ-ROUTER-003");
    },
  );
}

for (const { rule, prohibit, examples } of packSelectorExamples) {
  test(rule.id + " checks three synthetic selector examples", () => {
    const expected = prohibit
      ? ["violation", undefined, undefined]
      : ["violation", "pass", "unknown"];
    for (const [i, { file }] of examples.entries()) {
      const evaluations = report.evaluations.filter(
        (result) => result.file === file && result.rule === rule.id,
      );
      assert.deepEqual(
        evaluations.map((result) => result.outcome),
        expected[i] ? [expected[i]] : [],
        file,
      );
      const findings = report.findings.filter(
        (finding) => finding.file === file && finding.rule === rule.id,
      );
      assert.equal(findings.length, i === 0 ? 1 : 0, file);
      if (i === 0) assert.equal(!!findings[0].advisory, !!rule.advisory, file);
    }
  });
}
