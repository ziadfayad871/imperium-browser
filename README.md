# IMPERIUM — browser preview

This repository holds **build files only**: the HTML, CSS, JavaScript, map data and the recorded demo
data the page replays. The simulation engine is C# and is **not** part of this repository.

Open the page, press START, and you get the real map and the real interface. The numbers on the panels are
recorded from the real engine. The simulation itself (orders, turns, battles) runs in the phone build, not
here yet: moving the engine into the browser is a separate job.

- `index.html` — the page
- `app.js`, `map.js`, `ar.js`, `bridge.js`, `styles.css` — the client
- `world-2026.gsmap`, `world-1936.gsmap` — the two worlds (4558 and 4576 provinces)
- `fixtures-2026/` — payloads recorded from the real simulation

Map data: Natural Earth (public domain).
