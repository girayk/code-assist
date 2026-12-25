const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const {
  config,
  leftOut,
  omitted,
  snapshot,
  staged,
  target,
  overlay,
} = require("../.build/workspace");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "assist-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (f, bytes) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), bytes);
  };
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: root },
    );
  return { root, put, git };
}
for (const repo of [false, true])
  test("exclusions and proposed files, git=" + repo, (t) => {
    const { root, put, git } = fixture(t);
    if (repo) git("init", "-q");
    assert.equal(config(root), undefined);
    put("src/.gitignore", "skip.ts\nbuild/\n");
    put("src/skip.ts", "ignored");
    put("src/.env.ts", "env");
    put("src/main.ts", "eligible");
    put("node_modules/other/source.ts", "ignored");
    fs.symlinkSync("main.ts", path.join(root, "src/link.ts"));
    assert.deepEqual(Object.keys(snapshot(root)), ["src/main.ts"]);
    assert.throws(() => snapshot(root, "src/build/b.ts"));
    assert.equal(target(root, path.join(root, "src/main.ts")), "src/main.ts");
    assert.equal(target(root, path.join(root, "src/new/b.ts")), "src/new/b.ts");
    // The project can be opened through a link, such as /tmp on macOS.
    const link = root + "-link";
    fs.symlinkSync(root, link);
    t.after(() => fs.unlinkSync(link));
    for (const [from, to] of [
      [root, link],
      [link, root],
    ])
      assert.equal(target(from, path.join(to, "src/new/b.ts")), "src/new/b.ts");
    // The engine does not read these files, so their edits pass.
    for (const file of [
      "src/link.ts",
      "src/skip.ts",
      "src/build/b.ts",
      "src/types.d.ts",
      "node_modules/other/source.ts",
      "compose.yml",
      ".env.example",
      ".gitignore",
      "../elsewhere.ts",
    ])
      assert.equal(target(root, path.resolve(root, file)), undefined, file);
    fs.mkdirSync(path.join(root, ".code-assist"));
    fs.symlinkSync(".code-assist", path.join(root, "settings"));
    for (const file of [
      ".code-assist/map.json",
      ".Code-Assist/config.json",
      "settings/config.json",
      "settings/new/config.json",
    ])
      assert.throws(() => target(root, path.join(root, file)), /Protected/, file);
  });
test("Git index uses its own bytes after partial staging", (t) => {
  const { root, put, git } = fixture(t);
  git("init", "-q");
  put("f.ts", "original");
  git("add", "f.ts");
  assert.deepEqual(Object.keys(staged(root, false)), []);
  git("commit", "-qm", "Fixture");
  put("f.ts", "staged");
  git("add", "f.ts");
  put("f.ts", "worktree");
  assert.equal(staged(root, false)["f.ts"], "original");
  assert.equal(staged(root, true)["f.ts"], "staged");
  assert.equal(snapshot(root)["f.ts"], "worktree");
});
test("Edit preserves literal replacement bytes and rejects stale matches", () => {
  const files = { "f.ts": "a a" };
  const edit = (a, all) =>
    overlay(files, "f.ts", "Edit", {
      old_string: a,
      new_string: "$&",
      replace_all: all,
    });
  assert.throws(() => edit("a", false));
  assert.throws(() => edit("b"));
  assert.equal(edit("a", true)["f.ts"], "$& $&");
  assert.equal(files["f.ts"], "a a");
});
test("pack path extensions contribute names only to live and staged views", (t) => {
  const { root, put, git } = fixture(t);
  git("init", "-q");
  put("src/routes/+page.svelte", "<div>DO_NOT_LOAD</div>");
  put(".env.svelte", "secret");
  git("add", ".");
  for (const files of [
    snapshot(root, undefined, ["svelte"]),
    staged(root, true, ["svelte"]),
  ]) {
    assert.deepEqual(Object.keys(files), ["src/routes/+page.svelte"]);
    assert.equal(files["src/routes/+page.svelte"], "");
  }
});
test("manifest documents require an explicit basename and obey live and staged exclusions", (t) => {
  const { root, put, git } = fixture(t);
  git("init", "-q");
  put("nest-cli.json", "{}");
  put("other.json", "{}");
  put(".env.json", "excluded");
  put(".gitignore", "ignored/");
  put("ignored/nest-cli.json", "excluded");
  git("add", ".");
  const docs = ["nest-cli.json"];
  assert.deepEqual(Object.keys(snapshot(root)), []);
  for (const files of [
    snapshot(root, undefined, [], docs),
    staged(root, true, [], docs),
  ]) {
    assert.deepEqual(Object.keys(files), docs);
    assert.equal(files[docs[0]], "{}");
  }
});

test("bundled and binary files are no source, long written files are", (t) => {
  const { root, put, git } = fixture(t);
  put("package.json", "{}");
  put("src/a.ts", "export const a = 1;");
  put("static/vendor.js", "var a=1;".repeat(20000));
  put("media/part.ts", Buffer.from([0x47, 0x40, 0, 0x10, 0, 0, 0xb0, 0xff, 0xff]));
  put("src/words.ts", "export const w = [\n" + '  "word",\n'.repeat(9000) + "];\n");
  const check = (files) => {
    assert.deepEqual(
      Object.keys(files).filter((f) => /\.[jt]s$/.test(f)).sort(),
      ["src/a.ts", "src/words.ts"],
    );
    assert.deepEqual(omitted(files).compiled.sort(), [
      "media/part.ts",
      "static/vendor.js",
    ]);
  };
  check(snapshot(root));
  git("init", "-q");
  git("add", ".");
  check(staged(root, true));
});

