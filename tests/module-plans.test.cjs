const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const evaluation = require("../.build/coverage");

const next = loadPacks("packs").find((x) => x.name === "nextjs");
function inspect(files, extra = {}) {
  const deps = {
    [next.dependency]: next.version,
    ...next.requires,
    ...extra.dependencies,
  };
  const pkg = {
    dependencies: deps,
    ...extra.package,
  };
  return analyze(
    {
      "package.json": JSON.stringify(pkg),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(deps).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      ...files,
    },
    [next],
  );
}

test("module and boundary plans record terminal results for discovered exports", () => {
  const report = inspect({
    "app/page.tsx": '"use client"; export const metadata = { title: "x" };',
  });
  for (const rule of ["NEXT-CLIENT-001", "NEXT-ACTION-001"]) {
    const row = report.coverage.find((x) => x.rule === rule);
    assert.ok(row);
    assert.equal(row.count, row.planned);
    assert.ok(row.planned > 0);
  }
  assert.ok(
    report.findings.some((finding) => finding.rule === "NEXT-CLIENT-001"),
  );
});

test("manifest minimum checks are planned before dependency resolution", () => {
  const report = inspect(
    { "app/page.tsx": "export default function Page(){return null}" },
    { dependencies: { typescript: "5.0.4" } },
  );
  const row = report.coverage.find((x) => x.rule === "NEXT-MIG-001");
  assert.ok(row);
  assert.equal(row.count, row.planned);
  assert.ok(report.findings.some((finding) => finding.rule === "NEXT-MIG-001"));

  const zero = inspect({
    "app/page.js": "export default function Page(){return null}",
  });
  assert.ok(
    zero.coverage.some(
      (x) => x.rule === "NEXT-MIG-001" && x.count === 0 && x.planned === 0,
    ),
  );
});

test("analysis rejects a skipped boundary evaluator in the real pipeline", (t) => {
  const execute = evaluation.evaluateCandidates;
  t.mock.method(evaluation, "evaluateCandidates", (candidates) =>
    candidates.length === 2
      ? execute(candidates.slice(0, -1))
      : execute(candidates),
  );
  assert.throws(
    () =>
      inspect({ "app/page.tsx": '"use client"; export const metadata = 1;' }),
    /Missing check result.*NEXT-CLIENT-001/,
  );
});
