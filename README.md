# Vesper Reach — Survey the Unknown

A space exploration game for the make.fun bounty "Make the best space
exploration game". Pilot a survey ship across a star sector: scan 7 planets
to log 100 survey data, dock at stations to refuel, repair and sell ore,
dodge asteroids — then fly into the ancient Vesper Gate to finish the survey.

## How to play

- **W / ↑** thrust · **A / D** rotate · **S / ↓** brake
- **E (hold)** scan a planet or anomaly when close · mine an asteroid when close
- **Mouse click** drop a nav marker · **P** pause · **H** help · **M** sound
- **Enter** launch · **R** restart

Dock by flying slowly into a station ring: fuel and hull refill, ore
auto-sells for 25 score each. Asteroid impacts cost 9 hull. Hull 0 ends the
survey. Anomalies (?) hide 8 bonus data each.

## Run it

Serve `game/` with any static file server and open `index.html` in a desktop
browser (Chrome). No install, no network, no libraries — the sound is
synthesized with the Web Audio API.

    python3 -m http.server --directory game 8080

Screenshots are staged states of the real game (`?shot=start|play|scan|gate`).

## Files

- `main.ts` — the kit program: copies `game/` + `screenshots/` and writes `dossier.json`
- `game/index.html` — canvas page (1280×720)
- `game/src/game.js` — the whole game: flight, scanning, mining, docking, HUD, minimap, screens
- `game/src/audio.js` — synthesized sound effects (Web Audio, no files)
- `screenshots/` — 4 real renders of the game (1280×480)
- `vendor/makefun-game.ts` — kit library, unchanged
