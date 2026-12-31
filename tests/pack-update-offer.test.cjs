const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  DEFAULT_REGISTRY,
  checkPackUpdates,
  discoverLatestRelease,
  writePackUpdateStatus,
} = require("../.build/registry");
const { readPanelState } = require("../.build/panel");

const base = "https://raw.githubusercontent.com/girayk/code-assist-packs/";
const NEWER = "v2099.01.01";
const OLDER = "v2020.01.01";

function project(t, release) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "assist-offer-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".code-assist"));
  fs.writeFileSync(
    path.join(root, ".code-assist/config.json"),
    '{"enabled":true}',
  );
  fs.writeFileSync(
    path.join(root, ".code-assist/packs-lock.json"),
    JSON.stringify({
      lockVersion: 1,
      release,
      url: base + release,
      indexSha256: "0".repeat(64),
      packs: {},
      consumers: {},
    }),
  );
  return root;
}

test("the panel offers the built-in packs only to a project with older ones", (t) => {
  const state = (release) => readPanelState(project(t, release)).packUpdate;
  assert.equal(state(NEWER).hasUpdate, false);
  assert.equal(state(NEWER).latestRelease, NEWER);
  assert.equal(state(DEFAULT_REGISTRY.release).hasUpdate, false);
  assert.equal(state(OLDER).hasUpdate, true);
  assert.equal(state(OLDER).latestRelease, DEFAULT_REGISTRY.release);
});

test("a failed lookup of the newest release never leads to older packs", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw Error("unreachable");
  });
  const latest = (release) =>
    discoverLatestRelease(base + release, release, Date.now() + 1000);
  assert.equal(await latest(NEWER), NEWER);
  assert.equal(await latest(OLDER), DEFAULT_REGISTRY.release);
  for (const offline of [false, true]) {
    const status = await checkPackUpdates({
      root: project(t, NEWER),
      offline,
    });
    assert.equal(status.hasUpdate, false);
    assert.equal(status.latestRelease, NEWER);
  }
});

test("releases of one day are compared by number", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw Error("unreachable");
  });
  const day = DEFAULT_REGISTRY.release.split(".").slice(0, 3).join(".");
  const last = Number(DEFAULT_REGISTRY.release.split(".")[3] ?? 0);
  const after = day + "." + (last + 1);
  assert.equal(
    await discoverLatestRelease(base + after, after, Date.now() + 1000),
    after,
  );
  assert.equal(readPanelState(project(t, after)).packUpdate.hasUpdate, false);
  // A tag without a number is the first release of its day.
  assert.equal(readPanelState(project(t, day)).packUpdate.hasUpdate, last > 0);
  // "v….9" is older than "v….13", although it sorts after it as text.
  if (last > 9)
    assert.equal(
      readPanelState(project(t, day + ".9")).packUpdate.hasUpdate,
      true,
    );
});

test("an older release that GitHub calls the latest is not an update", async (t) => {
  t.mock.method(globalThis, "fetch", async () => ({
    headers: new Headers({
      location:
        "https://github.com/girayk/code-assist-packs/releases/tag/" + OLDER,
    }),
  }));
  assert.equal(
    await discoverLatestRelease(base + NEWER, NEWER, Date.now() + 1000),
    NEWER,
  );
  const status = await checkPackUpdates({ root: project(t, NEWER) });
  assert.equal(status.hasUpdate, false);
  assert.equal(status.latestRelease, NEWER);
});

test("the panel ignores a stored offer of an older release", (t) => {
  const store = (lockedRelease, latestRelease) => {
    const root = project(t, lockedRelease);
    writePackUpdateStatus(root, {
      checkedAt: new Date().toISOString(),
      lockedRelease,
      latestRelease,
      latestUrl: base + latestRelease,
      updatedPacks: ["zod"],
      newPacks: ["pg"],
      hasUpdate: true,
    });
    return readPanelState(root).packUpdate;
  };
  const stale = store(NEWER, OLDER);
  assert.equal(stale.hasUpdate, false);
  assert.equal(stale.latestRelease, NEWER);
  assert.deepEqual([stale.updatedPacks, stale.newPacks], [[], []]);
  // A real offer stays, also when the tags cannot be compared.
  assert.equal(store(NEWER, "v2099.02.01").hasUpdate, true);
  assert.equal(store("stable-1", "stable-2").hasUpdate, true);
});

test("legacy Latest ignores redirects to catalog channels and non-date tags", async (t) => {
  let tag;
  t.mock.method(globalThis, "fetch", async () => ({
    headers: new Headers({
      location:
        "https://github.com/girayk/code-assist-packs/releases/tag/" + tag,
    }),
  }));
  const latest = () =>
    discoverLatestRelease(
      DEFAULT_REGISTRY.url,
      DEFAULT_REGISTRY.release,
      Date.now() + 1000,
    );
  for (tag of [
    "catalog-v2",
    "catalog-2099.01.01.1",
    "stable",
    "v2099",
    "v2099.12",
    "v2099.02.30",
    "v2099.02.01.1.2",
  ])
    assert.equal(await latest(), DEFAULT_REGISTRY.release);
  tag = "v2099.02.01.2";
  assert.equal(await latest(), tag);
});
