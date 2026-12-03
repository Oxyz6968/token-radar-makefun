# token-radar-makefun

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Oxyz6968/token-radar-makefun/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Oxyz6968/token-radar-makefun/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar. It reads one sealed DefiLlama snapshot of the protocol universe and ranks
every protocol that records no token yet by an **implied value**: what its token would be worth
if the market priced it like comparable protocols whose tokens already trade. The comparables
come from the snapshot itself — for each category, the median market cap / TVL of its live-token
protocols, shrunk toward the all-market median by peer count and clamped, then adjusted by the
protocol's 7-day TVL growth and by how long it has run with no token. The board covers the
snapshot's whole watchlist and keeps scanning below its $50M floor for early protocols; every
row carries a concrete farm plan with costs and timings, and the static dashboard (board,
per-protocol detail, filters, the live peer set, and the model stated in full) renders offline.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Node 22.18 or later, standard library only. The program writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` to the output directory, deterministically.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
