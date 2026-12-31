const { loadPackEntries } = require("../.build/pack");
const { renderGuide, renderTopicGuides } = require("../.build/guide");
const { hash } = require("../.build/model");
const fs = require("node:fs");
const path = require("node:path");

// Compiled modules that load the engine bundle at run time find it here in tests.
fs.writeFileSync(".build/engine.cjs", 'module.exports = require("./engine.js");\n');

if (require("./bootstrap.cjs")("packs") !== require("./bootstrap.json").sha256)
  throw Error("Offline seed changed. Check out the packs commit in scripts/bootstrap.json.");

const targetDir = "plugins/claude";
const distDir = path.join(targetDir, "dist");
const stagedPacks = path.join(targetDir, "packs");
fs.rmSync(stagedPacks, { recursive: true, force: true });

// `packs/` can hold the whole catalog. The plugin ships only the listed packs.
const shipped = require("./bundled-packs.json");
const entries = loadPackEntries("packs").filter(({ dir }) => shipped.includes(dir));
const missing = shipped.filter((dir) => !entries.some((entry) => entry.dir === dir));
if (missing.length)
  throw Error("Bundled packs missing in packs/: " + missing.join(", "));

const manifest = {};
for (const { pack, dir, files } of entries) {
  const name = pack.name;
  const text = renderGuide(pack);
  fs.writeFileSync(path.join(distDir, name + ".md"), text);
  const topicGuides = renderTopicGuides(pack);
  const topicNames = Object.keys(topicGuides).sort();
  const topicDir = path.join(distDir, name);
  fs.rmSync(topicDir, { recursive: true, force: true });
  if (topicNames.length) {
    fs.mkdirSync(topicDir, { recursive: true });
    for (const topic of topicNames)
      fs.writeFileSync(path.join(topicDir, topic + ".md"), topicGuides[topic]);
  }
  for (const rel of files) {
    const dest = path.join(stagedPacks, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join("packs", rel), dest);
  }
  manifest[name] = {
    path: dir,
    dependency: pack.dependency,
    version: pack.version,
    files,
    pack: hash(JSON.stringify(pack)),
    doc: hash(text),
    ...(topicNames.length ? { topicDocs: topicNames } : {}),
  };
}
fs.writeFileSync(path.join(distDir, "integrity.json"), JSON.stringify(manifest));

for (const license of [
  "typescript/LICENSE.txt",
  "typescript/ThirdPartyNoticeText.txt",
  "ignore/LICENSE-MIT",
  "semver/LICENSE",
  "zod/LICENSE",
  "yaml/LICENSE",
]) {
  fs.copyFileSync(
    "node_modules/" + license,
    path.join(distDir, license.replace("/", "-").replace(/\.txt$/, "") + ".txt"),
  );
}
