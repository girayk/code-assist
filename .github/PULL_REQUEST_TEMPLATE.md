## Summary

- What changed and why?

## Verification

- [ ] `npm run build`
- [ ] `npm test` (or relevant test files + exact counts)
- [ ] Added regression test(s) for new engine operations (valid, violating, and unresolved cases)

## Checklist

- [ ] No hardcoded framework or ORM names added in `src/`
- [ ] Engine remains strictly offline and deterministic (no executing user code or calling an LLM)
- [ ] `cli.cjs` stays lightweight (no TypeScript import added outside `engine.ts`)
- [ ] No private paths, secrets, `.env` files, or generated `dist/`/`packs/` files committed
- [ ] Updated `CHANGELOG.md` and docs if user-facing behavior changed
- [ ] New pack keys are described in `docs/pack-reference.md`
