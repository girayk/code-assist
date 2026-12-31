# Releasing

Two repositories are released separately: this one (engine and plugin) and [code-assist-packs](https://github.com/girayk/code-assist-packs) (rules). Publishing needs the owner's explicit approval each time.

## Order

**Users must have the new engine before the new packs reach them.** Release the engine first, or publish the packs without marking them as latest. The pack parser rejects unknown keys. When a project needs a pack that uses a key its engine does not know, `init` and a pack update stop with a schema error, and none of the project's packs are installed. A project that is already initialized keeps its locked packs and continues to work.

The index has a `minEngineVersion` field, but no engine version reads it yet. The order is the only protection.

| What changed | What to release |
| --- | --- |
| Only `src/` or the plugin | Engine |
| Only pack data that the released engine accepts | Packs |
| Packs that use a new schema key | Both, in [this order](#packs-that-a-released-engine-rejects) |
| Default pack release in `src/registry.ts` | Packs first, then the pin in the next engine version |

### Packs that a released engine rejects

`init` and the panel take the release that GitHub marks as "latest". If it contains packs that the installed engine rejects, `init` stops with exit code 2 in every new project that uses one of them. Projects with a lock keep working.

Engine `0.1.0-pre.20` rejects 17 of the 100 packs in `v2026.12.25`, among them `zod`, `drizzle-orm`, `typeorm`, `@prisma/client` and `pg`. `v2026.12.25` is therefore not marked as latest, and `0.1.0-pre.21` names it in `DEFAULT_REGISTRY`. The same holds for `v2026.12.24`, which `0.1.0-pre.19` rejects and `0.1.0-pre.20` names. Release in this order whenever packs need a new engine:

1. Publish the pack release **without** marking it as latest. The release workflow of the packs repository does this. Check it with `gh api repos/girayk/code-assist-packs/releases/latest --jq .tag_name`: it must still name the old release.
2. Set `DEFAULT_REGISTRY` in `src/registry.ts` to the new release and publish the engine. This engine prefers its own pin over an older "latest", so new projects get the new packs. An older engine still gets the old ones.
3. Mark the pack release as latest (`gh release edit <tag> --latest`) only when no user is on an engine that rejects it.

## Engine and plugin

Users install the plugin from the `plugin-claude` branch, which contains only the built plugin. `.claude-plugin/marketplace.json` on `main` points to that branch. A version reaches users when both are pushed.

1. Move the `[Unreleased]` entries of `CHANGELOG.md` to a section for the new version.
2. Run `npm run bump:pre` (or `node scripts/bump-version.cjs X.Y.Z`). It updates `package.json`, `package-lock.json`, `plugin.json` and `marketplace.json`.
3. Run the checks:

   ```sh
   npm test
   npm run test:catalog
   npm run test:framework
   npm run test:nest126
   npm run test:next-releases
   npm run test:integrations
   npm run package
   npm run validate
   ```

4. Merge the changes into `main` through a pull request. A green CI run on `main` publishes the `plugin-claude` branch (`publish-claude-plugin` in [ci.yml](../.github/workflows/ci.yml)).
5. Tag the commit on `main` and push the tag:

   ```sh
   git tag -a vX.Y.Z-pre.N -m "code-assist X.Y.Z-pre.N"
   git push origin vX.Y.Z-pre.N
   ```

   The tag starts [release.yml](../.github/workflows/release.yml). It tests, packages and creates a GitHub release with `code-assist.zip`, `SHA256SUMS.txt` and the notes from `CHANGELOG.md`. The tag must match the version in `package.json` and `plugin.json`. A version with a suffix (`-pre.N`) becomes a GitHub pre-release.
6. Update an installed plugin with `claude plugin marketplace update code-assist` and `claude plugin update code-assist@code-assist`, and check its version.

Installing the plugin does not need a tag. The GitHub Action uses the tag as its version (`uses: girayk/code-assist@vX.Y.Z-pre.N`).

If GitHub Actions is not available, publish the archive from step 3 by hand:

```sh
STAGE=$(mktemp -d)
git fetch origin plugin-claude
git worktree add --detach "$STAGE" origin/plugin-claude
rm -rf "$STAGE/plugins/claude"
mkdir -p "$STAGE/plugins/claude"
unzip -q .build/code-assist.zip -d "$STAGE/plugins/claude"
git -C "$STAGE" add plugins/claude
git -C "$STAGE" commit -m "Build plugins/claude from $(git rev-parse --short HEAD)"
git -C "$STAGE" push origin HEAD:plugin-claude
git worktree remove "$STAGE"
```

The archive also contains the packs that [`scripts/bundled-packs.json`](../scripts/bundled-packs.json) lists, taken from the local `packs/` checkout. They are used only by a project without either project pack lock and without a `registry` setting. `init` downloads the latest signed packs instead.

## Independent pack revisions

Release the pre.3 reader first. Pin its released commit in the packs repository and verify the reader against the catalog before separately authorizing bootstrap. Catalog snapshots must be prereleases and leave legacy Latest unchanged. Subsequent compatible revisions ship through the signed channel in the packs repository alone. Keep the engine archive seed pinned by scripts/bootstrap.json.

## Packs (legacy date releases only)

1. Check that the released engine accepts every pack. See [Order](#order).
2. Run `node scripts/index.mjs --check` in the packs repository and load the catalog with the engine that users have.
3. Move the `[Unreleased]` entries of its `CHANGELOG.md` to a section for the new version, such as `## vYYYY.MM.DD - YYYY-MM-DD` (add `.N` to the version for a second release on one day). **This publishes the version as soon as it reaches `main`**, so get the owner's approval first.
4. The release workflow of the packs repository then validates the packs, builds and signs `index.json`, and creates the tag and the release without marking it as latest. It does nothing when the tag exists. A `v*` tag that is pushed by hand works as well. Do not commit `index.json` or its signature: the engine reads both from the release, and an older engine reads a committed index first and then rejects the signature.
5. If every engine in use accepts the packs, mark the release as latest: `gh release edit <tag> --latest`. Otherwise follow [this order](#packs-that-a-released-engine-rejects). `init` and the panel find the latest signed release on their own. Projects keep the release in their `packs-lock.json` until someone updates it.
6. Optional: set the new `url`, `release` and `indexSha256` in `DEFAULT_REGISTRY` (`src/registry.ts`) for the next engine version. This pin is used when the newest release cannot be reached or verified.

## Test an engine and a catalog together

Build the index from the local checkout, serve the directory on `127.0.0.1` and use a temporary project and cache:

```sh
node scripts/index.mjs --out index.json --release vYYYY.MM.DD --commit "$(git rev-parse HEAD)"
CODE_ASSIST_PACK_CACHE=$(mktemp -d) node /path/to/dist/cli.cjs init \
  --url http://127.0.0.1:PORT --release vYYYY.MM.DD --sha256 <sha256 of index.json>
```

Run it once with the released `cli.cjs` and once with the new one. The first run shows whether the packs can be released before the engine.
