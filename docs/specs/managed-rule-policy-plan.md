# Phase two — proof before implementation

## What was verified

* Remote main matched engine 95b90be1315aea1f2f01b885898820281dbe2581 and packs 6851a76ce27577e742a69fae609ef05e026bcbc2. Used the pre.3 source checkout and a disposable copy of plugins/claude.
* Official npm package @anthropic-ai/claude-code-linux-x64@2.1.358 unpacked with scripts disabled. In isolated Linux namespaces with empty HOME and no network, claude --version reported 2.1.358. Both claude plugin validate --strict ./plugin and claude plugin test ./plugin exited 0. One existing panel test passed. It simulates Desktop Initialize, captures a stub grant and exercises Fix prompts. It proves neither authenticated clicks nor live permission handling. No session, sign-in, model or production workflow.
* Released pre.3 loadPackEntry accepted the unchanged Resend v6 fixture and rejected the same copy with ruleDefaults for RESEND-006 as an unrecognized key. Current producer scripts/compatibility.json pins pre.3 as reader and pre.2 as baseline.
* [Official mod test kit](https://code.claude.com/docs/en/plugins/mods/test) supports synthetic button events. [Plugin validation](https://code.claude.com/docs/en/plugins-reference) is structural. Current documentation may describe behavior beyond a pinned build.

## Gates after owner selection

| Gate | Expected proof |
|---|---|
| Synthetic CLI, panel and built hook | Inspect effective action, source and version. Set and reset only through selected authority. Same binary updates A to B while keeping explicit overrides. Inactive IDs never transfer. Mixed deny and Ask denies. Ignored pass and violation retain raw audit and contribute zero passes. Old or uncertain findings never become new proven violations. |
| Direct tampering | Try computed CLI invocation, forged grant/environment, Edit/Write, shell redirection and interpreter, renamed parent, symlink, Git checkout, policy deletion, stale valid file, plugin replacement and alternate tool routes. No unauthorized effective change. Unsupported mandatory writes blocked at the trusted boundary. Normal echo and project tests receive no new blanket prompts. |
| One-use approval | Approve, deny and cancel the same fixture separately. Test second invocation, changed bytes, path, lock, session, policy, two simultaneous consumers and crash after consumption. At most one matching operation. No persistent grant. |
| Real host, separate approval needed | On a disposable enrolled project reproduce manual terminal prompts, exact displayed diff, owner selection, refusal, a second prompt, and safe shell commands. Repeat with auto-approving PermissionRequest, user mod, bypass, headless, missing sandbox, skipped hook, timeout and SDK host. Require denial or explicit pending at the external gate. Test Desktop separately before claiming support. No live-host evidence yet. |
| Release compatibility | Test pre.3 and next-reader selection on one signed fixture, offline replay, unavailable channel, retained older locks, ignored stale IDs, and independent upgrades without rebuilding the next reader. Verify independent approval at the real enforcement point before activation. |

## Minimal changes after approval

1. Start from current main. Port only policy-specific logic from the prior design. In src/pack/schema.ts validate optional ruleDefaults against executable IDs. Resolve by pack line and rule ID after evidence evaluation in model, engine and reconcile. Annotate all evaluations and update CLI summaries and project reports. Compare baseline and proposal under one policy snapshot.
2. Keep existing policy.json separate. Add strict overrides, proposal and authority verification, CLI list/detail/set/default, Rules panel and hook aggregation. Use explicit blocking errors and supported onFailure block for guarded operations. Avoid changing unrelated shell handling. Do not reuse src/panel/files.ts grants as proof.
3. Plan a one-time pre.4 reader release if that version remains available. Ship and verify it before producer opt-in. Update released parser pins and compatibility checks separately. Mark only lines using the field with the new minimum reader. Preserve previous parsers, revisions, history and legacy locks. Stage one compatible example after authorization. No bulk rewrite or daily workflow change. An older compatible reader cannot enforce new owner policy, so enrolled projects must reject a downgrade at their independent gate.
4. Stop before implementation until the owner chooses controlled-session scope or independent authority, and whether enforcement must precede every write or only protected integration. No software-only plugin guarantee against unrestricted same-UID shell.

The owner selected the controlled-session option. Implement reader and evidence handling first, then protected configuration and native one-use decisions. Gate deployment on interactive validation. Producer activation remains separate.
