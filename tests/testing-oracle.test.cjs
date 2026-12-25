const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const pack = loadPacks("packs").find((item) => item.name === "nextjs");
const files = (vitestRequest, vitestLock) => ({
  "package.json": JSON.stringify({
    dependencies: { next: pack.version },
    devDependencies: { vitest: vitestRequest },
    scripts: { test: "vitest run" },
  }),
  "package-lock.json": JSON.stringify({
    packages: {
      "node_modules/next": { version: pack.version },
      ...(vitestLock ? { "node_modules/vitest": { version: vitestLock } } : {}),
    },
  }),
});
const testing = (report) =>
  report.map.filter(
    (entry) => entry.kind === "feature" && entry.key === "testing",
  );

test("Vitest script and matching lock evidence report the test runner", () => {
  const report = analyze(files("^3.2.0", "3.2.4"), [pack]);
  assert.deepEqual(
    testing(report).map(({ status, detail, facts }) => ({
      status,
      detail,
      facts,
    })),
    [
      {
        status: "script",
        detail: "vitest",
        facts: { mode: "run", declaredRunner: true },
      },
      { status: "dependency", detail: "vitest", facts: { version: "3.2.4" } },
    ],
  );
});

test("a Vitest script without matching package resolution is not declared evidence", () => {
  const report = analyze(files("^4.0.0", "3.2.4"), [pack]);
  assert.deepEqual(
    testing(report).map(({ status, facts }) => ({ status, facts })),
    [{ status: "script", facts: { mode: "run" } }],
  );
});
