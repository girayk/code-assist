const fs = require("node:fs");
const path = require("node:path");
const { major } = require("semver");
const { loadPackEntries } = require("../.build/pack");
const { hash } = require("../.build/model");

function arg(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const packsDir = arg("--dir", "packs");
const outFile = arg("--out", ".build/packs-index.json");
const release = arg("--release", "dev");
const commit = arg("--commit", "0".repeat(40));
const minEngineVersion = arg(
  "--min-engine",
  JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8")).version,
);

const entries = loadPackEntries(packsDir);
const packs = entries.map(({ pack, dir, files }) => {
  const fileHashes = {};
  for (const rel of [...files].sort()) {
    fileHashes[rel] = hash(fs.readFileSync(path.join(packsDir, rel), "utf8"));
  }
  return {
    name: pack.name,
    ecosystem: "npm",
    dependency: pack.dependency,
    line: `v${major(pack.version)}`,
    version: pack.version,
    releases: (pack.verifiedReleases ?? []).map((r) => r.version).sort(),
    requires: pack.requires,
    pathExtensions: [...(pack.files?.pathExtensions ?? [])].sort(),
    documents: pack.manifest?.document ? [pack.manifest.document.file] : [],
    path: dir,
    files: fileHashes,
  };
});

const index = {
  indexFormat: 1,
  packFormat: 1,
  minEngineVersion,
  release,
  commit,
  packs,
};

const json = JSON.stringify(index, null, 2) + "\n";
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, json);
process.stdout.write(`${outFile} (${packs.length} packs, sha256=${hash(json)})\n`);
