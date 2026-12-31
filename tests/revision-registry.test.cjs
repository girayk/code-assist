const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http");
const { hash } = require("../.build/model");
const {
  initRevisionProject,
  checkRevisionUpdates,
  syncRevisionLock,
  loadRevisionPacks,
  readRevisionLock,
  signIndexText,
} = require("../.build/registry");
const { readCatalogChannel } = require("../.build/registry/catalog-channel");

async function fixture(t) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const sign = (s) => signIndexText(s, privateKey);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "assist-v2-"));
  const routes = new Map(),
    hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (!routes.has(req.url)) res.statusCode = 404;
    res.end(routes.get(req.url));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const channel = "/catalog-v2/channel.json";
  const channelUrl = "http://127.0.0.1:" + server.address().port + channel;
  function publish(n, packs) {
    const release = "catalog-2026.12.31." + n,
      commit = n.toString().repeat(40);
    const index = JSON.stringify({ indexFormat: 2, commit, release, packs });
    const payload = JSON.stringify({
      release,
      commit,
      indexSha256: hash(index),
    });
    routes.set(channel, JSON.stringify({ payload, signature: sign(payload) }));
    routes.set("/" + release + "/index.json", index);
    routes.set("/" + release + "/index.json.sig", sign(index));
  }
  function add(n, peer, minEngineVersion = "0.1.0") {
    const id = "npm/zod/v4",
      file = id + "/pack.json",
      commit = n.toString().repeat(40);
    const pack = JSON.parse(fs.readFileSync("packs/" + file, "utf8"));
    pack.requires = { peer };
    const text = JSON.stringify(pack);
    routes.set("/" + commit + "/" + file, text);
    return {
      id,
      path: id,
      commit,
      files: { [file]: hash(text) },
      name: pack.name,
      dependency: "zod",
      line: "v4",
      version: pack.version,
      requires: pack.requires,
      ecosystem: "npm",
      releases: [],
      releaseRequires: {},
      pathExtensions: [],
      documents: [],
      minEngineVersion,
      packFormat: 1,
      packVersion: "1.0." + n,
    };
  }
  const first = add(1, "1.0.0"),
    second = add(2, "2.0.0"),
    future = add(3, "2.0.0", "999.0.0");
  const consumers = ["one", "two"].map((consumer, i) => ({
    consumer,
    packageManager: "npm",
    dependencies: { zod: first.version, peer: i + 1 + ".0.0", absent: "1.0.0" },
  }));
  const options = {
    root,
    publicKey,
    channelUrl,
    cacheDir: path.join(root, "cache"),
    consumers,
  };
  publish(1, [first, second, future]);
  return {
    options,
    first,
    second,
    future,
    publish,
    add,
    hits,
    routes,
    channel,
  };
}
test("signed discovery verifies pointer and immutable index independently", async (t) => {
  const { options, channel, routes } = await fixture(t);
  const read = () =>
    readCatalogChannel(
      options.channelUrl,
      options.publicKey,
      Date.now() + 5000,
    );
  const pointer = await read();
  const envelope = JSON.parse(routes.get(channel));
  routes.set(channel, JSON.stringify({ ...envelope, payload: "{}" }));
  await assert.rejects(read, /signature/);
  routes.set(channel, JSON.stringify(envelope));
  routes.set("/" + pointer.release + "/index.json", "{}");
  await assert.rejects(initRevisionProject(options), /digest/);
  assert.equal(readRevisionLock(options.root), undefined);
});
test("migration keeps legacy bytes, binds two revisions by consumer and works without discovery", async (t) => {
  const { options, hits } = await fixture(t);
  const { root, publicKey, cacheDir } = options;
  fs.mkdirSync(path.join(root, ".code-assist"));
  const old = path.join(root, ".code-assist/packs-lock.json");
  const legacy = JSON.stringify({
    lockVersion: 1,
    url: "https://example.org",
    release: "v1",
    indexSha256: "0".repeat(64),
    packs: {},
    consumers: {},
  });
  fs.writeFileSync(old, legacy);
  const result = await initRevisionProject(options);
  assert.equal(fs.readFileSync(old, "utf8"), legacy);
  assert.ok(result.unsupported.includes("absent"));
  const lock = readRevisionLock(root);
  hits.length = 0;
  const { byRevision } = loadRevisionPacks(lock, cacheDir, publicKey);
  for (const [i, name] of ["one", "two"].entries()) {
    const key = lock.consumers[name].dependencies.zod.pack;
    assert.equal(byRevision.get(key).requires.peer, i + 1 + ".0.0");
  }
  assert.equal(byRevision.size, 2);
  assert.deepEqual(
    (await syncRevisionLock({ lock, cacheDir, publicKey, offline: true }))
      .missing,
    [],
  );
  assert.deepEqual(hits, []);
  lock.packs[Object.keys(lock.packs)[0]].commit = "d".repeat(40);
  assert.throws(() => loadRevisionPacks(lock, cacheDir, publicKey), /signed/);
});
test("a failed download, replay or revision mutation never replaces the verified lock", async (t) => {
  const { options, first, second, future, publish, add, routes } =
    await fixture(t);
  await initRevisionProject(options);
  const lock = readRevisionLock(options.root);
  const newer = add(4, "1.0.0");
  publish(2, [first, second, future, newer]);
  assert.equal((await checkRevisionUpdates(options)).hasUpdate, true);
  const url = "/" + newer.commit + "/" + newer.path + "/pack.json";
  routes.set(url, "broken");
  await assert.rejects(initRevisionProject(options), /digest/);
  routes.delete(url);
  await assert.rejects(initRevisionProject(options), /404/);
  publish(2, [{ ...first, commit: newer.commit }, second, future]);
  await assert.rejects(initRevisionProject(options), /mutation|changed/);
  publish(0, [first]);
  await assert.rejects(initRevisionProject(options), /older/);
  assert.deepEqual(readRevisionLock(options.root), lock);
  assert.equal(
    loadRevisionPacks(lock, options.cacheDir, options.publicKey).packs.length,
    2,
  );
});
test("production trust cannot be replaced by a custom registry key, including offline", async (t) => {
  const { options } = await fixture(t);
  await initRevisionProject(options);
  const lock = readRevisionLock(options.root);
  lock.channelUrl = require("../.build/registry").CATALOG_CHANNEL;
  assert.throws(
    () => loadRevisionPacks(lock, options.cacheDir, options.publicKey),
    /signature/,
  );
  await assert.rejects(
    syncRevisionLock({ ...options, lock, offline: true }),
    /signature/,
  );
});
test("do not create an unusable lock when a migration's custom key conflicts", async (t) => {
  const { options, hits } = await fixture(t);
  fs.mkdirSync(path.join(options.root, ".code-assist"));
  const config = path.join(options.root, ".code-assist/config.json");
  fs.writeFileSync(
    config,
    JSON.stringify({ enabled: true, registry: { publicKey: "another key" } }),
  );
  await assert.rejects(initRevisionProject(options), /configured.*key/);
  assert.deepEqual(hits, []);
  assert.equal(readRevisionLock(options.root), undefined);
});
test("reject falsely compatible files and inconsistent metadata before writing a lock", async (t) => {
  const { options, first, publish, routes } = await fixture(t);
  for (const delta of [
    { name: "other" },
    { pathExtensions: [".new"] },
    { documents: ["unlisted"] },
  ]) {
    publish(1, [{ ...first, ...delta }]);
    await assert.rejects(initRevisionProject(options), /metadata|mismatch/);
    assert.equal(readRevisionLock(options.root), undefined);
  }
  const file = first.path + "/pack.json",
    url = "/" + first.commit + "/" + file;
  const invalid = JSON.stringify({
    ...JSON.parse(routes.get(url)),
    unknownField: true,
  });
  routes.set(url, invalid);
  publish(1, [{ ...first, files: { [file]: hash(invalid) } }]);
  await assert.rejects(initRevisionProject(options), /unknownField/);
  assert.equal(readRevisionLock(options.root), undefined);
});
test("sync in a fresh cache downloads only the exact locked catalog and commits", async (t) => {
  const { options, hits, channel, routes } = await fixture(t);
  await initRevisionProject(options);
  const lock = readRevisionLock(options.root);
  routes.delete(channel);
  hits.length = 0;
  const cacheDir = path.join(options.root, "other");
  const result = await syncRevisionLock({ ...options, lock, cacheDir });
  assert.equal(result.downloaded.length, 2);
  assert.equal(hits.includes(channel), false);
  assert.equal(
    loadRevisionPacks(lock, cacheDir, options.publicKey).packs.length,
    2,
  );
  assert.deepEqual(readRevisionLock(options.root), lock);
});
test("swapping valid consumer keys cannot rebind the wrong companion evidence", async (t) => {
  const { options } = await fixture(t);
  await initRevisionProject(options);
  const lock = readRevisionLock(options.root);
  const [a, b] = Object.values(lock.consumers).map((c) => c.dependencies.zod);
  [a.pack, b.pack] = [b.pack, a.pack];
  assert.throws(
    () => loadRevisionPacks(lock, options.cacheDir, options.publicKey),
    /binding/,
  );
});
test("distinguish engine incompatibility, missing packs, and missing lock evidence", async (t) => {
  const { options, publish, first, future, hits } = await fixture(t);
  publish(1, [future]);
  const incompatible = await initRevisionProject(options);
  assert.deepEqual(incompatible.incompatible, ["zod"]);
  assert.ok(incompatible.unsupported.includes("absent"));
  assert.deepEqual(incompatible.packs, []);
  publish(2, [future, first]);
  options.consumers[0].dependencies.zod = undefined;
  const result = await initRevisionProject(options);
  assert.equal(result.consumers.one.dependencies.zod.pack, null);
  assert.ok(result.unresolved.includes("one:zod"));
  assert.equal(result.packs.length, 1);
  assert.ok(!hits.some((url) => url.includes(future.commit)));
});
