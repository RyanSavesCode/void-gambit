# Void Gambit

Chess with spaceships on an irregular, mirror-symmetric hex map. Each turn one ship moves **or** shoots; destroy the enemy Mothership to win.

Play in the browser at **https://ryansavescode.github.io/void-gambit/** (AI and 2-player modes), or open `index.html` (or `dist/void-gambit.html`, a single self-contained file built by `python3 build.py`).
Play against the AI (Easy / Normal / Hard) or hot-seat with a friend.

| Ship | Hull | Moves | Attacks |
|---|---|---|---|
| Mothership | 5 | 1 hex | Adjacent; launches a Drone every 3 turns (max 6) |
| Drone | 1 | 1 hex | Adjacent; promotes to Dreadnought on the enemy back row |
| Nova Bomber | 2 | Up to 2 hexes | No guns; every move hits all adjacent enemies |
| Interceptor | 1 | Warps exactly 2 hexes | Up to 2 hexes, line of sight |
| Frigate | 2 | Any distance along straight lines | Along straight lines, up to 4 |
| Lancer | 1 | Up to 3 steps along diagonals | Piercing beam along a diagonal, 2 diagonal steps (4 hexes) |
| Dreadnought | 3 | Up to 2 along lines or diagonals | Any target within 3, line of sight |

The map is mirror-symmetric with flank lanes, a central black hole and rifts: gaps block movement but not fire; asteroids block both. `node test/selfplay.js normal hard` runs an AI-vs-AI game.

## Online multiplayer

The repo includes a small dependency-free Node server with quick accounts (username + password), a lobby, invite links, live games, spectating and a leaderboard.

```sh
npm start            # or: node server/server.js
# open http://localhost:3000 and choose "Online multiplayer"
```

- `PORT` (default `3000`) and `DATA_DIR` (default `./data`) configure the server. Accounts and games are saved as JSON in `DATA_DIR`.
- Moves are validated on the server; clients long-poll for updates, so it works behind any HTTP proxy.
- To host it publicly, deploy the repo to any Node host. `render.yaml` sets it up on [Render](https://render.com) (New > Blueprint > pick this repo). Render's free plan wipes the disk on restart, so add a persistent disk and point `DATA_DIR` at it to keep accounts.
