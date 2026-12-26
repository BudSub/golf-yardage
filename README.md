# Golf GPS

Personal golf yardage app. Static files, no build step, no accounts. Scores and settings stay on the phone.

- Run the logic tests: `npm test`
- Try it on a computer: `python3 -m http.server 8000`, then open `http://localhost:8000`
- On a phone it must be served over HTTPS, or GPS will not work.
- After changing any file, bump `VERSION` in `sw.js`, or phones keep the old copy.

Course positions: © OpenStreetMap contributors, ODbL. Map library: Leaflet (licence in `vendor/`). Satellite imagery: Esri, setup screen only, not available offline.
