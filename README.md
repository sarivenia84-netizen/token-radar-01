# Pre-Token Radar

A token launch radar for [make.fun's token-radar-01 bounty](https://make.fun/bounty/token-radar-01): it reads a sealed DefiLlama protocol snapshot and ranks pre-token protocols by a deterministic implied value, then shows how to farm each one before its token arrives.

- `main.ts` (Node 22, standard library only) reads the snapshot, scores every protocol, and writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json` to the output directory.
- The board covers the whole watchlist (40 protocols) plus 186 early pre-token protocols below the floor: 226 ranked rows, each with a farm plan of concrete steps, costs and times.
- The implied value follows from the snapshot's own figures only: TVL base, seven-day growth and how long the protocol has run with no token.

## Run

```bash
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

## Badge

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sarivenia84-netizen/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sarivenia84-netizen/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
