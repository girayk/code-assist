const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { state } = require("../.build/workspace");

function session(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "session-writers-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".code-assist"));
  return { root, first: state(root, "shared"), second: state(root, "shared") };
}
test("a stale session writer cannot erase the winning pending finding", (t) => {
  const { first, second } = session(t);
  for (const checkpoint of [undefined, { pending: [] }]) {
    if (checkpoint) first.set("baseline", checkpoint);
    const previous = second.get("baseline");
    first.replace("baseline", previous, { pending: ["winner"] });
    assert.throws(
      () => second.replace("baseline", previous, { pending: [] }),
      /Session changed/,
    );
    assert.deepEqual(first.get("baseline"), { pending: ["winner"] });
    assert.throws(() => second.verify("baseline", previous), /Session changed/);
  }
});

test("an interrupted stage belongs to its writer and only affects its session", (t) => {
  const { root, first, second } = session(t);
  const old = { pending: ["observed"] };
  first.replace("baseline", undefined, old);
  const dir = path.join(root, ".code-assist/state");
  const stage = path.join(
    dir,
    fs.readdirSync(dir).find((x) => x.endsWith(".json")) + ".tmp",
  );
  fs.writeFileSync(stage, "in progress", { flag: "wx" });
  assert.throws(
    () => second.replace("baseline", old, {}),
    /Session write in progress/,
  );
  assert.throws(
    () => second.verify("baseline", old),
    /Session write in progress/,
  );
  assert.equal(fs.readFileSync(stage, "utf8"), "in progress");
  assert.deepEqual(second.get("baseline"), old);
  const fresh = state(root, "fresh");
  fresh.replace("baseline", undefined, { pending: [] });
  assert.deepEqual(fresh.get("baseline"), { pending: [] });
});

test("a failed publication releases only its own stage", (t) => {
  const { first, second } = session(t);
  const old = { pending: ["observed"] };
  first.replace("baseline", undefined, old);
  const rename = t.mock.method(fs, "renameSync", () => {
    throw Error("interrupted rename");
  });
  assert.throws(() => first.replace("baseline", old, {}), /interrupted rename/);
  rename.mock.restore();
  assert.deepEqual(second.get("baseline"), old);
  second.replace("baseline", old, { pending: [] });
  assert.deepEqual(first.get("baseline"), { pending: [] });
});

test("a post-action reservation survives contention and releases after a no-op or failure", (t) => {
  const { root, first, second } = session(t);
  const other = state(root, "independent");
  const old = { pending: ["prior"] };
  first.replace("baseline", undefined, old);
  for (let i = 0; i < 12; i++) {
    const value = first.update("baseline", () => {
      const expected = first.get("baseline");
      assert.throws(
        () => second.replace("baseline", expected, {}),
        /Session write in progress/,
      );
      other.replace("baseline", other.get("baseline"), { attempt: i });
      return { expected, result: i };
    });
    assert.equal(value, i);
    assert.deepEqual(second.get("baseline"), old);
  }
  assert.throws(
    () =>
      first.update("baseline", () => {
        throw Error("analysis interrupted");
      }),
    /analysis interrupted/,
  );
  assert.throws(
    () =>
      first.update("baseline", () => ({
        expected: undefined,
        contents: {},
        result: 0,
      })),
    /Session changed/,
  );
  second.replace("baseline", old, { pending: [] });
  assert.deepEqual(first.get("baseline"), { pending: [] });
});
