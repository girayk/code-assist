const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");
const { DEFAULT_REGISTRY, CATALOG_CHANNEL } = require("../.build/registry");
const { writePanelGrant } = require("../.build/panel/files");
const { commit } = require("../scripts/bootstrap.json");

// Published signature over the deterministic index from the frozen seed.
const signature =
  "6ihzX0fv//Pf6kOp/z5Cb9mv9LOwkLhk6BwU+w6VX1LYNCVqR6xrEjl211TTHH5dQGa6HURFXJXdF7Ld+e2hCw==";
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assist-bootstrap-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cache = path.join(dir, "cache"),
    cwd = path.join(dir, "project");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, "package.json"), '{"name":"example"}');
  const index = path.join(dir, "index.json");
  execFileSync(
    process.execPath,
    [
      "packs/scripts/index.mjs",
      "--dir",
      "packs",
      "--release",
      DEFAULT_REGISTRY.release,
      "--commit",
      commit,
      "--out",
      index,
    ],
    { env: {} },
  );
  const mock = path.join(dir, "mock.cjs");
  fs.writeFileSync(
    mock,
    `
 const fs=require("node:fs");
 globalThis.fetch=async(url)=>{
 fs.appendFileSync(__dirname+"/hits",url+"\\n");
 if(url.endsWith("/releases/latest"))return Response.redirect("https://github.com/girayk/code-assist-packs/releases/tag/catalog-2099.01.01.1");
 if(url.endsWith("/channel.json"))return new Response(process.env.BODY,{status:Number(process.env.STATUS)});
 if(url.endsWith("/index.json"))return new Response(fs.readFileSync(__dirname+"/index.json"));
 if(url.endsWith("/index.json.sig"))return new Response("${signature}");
 throw Error("Unexpected URL "+url);
 };
 `,
  );
  const run = (args, status = 404, body = "") => {
    fs.writeFileSync(path.join(dir, "hits"), "");
    const res = spawnSync(
      process.execPath,
      ["--require", mock, path.resolve("plugins/claude/dist/cli.cjs"), ...args],
      {
        cwd,
        encoding: "utf8",
        timeout: 20000,
        env: {
          ...process.env,
          GH_TOKEN: "",
          GITHUB_TOKEN: "",
          CODE_ASSIST_PACK_CACHE: cache,
          STATUS: String(status),
          BODY: body,
        },
      },
    );
    const hits = fs
      .readFileSync(path.join(dir, "hits"), "utf8")
      .split("\n")
      .filter(Boolean);
    return { hits, status: res.status, output: res.stdout + res.stderr };
  };
  return {
    dir,
    cwd,
    run,
    cache,
    index,
    legacy: path.join(cwd, ".code-assist/packs-lock.json"),
  };
}
test("fresh CLI and panel init use the verified seed only for a missing default channel", (t) => {
  for (const panel of [false, true]) {
    const { dir, run, legacy } = fixture(t);
    if (panel) writePanelGrant(dir, "init");
    const result = run(
      panel ? ["panel", "run", dir, "init"] : ["init", "--no-report"],
    );
    assert.equal(result.status, 0, result.output);
    assert.equal(
      JSON.parse(fs.readFileSync(legacy)).indexSha256,
      DEFAULT_REGISTRY.indexSha256,
    );
    assert.equal(result.hits[0], CATALOG_CHANNEL);
    assert.match(result.output, /legacy/i);
    if (panel) {
      writePanelGrant(dir, "check-updates");
      const checked = run(["panel", "run", dir, "check-updates"]);
      assert.equal(checked.status, 0, checked.output);
      assert.deepEqual(checked.hits, [
        "https://github.com/girayk/code-assist-packs/releases/latest",
      ]);
    }
  }
});
test("fresh offline init reads the verified cached seed without discovery", (t) => {
  const { run, cache, index, legacy } = fixture(t);
  const release = path.join(cache, DEFAULT_REGISTRY.release);
  fs.mkdirSync(release, { recursive: true });
  fs.copyFileSync(index, path.join(release, "index.json"));
  fs.writeFileSync(path.join(release, "index.json.sig"), signature);
  const result = run(["init", "--offline", "--no-report"]);
  assert.deepEqual(result.hits, []);
  assert.equal(result.status, 0, result.output);
  assert.equal(
    JSON.parse(fs.readFileSync(legacy)).release,
    DEFAULT_REGISTRY.release,
  );
});
test("never retry with legacy after verification, network or explicit revision requests fail", (t) => {
  const { run, legacy } = fixture(t);
  const custom = "http://127.0.0.1:9999/catalog-v2/channel.json";
  for (const [args, status, body] of [
    [[], 500],
    [[], 200, "bad JSON"],
    [[], 200, JSON.stringify({ payload: "{}", signature })],
    [["--migrate"], 404],
    [["--channel", custom, "--public-key", DEFAULT_REGISTRY.publicKey], 404],
  ]) {
    const result = run(["init", "--no-report", ...args], status, body);
    assert.equal(result.status, 2, result.output);
    assert.deepEqual(result.hits, [
      args.includes(custom) ? custom : CATALOG_CHANNEL,
    ]);
    assert.equal(fs.existsSync(legacy), false);
  }
});
test("a missing default pointer cannot downgrade an existing revision lock", (t) => {
  const { cwd, legacy, run } = fixture(t);
  const lock = path.join(cwd, ".code-assist/packs-lock.v2.json");
  fs.mkdirSync(path.dirname(lock));
  const bytes = JSON.stringify({
    lockVersion: 2,
    resolver: {
      engineVersion: require("../package.json").version,
      packFormat: 1,
    },
    release: "catalog-2026.12.31.1",
    commit,
    channelUrl: CATALOG_CHANNEL,
    indexSha256: "0".repeat(64),
    signature,
    packs: {},
    consumers: {},
    incompatible: [],
    unsupported: [],
    unresolved: [],
  });
  fs.writeFileSync(lock, bytes);
  const result = run(["init", "--no-report"]);
  assert.equal(result.status, 2, result.output);
  assert.deepEqual(result.hits, [CATALOG_CHANNEL]);
  assert.equal(fs.existsSync(legacy), false);
  assert.equal(fs.readFileSync(lock, "utf8"), bytes);
});
test("the bootstrap fallback itself fails closed on a changed index", (t) => {
  const { index, legacy, run } = fixture(t);
  fs.appendFileSync(index, " ");
  const result = run(["init", "--no-report"]);
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /digest mismatch/);
  assert.equal(fs.existsSync(legacy), false);
});
