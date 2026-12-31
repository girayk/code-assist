const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const yaml = require("yaml");
test("required engine pipelines use the identical frozen packs commit", () => {
  for (const pipeline of ["ci", "release", "framework-suites"]) {
    const jobs = yaml.parse(
      fs.readFileSync(".github/workflows/" + pipeline + ".yml", "utf8"),
    ).jobs;
    const sources = Object.values(jobs)
      .flatMap((j) => j.steps ?? [])
      .filter((s) => s.with?.repository === "girayk/code-assist-packs");
    assert.ok(sources.length);
    for (const s of sources) {
      assert.match(s.with.ref, /^[a-f0-9]{40}$/);
      assert.equal(s.with.ref, require("../scripts/bootstrap.json").commit);
    }
  }
});
test("reader capability has a distinct consistent version", () => {
  const v = require("../package.json").version;
  assert.ok(require("semver").gt(v, "1.0.0-pre.3"));
  for (const actual of [
    require("../package-lock.json").version,
    require("../package-lock.json").packages[""].version,
    require("../plugins/claude/.claude-plugin/plugin.json").version,
    require("../.claude-plugin/marketplace.json").plugins.find(
      (p) => p.name === "code-assist",
    ).version,
    require("../.build/registry/revision-lock").engineVersion,
  ])
    assert.equal(actual, v);
});