test("a CommonJS file with most code on long lines is written source", (t) => {
  const { root, put } = fixture(t);
  put("package.json", "{}");
  const row = "send(" + "1,".repeat(6000) + "1);\n";
  put("src/data.js", 'const { send } = require("./send");\n' + row.repeat(10));
  put("src/out.js", "var x=1;\n" + row.repeat(10));
  const files = snapshot(root);
  assert.ok(files["src/data.js"]);
  assert.deepEqual(omitted(files).compiled, ["src/out.js"]);
});

test("source over the limit is left out by package and named", (t) => {
  const { root, put, git } = fixture(t);
  const text = (n) => "export const a = [" + "1,\n".repeat(n) + "];\n";
  put("package.json", '{"workspaces":["packages/*"]}');
  put("index.ts", text(10));
  for (const [name, n] of [["a", 9000], ["b", 5000], ["c", 100]]) {
    put(`packages/${name}/package.json`, `{"name":"${name}"}`);
    put(`packages/${name}/index.ts`, text(n));
  }
  const check = (files, names) => {
    assert.deepEqual(omitted(files).packages.map((p) => p.name).sort(), names);
    for (const name of ["a", "b", "c"]) {
      const file = `packages/${name}/index.ts`;
      const out = names.includes("packages/" + name);
      assert.equal(Object.hasOwn(files, file), !out);
      assert.match(leftOut(files, file) ?? "", out ? /too much source/ : /^$/);
      assert.match(files[`packages/${name}/`] ?? "", out ? /not checked/ : /^$/);
      // The manifest stays, because other packages read it.
      assert.ok(files[`packages/${name}/package.json`]);
    }
    assert.ok(files["index.ts"]);
  };
  check(snapshot(root), []);
  // The smallest package that is enough goes, or the largest ones.
  check(snapshot(root, undefined, [], [], { limit: 30000 }), ["packages/b"]);
  check(snapshot(root, undefined, [], [], { limit: 20000 }), ["packages/a"]);
  check(snapshot(root, undefined, [], [], { limit: 5000 }), ["packages/a", "packages/b"]);
  git("init", "-q");
  git("add", ".");
  check(staged(root, true, [], [], { limit: 20000 }), ["packages/a"]);
});

test("a project with one package over the limit is left out as a whole", (t) => {
  const { root, put } = fixture(t);
  put("package.json", "{}");
  put("index.ts", "export const a = 1;\n");
  const files = snapshot(root, undefined, [], [], { limit: 5 });
  assert.equal(files["index.ts"], undefined);
  assert.match(leftOut(files, "index.ts"), /too much source/);
  assert.equal(leftOut({ ...files }, "README.md"), undefined);
});

test("exclude takes files and whole packages out of live and staged views", (t) => {
  const { root, put, git } = fixture(t);
  put("package.json", '{"workspaces":["packages/*"]}');
  put("src/a.ts", "export const a = 1;\n");
  put("src/gen/b.ts", "export const b = 1;\n");
  put("packages/x/package.json", '{"name":"x"}');
  put("packages/x/index.ts", "export const x = 1;\n");
  const exclude = ["**/gen/**", "packages/x"];
  const check = (files) => {
    assert.ok(files["src/a.ts"]);
    assert.equal(files["src/gen/b.ts"], undefined);
    assert.deepEqual(omitted(files).excluded.sort(), ["packages/x/index.ts", "src/gen/b.ts"]);
    assert.match(files["packages/x/"], /excluded in the settings/);
    assert.match(leftOut(files, "src/gen/new.ts", exclude), /Excluded/);
    assert.equal(leftOut(files, "src/a.ts", exclude), undefined);
  };
  check(snapshot(root, undefined, [], [], { exclude }));
  git("init", "-q");
  git("add", ".");
  check(staged(root, true, [], [], { exclude }));
});

test("a source file over 16 MB is left out and named", (t) => {
  const { root, put, git } = fixture(t);
  put("package.json", "{}");
  put("src/a.ts", "export const a = 1;\n");
  put("src/big.ts", "export const a = [\n" + "1,\n".repeat(6e6) + "];\n");
  const check = (files) => {
    assert.ok(files["src/a.ts"]);
    assert.deepEqual(omitted(files).large, ["src/big.ts"]);
    assert.match(leftOut(files, "src/big.ts"), /over 16 MB/);
  };
  check(snapshot(root));
  git("init", "-q");
  git("add", ".");
  check(staged(root, true));
});

test("the command-line bundle does not contain the compiler", () => {
  // Every hook starts this file. The compiler is loaded with engine.cjs when needed.
  const bundle = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");
  assert.ok(fs.statSync(bundle).size < 1.5 * 1024 * 1024);
});

test("a file belongs to the nearest package above it", () => {
  const { byOwner, owner } = require("../.build/packages");
  const roots = ["a/b/c", "a/b", "ab", "a", ""];
  for (const [file, root] of [
    ["a/b/c/x.ts", "a/b/c"],
    ["a/b/cd/x.ts", "a/b"],
    ["a/b/", "a/b"],
    ["ab/x.ts", "ab"],
    ["abc/x.ts", ""],
    ["x.ts", ""],
  ]) {
    assert.equal(owner(roots, file), root, file);
    assert.deepEqual(byOwner(roots, [file]).get(root), [file]);
  }
  assert.equal(owner(["a"], "x.ts"), undefined);
  assert.deepEqual([...byOwner(["a"], ["x.ts"])], [["a", []]]);
});
