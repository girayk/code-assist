# Implementation reuse and novelty

2026-12-17 · [Index](../../src/indexer.ts) · [Comparison](../../src/engine.ts) · [Synthetic checks](../../tests/engine.test.cjs)

## Alternatives

An exact token sequence can ignore formatting and comments. Blanket identifier normalization admits unrelated field names. [PMD CPD](https://pmd.github.io/pmd/pmd_userdocs_cpd.html) documents this tradeoff. A semantic equivalence proof would need the receiver, transaction, effects, exception paths, implicit context and dependency behavior. A single similar call does not supply that proof.

The pilot records named functions and methods. It hashes syntax structure including operators, literals, property names, parameter positions and local binding references. A small-body floor reduces boilerplate. Bodies using this are indexed but excluded from candidate matching because the receiver may supply different state. A query with the same shape and renamed function produces a review suggestion with both locations. Changed tenant input, filter value or pagination literal should remove it. Unresolved external bindings, mutation, implicit authorization and generated wrappers remain limitations. Review both bodies and the calling context before reuse. No clone is a V1 violation.

## Comparison and uncertainty

Match findings as multisets within consumer, pack release, rule and subject. File offsets stay out of ordinary finding identities. Active physical segments matter for path ownership. A previously incomplete applicable scope or changed pack revision prevents a positive novelty claim. An incomplete new scope is reported separately. Before and proposed programs have independent compiler state. Candidate reuse is limited to the consumer. Never derive an automatic refactor from a fingerprint.

A language model review recommended conservative binding-aware normalization, multiset comparison, separate uncertainty and per-program memoization. Treat it as advice. The pilot keeps all clone matches advisory, including exact matches. The synthetic engine tests exercise renamed functions, changed filters and tenant inputs, line shifts, changed configuration, missing lock evidence and a redirected re-export. No third-party application or upstream clone suite ran.
