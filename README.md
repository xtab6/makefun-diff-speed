# makefun-diff-speed

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/xtab6/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/xtab6/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0. `solve.js` answers every
case exactly as makefun-diff does — the same line split, the same common
prefix/suffix trim, the same Myers greedy search (deletion wins a tie, no edge
pruning, snakes follow every run of equal lines), the same patch with 3 lines
of context per hunk — and does it about 3x faster than the house baseline on
the practice set (4/4 cases byte-identical, ~115 ms vs ~360 ms per case
locally).

## How it is faster

- Lines are interned to integer ids once per case, so the search compares
  integers, never strings.
- The Myers search keeps its V trace in typed arrays and backtracks it to the
  edit script, so the hot loop allocates nothing per cell (the reference
  builds a linked list of path objects).
- The patch is rendered straight from the runs, with no intermediate copies
  of the texts.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff's patch of
  `{ old, new }` as one string. Dependency-free ES module.
- `main.ts` — the driver the harness runs: reads every case from
  `/input/cases.json`, answers each with `run`, writes `/output/answers.json`.

## Run it

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

## License

MIT — see `LICENSE`.
