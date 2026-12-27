const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  files,
  packs,
  report,
  analyze,
  findingKey,
  rules,
} = require("./decision-fixture.cjs");
const { readPackEvidence } = require("./decision-evidence-fixture.cjs");
const { packLocation } = require("../.build/pack");
const dir = "docs/research/framework-inventory/";
const described = new Set();
const assessments = new Map();
for (const [name, expected] of [
  ["nestjs", [38, 0, 0]],
  ["nextjs", [39, 0, 0]],
  ["nestjs-integrations", [19, 0, 0]],
]) {
  const rows = fs
    .readFileSync(dir + name + "-coverage.md", "utf8")
    .split("\n")
    .filter((l) => l.startsWith("| ["))
    .map((l) =>
      l
        .split("|")
        .slice(1, -1)
        .map((x) => x.trim()),
    );
  assessments.set(name, rows);
  for (const [_, level, pack] of rows)
    for (const id of level.split(" ").slice(1))
      described.add(pack.slice(1, pack.indexOf("]")) + "/" + id);
  test(
    name +
      " coverage has an exact source and live witness for every credited feature",
    () => {
      const inventory = JSON.parse(
        fs.readFileSync(dir + name + ".json"),
      ).features;
      assert.deepEqual(
        rows.map((x) => x[0]),
        Object.entries(inventory).map(
          ([key, v]) => "[" + key + "](" + v.source + ")",
        ),
      );
      assert.deepEqual(
        ["Rule", "Map", "Open"].map(
          (t) => rows.filter((r) => r[1].split(" ")[0] === t).length,
        ),
        expected,
      );
      for (const [link, level, pack, witness, subset, gap] of rows) {
        const key = link.slice(1, link.indexOf("]"));
        const [tier, ...ids] = level.split(" ");
        assert.ok(subset && gap);
        if (tier === "Open") {
          assert.equal(pack, "—");
          assert.equal(witness, "-");
          continue;
        }
        const p = packs.find(
          (p) =>
            pack ===
            "[" +
            p.name +
            "](https://github.com/girayk/code-assist-packs/blob/main/" +
            packLocation(p) +
            "/pack.json)",
        );
        assert.ok(p, pack);
        assert.equal(ids.length > 0, tier === "Rule");
        for (const id of ids) {
          assert.ok(
            rules(p).some((r) => r.id === id),
            id,
          );
          assert.ok(
            report.findings.some((f) => f.pack === p.name && f.rule === id),
            id,
          );
        }
        const [kind, k] = witness.split(":");
        const hits = report.map.filter((m) => m.pack === p.name);
        if (kind === "binding")
          assert.ok(
            report.bindings.some(
              (b) => b.pack === p.name && b.version === p.version,
            ),
          );
        else if (kind === "selector")
          assert.ok(
            hits.some(
              (x) =>
                x.kind === "feature" &&
                x.key === key &&
                p.selectors.some(
                  (s) => s.feature === key && s.kind === x.status,
                ),
            ),
            link,
          );
        else
          assert.ok(
            hits.some((x) => x.kind === kind && (!k || x.key === k)),
            link,
          );
      }
    },
  );
}
test("framework inventories and pack evidence cover every deployed rule and preserve file facts", () => {
  const documented = new Set(described);
  for (const pack of packs)
    for (const id of readPackEvidence(pack).keys())
      documented.add(pack.name + "/" + id);
  assert.deepEqual(
    [...documented].sort(),
    packs.flatMap((p) => rules(p).map((r) => p.name + "/" + r.id)).sort(),
  );
  assert.ok(!report.unknown.some((x) => x.reason.startsWith("Syntax error")));
  const entry = (role) =>
    report.map.find(
      (x) =>
        x.kind === "entry" && x.key === role && x.file !== "app/(.)q/page.tsx",
    ).facts;
  assert.ok(entry("page").exports.includes("generateStaticParams"));
  assert.ok(entry("routeHandler").exports.includes("runtime"));
  assert.ok(
    report.map.some(
      (x) =>
        x.key === "pagesPage" &&
        x.file === "pages/[slug].tsx" &&
        x.facts.exports.includes("getStaticPaths"),
    ),
  );
  assert.deepEqual(entry("layout").markers, ["(.)"]);
  assert.deepEqual(entry("fallback").slots, ["@slot"]);
  assert.deepEqual(entry("page").groups, ["(a)"]);
});
test("remaining list and optional handoff counts match every independent inventory", () => {
  const handoff = fs.existsSync("docs/HANDOFF.md")
    ? fs.readFileSync("docs/HANDOFF.md", "utf8")
    : undefined;
  const inventory = fs.readFileSync(dir + "README.md", "utf8");
  const link = handoff?.match(
    /\[remaining work\]\((research\/[a-z-]+\.md)#remaining-work\)/,
  );
  if (handoff) assert.ok(link, "Link the remaining evidence gaps in the checkpoint");
  const current = fs
    .readFileSync("docs/" + (link ? link[1] : "research/framework-pass.md"), "utf8")
    .split("## Remaining work")[1];
  const entries = current
    .split("\n")
    .filter((line) => line.startsWith("| ["))
    .map((line) => line.split("|"));
  let count = 0,
    mapped = 0;
  for (const [name, rows] of assessments) {
    const expected = rows
      .filter((x) => x[1] === "Map")
      .map((x) => x[0].slice(1, x[0].indexOf("]")))
      .sort();
    const actual = entries
      .filter((x) =>
        x[1].includes("framework-inventory/" + name + "-coverage.md)"),
      )
      .flatMap((x) => x[2].trim().split(", "))
      .sort();
    assert.deepEqual(actual, expected, name);
    const total = rows.length;
    const checked = rows.filter((x) => x[1].startsWith("Rule ")).length;
    assert.ok(
      inventory.includes(
        "](" +
          name +
          "-coverage.md) | " +
          total +
          " | " +
          checked +
          " | " +
          expected.length +
          " | " +
          (total - checked - expected.length) +
          " |",
      ),
    );
    count += checked;
    mapped += expected.length;
  }
  if (handoff) {
    assert.ok(
      handoff.includes(
        described.size +
          " rules across " +
          count +
          " descriptions." +
          (mapped
            ? " The other " + mapped
            : " All " + count + " have a violating example."),
      ),
    );
  }
});

test("every packaged rule has a planned violating example and an empty-input receipt", () => {
  const empty = analyze(
    Object.fromEntries(
      Object.entries(files).filter(
        ([k]) => k === "package.json" || k === "package-lock.json",
      ),
    ),
    packs,
  );
  for (const pack of packs)
    for (const { id } of rules(pack)) {
      const find = (r) =>
        r.coverage.find((x) => x.scope === "#" + pack.name && x.rule === id);
      const witness = report.findings.find(
        (x) => x.pack === pack.name && x.rule === id,
      );
      assert.ok(witness, id);
      const receipt = report.coverage.find(
        (x) => x.scope === witness.consumer + "#" + pack.name && x.rule === id,
      );
      const matches = report.evaluations.filter(
        (x) => x.scope === receipt?.scope && x.rule === id,
      );
      assert.ok(receipt?.planned > 0, id);
      assert.equal(receipt.planned, receipt.count, id);
      assert.equal(receipt.count, matches.length, id);
      assert.ok(
        matches.some((x) => x.outcome === "violation"),
        id,
      );

      const baseline = find(empty);
      assert.ok(baseline && baseline.planned === baseline.count, id);
    }
});

test("adding a leading comment preserves every fixture finding and its multiplicity", () => {
  const shifted = analyze(
    Object.fromEntries(
      Object.entries(files).map(([file, content]) => [
        file,
        /\.[cm]?[jt]sx?$/.test(file) ? "// offset only\n" + content : content,
      ]),
    ),
    packs,
  );
  const keys = (r) => r.findings.map(findingKey).sort();
  assert.deepEqual(keys(shifted), keys(report));
});
