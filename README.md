<div align="center">

# ✏️ DOODLE DUEL ⚔️

### Your terrible doodles. Now with stats.

Draw a monster on any scrap of paper. Google Gemini prints it as a collectible battle card.<br>
Two cards fight on the big screen while Gemini commentates like it's the world championship.

[▶️ **Watch the 60-second video**]([https://youtu.be/Hud-Aw-auMI?si=NubKDZPyaCmAlAug]) · [🎮 **Play it**](#-run-it-in-2-minutes) · [🧠 **How it works**](#-code-decides-gemini-narrates)

<img src="docs/battle.gif" alt="Sir Snackalot and Latte Lich fighting, with damage numbers, a critical hit and announcer captions" width="820">

*Built in two hours at the **GDG on Campus Seneca Polytechnic Code Jam**, November 2026.*

</div>

---

## 🥪 Why this exists

Every hackathon has the same three projects: a chatbot, a to-do list, and another chatbot.

We asked a better question: **what if your terrible doodles could fight?**

Doodle Duel is a party game for a room full of people and one projector. Nobody needs to install anything, nobody needs to be good at drawing, and the worse your doodle, the funnier your card.

## 🎮 How a round goes

| | |
|---|---|
| **1. Draw** | Sketch a monster on a sticky note. Or point the camera at your coffee cup. Anything counts. |
| **2. Snap** | Gemini looks at it and prints a battle card: name, element, HP/ATK/DEF/SPD, a signature move, flavor text and a *Judge's note* reviewing your art. |
| **3. Fight** | Two cards slam onto a fighting-game VS screen. 3, 2, 1, FIGHT. |
| **4. Watch** | HP drains, crits shake the screen, "SUPER EFFECTIVE!" stamps across it, and the announcer reads every hit out loud. |
| **5. Next!** | The winner stays on as Champion. Anyone in the room can scan the QR code and send a challenger from their phone. |

<table>
<tr>
<td width="50%"><img src="docs/card.jpg" alt="Sir Snackalot's battle card printing"><br><sub><b>The card prints.</b> Gemini saw "sandwich knight drawn in marker" and made it a Snack type.</sub></td>
<td width="50%"><img src="docs/vs.jpg" alt="VS screen, Snack vs Caffeine"><br><sub><b>VS screen.</b> Snack vs Caffeine. Someone's lunch is about to get defended.</sub></td>
</tr>
<tr>
<td><img src="docs/winner.jpg" alt="Winner screen with confetti"><br><sub><b>Winner stays on.</b> Confetti, a spinning card and a finale line from the announcer.</sub></td>
<td><img src="docs/hall.jpg" alt="Hall of Fame wall"><br><sub><b>Hall of Fame.</b> Every monster printed today, sorted by wins. The champion wears the crown.</sub></td>
</tr>
</table>

### Meet the demo fighters

> **🥪 Sir Snackalot** · Snack type · *"Sworn to protect the lunchbox. Has never once been eaten. Yet."*
> Signature move: **Baguette Barrage**
>
> **☕ Latte Lich** · Caffeine type · *"Rose from the break room at 3 a.m. Feeds on unfinished assignments."*
> Signature move: **Espresso Hex**

---

## 🧠 Code decides. Gemini narrates.

The fun only works if the fight is fair, so the AI never picks the winner.

```
  📷 doodle ──► Gemini (vision) ──► battle card JSON ──► server clamps & validates every stat
                                                                │
  🃏 card A + 🃏 card B ──► battle.js (seeded, deterministic) ──► full fight log + winner
                                                                │
                              Gemini (one call) ◄───────────────┘
                                    │
                                    ▼
                  announcer line per turn ──► captions + browser voice 🎙️
```

**Gemini does the creative part:**
- **Reads the doodle.** Spikes and teeth raise attack, armor raises defense, wings raise speed, size raises HP. Objects count too: a coffee cup is a Caffeine type.
- **Writes the card**: name, element, signature move, flavor text, and a kind but honest *Judge's note* on your drawing.
- **Commentates the finished fight** in one call, one hype line per turn, describing only what the log says happened.

**Code does the fair part** ([`static/battle.js`](static/battle.js)):
- Seeded RNG (mulberry32) from a hash of both card IDs, so **the same matchup always gives the same result**. Rematches add a round number to the seed.
- Faster card attacks first. Damage = `round(ATK × 0.85–1.15 − DEF / 2)`, never below 3.
- 15% crits deal ×1.6. Hitting the defender's weakness is **SUPER EFFECTIVE** at ×1.5. Each card's 3rd attack is its signature move at ×1.3.
- Up to 8 attacks each; if both survive, the higher HP percentage wins.

**And the server keeps the model honest** ([`server.py`](server.py)):
- Every stat is clamped to its range; invalid elements are fixed; a card's weakness can never be its own element.
- If Gemini is rate-limited (429) it retries once, then shows a friendly *"Gemini is catching its breath"* message.
- If commentary fails or returns the wrong number of lines, template lines built from the fight log fill the gaps. **The fight always plays.**
- Kind by design: if a person appears in a photo, the card is about the drawing or object, never anyone's appearance.

The six elements: **Ink · Chaos · Snack · Caffeine · Spark · Gloom.**

---

## 🚀 Run it in 2 minutes

You need **Python 3.12** and a free Gemini API key from **[Google AI Studio](https://aistudio.google.com/apikey)** (personal Google account; you must be 18+ for a key).

```powershell
git clone https://github.com/YOUR_USERNAME/doodle-duel.git
cd doodle-duel
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env              # macOS/Linux: cp .env.example .env
```

Open `.env` and paste your key after `GEMINI_API_KEY=`. Then:

```powershell
uvicorn server:app --host 0.0.0.0 --port 8000
```

Open **http://localhost:8000** in Chrome or Edge (best webcam and announcer-voice support).

> 🔒 The key stays on the server. It's never sent to the browser, logged or shown on screen.

### No key? No Wi-Fi? No problem.

Press **Demo mode**. It plays a full card reveal, VS screen, battle and winner with Sir Snackalot and Latte Lich, with **no camera, no network and no Gemini**. The demo can't die on stage.

### Let the audience join from their phones

The lobby shows a QR code for `http://<laptop's Wi-Fi address>:8000/?join=1`. On the same Wi-Fi, people scan it, snap a doodle, type a nickname and hit **Send to the big screen**. Their card lands in **Waiting challengers** on the projector.

If the Wi-Fi blocks devices from seeing each other (common on guest networks), everything still works from the laptop alone. If Windows asks, allow Python on private networks.

---

## 🕹️ Controls

| Where | What |
| --- | --- |
| Lobby | **Snap your doodle** opens the webcam · **Pick a photo** uploads a file |
| Battle | **Space** or **Skip** fast-forwards |
| Winner | **Next challenger** (winner stays) · **Rematch** (new seed) · **New game** |
| Anywhere | **Sound on/off** mutes effects and the announcer. Captions are always on screen. |

## 🎤 60-second demo script

1. *"Two volunteers: you have 20 seconds to draw a monster on this sticky note."*
2. Snap both. The cards print on the projector.
3. **FIGHT.** Let the announcer carry it.
4. *"Next challenger? Scan the QR and send your doodle."*

---

## 🧪 Tests

```powershell
python -m pytest -q
```

**26 server tests**, with Gemini mocked and no network: health check, card clamping and validation, element and weakness fixes, the 429 retry and friendly error, commentary padding and template fallback, upload type and size limits, and the phone queue.

**Battle-engine checks:** open [`tests/battle.test.html`](tests/battle.test.html) in a browser (or http://localhost:8000/tests/battle.test.html while the server runs). It checks determinism, minimum damage, KO ending the fight, the 8-turn cap and the super-effective math. Every line should be green.

## 🗂️ Project layout

```
server.py               FastAPI app: Gemini calls, validation, phone queue, static files
static/
  index.html            every screen (single page)
  styles.css            the sketchbook-meets-arcade look
  app.js                game flow, camera, screens, Hall of Fame, phone join
  battle.js             deterministic battle engine (no AI)
  sfx.js                WebAudio sound effects (no audio files)
  samples.js            the two demo monsters as SVG doodles
tests/
  test_server.py        pytest, Gemini mocked
  battle.test.html      battle-engine checks in the browser
```

### API

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/api/health` | Server status, whether Gemini is configured, model, LAN address for the QR |
| `POST` | `/api/card` | Photo in → validated battle card out |
| `POST` | `/api/commentary` | Two cards + fight log in → one announcer line per turn + a finale |
| `POST` | `/api/queue` | A phone sends a challenger |
| `GET` | `/api/queue` | The projector checks who's waiting |
| `DELETE` | `/api/queue/{id}` | Pull a challenger into the fight |

### Configuration (`.env`)

| Variable | Default | |
| --- | --- | --- |
| `GEMINI_API_KEY` | *(required for real doodles)* | Free from AI Studio |
| `GEMINI_MODEL` | `gemini-3.5-flash` | Any Gemini model that accepts images |

---

## 🛠️ Troubleshooting

| Problem | Fix |
| --- | --- |
| *"Gemini is catching its breath"* | The free tier hit its per-minute limit. Wait a few seconds and snap again, or use Demo mode. |
| Camera blocked | The webcam only works on `localhost` or HTTPS. Phones use their own camera through the file picker instead. |
| No announcer voice | Check the mute button and laptop volume. Chrome and Edge ship good English voices. Captions show every line anyway. |
| Phones can't connect | Same Wi-Fi? Guest networks often block it. Play from the laptop. |

## 🎨 Design

The whole interface is **a kid's sketchbook that turned into an arcade fighting game**: graph-paper background with a red margin line, hand-inked outlines, washi-tape labels, marker handwriting, and loud arcade type for the big moments. Each element has its own color, motion carries every state change, and everything is sized to read from the back of a room. Reduced-motion settings are respected, and captions are always on screen so the voice is never the only way to follow a fight.

## 🏗️ Built with

**Google Gemini API** (vision + structured JSON output) · **Google AI Studio** · Python · FastAPI · plain HTML, CSS and JavaScript · WebAudio · Web Speech API

## 🙌 Credits

Made at the **GDG on Campus Seneca Polytechnic Code Jam** (Seneca HELIX, Toronto). Thanks to the organizers for the room, the Wi-Fi and the willingness to let sandwiches fight.

## 📄 License

MIT. Draw responsibly.

<div align="center">

**✏️ Draw it. 📷 Snap it. ⚔️ Fight it.**

</div>
