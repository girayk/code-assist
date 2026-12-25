const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../../.build/engine");
const { loadPacks } = require("../../.build/pack");
const packs = loadPacks(path.resolve(__dirname, "../../packs"));
const alternate = process.env.CODE_ASSIST_NEST_126 === "1";
const next = process.env.CODE_ASSIST_NEXT_FIXTURE;
// These rules only warn on the older Next.js releases.
const warns = new Set(["NEXT-EXPORT-001", "NEXT-IMAGE-001"]);
if (next) assert.ok(!alternate && ["15", "16"].includes(next));
const root = next
  ? path.resolve(__dirname, "../next" + next)
  : alternate
    ? path.resolve(__dirname, "../nest126")
    : __dirname;
const fixtureRequire = require("node:module").createRequire(
  path.join(root, "package.json"),
);
const manifest = fixtureRequire("./package.json");
const lock = fixtureRequire("./package-lock.json");
for (const [dep, expected] of Object.entries(manifest.dependencies)) {
  const name = "node_modules/" + dep;
  assert.equal(lock.packages[name].version, expected, dep);
  assert.equal(
    fixtureRequire("./" + name + "/package.json").version,
    expected,
    dep,
  );
}
function assess(files, expected, command) {
  const pkg = {
    "package.json": JSON.stringify({
      ...manifest,
      scripts: { build: command },
    }),
    "package-lock.json": JSON.stringify(lock),
  };
  const report = analyze({ ...pkg, ...files }, packs, {
    required: next
      ? ["nextjs"]
      : alternate
        ? ["nestjs"]
        : ["nestjs", "nest-microservices", "nextjs"],
  });
  assert.deepEqual(
    report.findings.map((f) => f.rule).sort(),
    [...expected].sort(),
    JSON.stringify(report.findings),
  );
  if (next) {
    const version = manifest.dependencies.next;
    assert.ok(
      report.bindings.some((b) => b.pack === "nextjs" && b.version === version),
    );
    for (const finding of report.findings) {
      assert.equal(finding.version, version);
      assert.equal(!!finding.advisory, warns.has(finding.rule), finding.rule);
    }
  }
  const changes = compare(analyze(pkg, packs), report);
  assert.deepEqual(
    [...changes.added, ...changes.advisory].map((x) => x.rule).sort(),
    [...expected].sort(),
  );
  assert.ok(changes.added.every((x) => !x.advisory));
  assert.ok(changes.advisory.every((x) => x.advisory));
  const unchanged = compare(report, report);
  assert.deepEqual(unchanged.added, []);
  assert.deepEqual(unchanged.advisory, []);
  return report;
}
function temporary(prefix) {
  const base = path.join(root, ".build");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix + "-"));
  return {
    dir,
    write(files) {
      for (const [name, source] of Object.entries(files)) {
        const dest = path.join(dir, name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, source);
      }
    },
    close() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
module.exports = { assess, temporary, manifest, fixtureRequire };
