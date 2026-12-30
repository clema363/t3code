---
name: sync-upstream
description: Bring the latest upstream T3 Code (pingdotgg/t3code) into this fork's dev branch, fast and with few conflicts. Use when the user asks to update dev, merge or pull T3 Code or upstream main ("mets à jour dev avec T3 Code"), or asks how far behind the fork is.
---

# Sync the fork with upstream

One script does the mechanical work. Your job is the few conflicts it cannot settle.

```sh
S=.agents/skills/sync-upstream/scripts/sync.mjs
node $S status    # how far behind, which files need a decision. Changes nothing.
node $S start     # merges in ../t3code-sync, on its own branch, and prints the conflicts
node $S verify    # installs, formats, commits the merge, runs the checks
node $S finish    # moves dev forward, installs, removes ../t3code-sync
```

`node $S abort` drops the attempt; `dev` was never touched.

1. Run `start`. If it lists no conflict, go straight to `verify`.
2. While you resolve, run `verify --install-only` in the background: it is the slowest independent step.
3. Resolve each listed file in `../t3code-sync`, then run `verify`. Give it a 10 minute timeout.
4. When `verify` passes, run `finish`. Push only if the user asked for it.
5. Report in plain words: what came in, what you had to decide, what was not tested.

## What the script settles

- **Translations**: merged key by key. It prints any string both sides reworded and keeps the fork's.
- **`agentContextBudget.json`**: takes upstream's, then `verify` records the measured sizes.
- **Conflicts seen before**: git `rerere` replays the earlier answer. Read the replayed files too.

## Resolving the rest

- Keep both sides when they add different things. Import lists are the usual case.
- Upstream moved or rewrote the code: take theirs, then put the fork's behavior back on top.
- Upstream deleted something: delete it here too, unless fork code still calls it.
- Docs: take upstream's page. Fork docs live in `docs/user/kanban.md`.
- A new upstream server tool or RPC that writes code or threads must also refuse the read-only roles.
  See `docs/internals/04_environment-auth.md`.

## Keep it fast

- Run `verify` once. Upstream's CI already ran upstream's tests; `verify` covers the files the fork
  changes. Do not add whole server suites, or compare with a pure upstream checkout, unless a failure
  is in a file the merge touched and you cannot explain it.
- Open the app only if a conflict was in UI code.

## Avoid the next conflict

When you add a feature to this fork:

- Put it in a new file and call it from one line in the upstream file.
- Add to a list or a file in the middle, near related entries, not at the end where upstream appends.
- Never reformat, rename or reorder upstream code, and do not delete what the fork only hides.
- Write user docs in `docs/user/kanban.md`, not in upstream's pages.
- Sync weekly or more often. A small merge usually has nothing to resolve.
