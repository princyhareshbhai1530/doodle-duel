# Doodle Duel

Draw a monster on paper (or point the camera at any object), and Google Gemini prints it as a collectible battle card. Two cards then fight in an arcade arena while Gemini commentates like a hyped sports announcer, read aloud by the browser.

Built for the GDG Code Jam at Seneca Polytechnic.

![Screenshot: the battle screen on a projector](docs/screenshot.png)
<!-- Placeholder: drop a real screenshot at docs/screenshot.png before demo day. -->

## Run it on Windows

You need Python 3.12.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Open `.env` and paste a free Gemini API key from <https://aistudio.google.com/apikey> after `GEMINI_API_KEY=`. The key stays on the server. It is never sent to the browser, logged, or shown on screen.

```powershell
uvicorn server:app --host 0.0.0.0 --port 8000
```

Open <http://localhost:8000> on the laptop connected to the projector. Use Chrome or Edge so the webcam and the announcer voice both work.

No key, no Wi-Fi, no camera? Press **Demo mode**. It plays a full card reveal, VS screen, battle and winner with two built-in monsters (Sir Snackalot and Latte Lich) and needs no network or Gemini at all.

## How phones join

The lobby shows a QR code that points to `http://<laptop's Wi-Fi address>:8000/?join=1`. On a phone on the same Wi-Fi, scan it, snap a doodle, type a one-word nickname and press **Send to the big screen**. The card lands in **Waiting challengers** on the projector (the projector checks the queue every 2 seconds). Click a challenger to pull them into a slot, or press **Next challenger** after a fight to bring in the first one in line.

If phones can't reach the laptop (guest Wi-Fi often blocks this), everything still works from the laptop alone. If Windows asks whether to allow Python on the network, allow it on private networks.

## Who decides the fight

**Code decides. Gemini narrates.**

- `static/battle.js` runs the whole fight before anything appears on screen. It uses a seeded random number generator (mulberry32) whose seed is a hash of the two card IDs, so the same matchup always gives the same result. Rematches add a round number to the seed.
- Faster card goes first (ties: more HP, then Player 1). Damage is `round(attack × 0.85–1.15 − defense / 2)`, at least 3. Crits (15%) do ×1.6, hitting the defender's weakness does ×1.5, and each card's 3rd attack is its signature move at ×1.3. Each card attacks up to 8 times; if both are still standing, the higher HP percentage wins.
- Gemini gets the finished battle log in one call and writes one announcer line per turn plus a finale. It can't change the result. If the call fails or returns the wrong number of lines, the server fills the gaps with template lines built from the log, so the fight always plays.
- Card stats come from Gemini looking at the photo (spikes and teeth raise attack, armor raises defense, wings raise speed, size raises HP), then the server clamps every number to its range and fixes any invalid element.

## Controls

| Where | What |
| --- | --- |
| Lobby | **Snap your doodle** opens the webcam. **Pick a photo** uploads a file instead. |
| Battle | **Space** or **Skip** fast-forwards the fight. |
| Winner | **Next challenger** keeps the winner as Champion (king of the hill). **Rematch** replays with a new seed. **New game** clears both slots. |
| Anywhere | **Sound on/off** mutes effects and the announcer voice. Captions are always on screen. |

Every card printed today is taped to the **Hall of Fame** wall (stored in the browser's localStorage), sorted by wins. The current champion wears the crown.

## 60-second demo script

1. "Two volunteers: you have 20 seconds to draw a monster on this sticky note."
2. Snap both; the cards print on the projector.
3. FIGHT. Let the announcer voice carry it.
4. Winner screen: "Next challenger? Scan the QR and send your doodle."

## Tests

```powershell
python -m pytest -q
```

The server tests mock Gemini and never touch the network. They cover health, card clamping and validation, the 429 retry and friendly error, commentary padding and template fallback, file type and size limits, and the phone queue.

For the battle engine, open `tests/battle.test.html` in a browser (or visit <http://localhost:8000/tests/battle.test.html> while the server runs). Every line should be green.

## Files

```
server.py              FastAPI app, Gemini calls, validation, queue, static files
static/index.html      every screen (single page)
static/styles.css      the sketchbook-arcade look
static/app.js          UI flow, camera, screens, Hall of Fame, phone join
static/battle.js       deterministic battle engine (no AI)
static/sfx.js          WebAudio sound effects (no audio files)
static/samples.js      the two demo monsters as SVG doodles + their cards
tests/test_server.py   pytest, Gemini mocked
tests/battle.test.html battle-engine checks
```

## Troubleshooting

- **"Gemini is catching its breath"**: the free tier hit its per-minute limit. Wait a few seconds and snap again, or switch to Demo mode.
- **Camera blocked**: the webcam only works on `localhost` or HTTPS. On phones the page uses the phone's own camera app through the file picker instead.
- **No announcer voice**: check the mute button and the laptop volume. Chrome and Edge ship good English voices; captions show every line regardless.
- **Different model**: set `GEMINI_MODEL` in `.env` (default `gemini-3.5-flash`).
