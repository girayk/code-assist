const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseRevisionIndex,
  selectRevision,
} = require("../.build/registry/revision-index");
const pre = (n) => "1.0.0-pre." + n;
const commit = "a".repeat(40);
function entry(name, n, min = n) {
  const id = "npm/" + name + "/v1";
  return {
    id,
    path: id,
    name,
    dependency: name,
    line: "v1",
    ecosystem: "npm",
    version: "1.2.3",
    requires: { peer: "3.0.0" },
    releases: [],
    releaseRequires: {},
    documents: [],
    pathExtensions: [],
    commit,
    packVersion: "1.0." + n,
    packFormat: 1,
    minEngineVersion: pre(min),
    files: { [id + "/pack.json"]: "a".repeat(64) },
  };
}
const a1 = entry("a", 1),
  a2 = entry("a", 2),
  b2 = entry("b", 2, 1);
const index = (...packs) =>
  parseRevisionIndex({
    indexFormat: 2,
    release: "catalog-2026.12.31.1",
    commit,
    packs,
  });
test("filter format and engine before comparing pack SemVer", () => {
  const { packs } = index(a2, a1, b2);
  const choose = (dep, engine) =>
    selectRevision(
      packs.filter((p) => p.dependency === dep),
      { [dep]: "1.2.3", peer: "3.0.0" },
      engine,
      1,
    )?.packVersion;
  assert.equal(choose("a", pre(1)), a1.packVersion);
  assert.equal(choose("a", pre(2)), a2.packVersion);
  assert.equal(choose("b", pre(1)), b2.packVersion);
  assert.equal(
    selectRevision([{ ...a1, packFormat: 2 }], { a: "1.2.3" }, pre(1), 1),
    undefined,
  );
  assert.equal(selectRevision([a1], { a: "^1" }, pre(1), 1), undefined);
});
test("rank primary and release companions above a newer pack", () => {
  const older = {
    ...a1,
    releases: ["1.2.2"],
    releaseRequires: { "1.2.2": { peer: "3.0.0" } },
  };
  const newer = { ...a2, requires: { peer: "4.0.0" } };
  for (const a of ["1.2.3", "1.2.2"])
    assert.equal(
      selectRevision([newer, older], { a, peer: "3.0.0" }, pre(2), 1),
      older,
    );
});
test("reject mutable identities, unsafe paths, malformed versions and metadata", () => {
  assert.throws(() => index(a1, { ...a1, commit: "b".repeat(40) }));
  for (const delta of [
    { path: "../a" },
    { files: { "else/pack.json": "b".repeat(64) } },
    { packFormat: 0 },
    { packVersion: "v1.0" },
    { minEngineVersion: "*" },
    { requires: { peer: "^1" } },
    { unknown: true },
  ])
    assert.throws(() => index({ ...a1, ...delta }));
});
