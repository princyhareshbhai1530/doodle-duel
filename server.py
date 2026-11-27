"""Doodle Duel server.

FastAPI app that turns doodle photos into battle cards with Gemini, writes
announcer commentary for battles the browser already decided, keeps a small
in-memory queue of challengers sent from phones, and serves the static UI.

Run:  uvicorn server:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import socket
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, File, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

load_dotenv()

log = logging.getLogger("doodle-duel")
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

DEFAULT_MODEL = "gemini-3.5-flash"
MAX_IMAGE_BYTES = 8 * 1024 * 1024
GEMINI_TIMEOUT_S = float(os.getenv("GEMINI_TIMEOUT", "25"))
RETRY_DELAY_S = 2.0

BUSY_MESSAGE = "Gemini is catching its breath. Try again in a few seconds."
NOT_CONFIGURED_MESSAGE = (
    "Gemini isn't set up on this laptop yet. Add GEMINI_API_KEY to .env and restart, "
    "or press Demo mode."
)

ELEMENTS = ["Ink", "Chaos", "Snack", "Caffeine", "Spark", "Gloom"]
# Used when the model gives no usable weakness. Every element maps to a different one.
DEFAULT_WEAKNESS = {
    "Ink": "Snack",      # greasy fingers smudge ink
    "Chaos": "Gloom",    # gloom smothers the party
    "Snack": "Chaos",    # chaos knocks the plate over
    "Caffeine": "Gloom", # the 3 pm crash
    "Spark": "Ink",      # ink blots out the light
    "Gloom": "Spark",    # a spark cheers anyone up
}

STAT_RANGES = {
    "hp": (60, 140),
    "attack": (10, 40),
    "defense": (5, 30),
    "speed": (1, 10),
}

# (max words, max characters)
TEXT_LIMITS = {
    "name": (4, 32),
    "what_it_is": (6, 48),
    "signature_move": (4, 32),
    "flavor_text": (20, 140),
    "drawing_review": (24, 150),
}

TEXT_FALLBACKS = {
    "name": "Mysterious Smudge",
    "what_it_is": "a blurry little smudge",
    "signature_move": "Sudden Smear",
    "flavor_text": "Nobody knows where it came from. Not even the eraser.",
    "drawing_review": "Bold, mysterious, and very much a smudge. We respect it.",
}


def gemini_model() -> str:
    return os.getenv("GEMINI_MODEL", "").strip() or DEFAULT_MODEL


def gemini_configured() -> bool:
    return bool(os.getenv("GEMINI_API_KEY", "").strip())


def lan_ip() -> str:
    """Best guess at this laptop's Wi-Fi address. The UDP connect sends no packets."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
        if ip:
            return ip
    except OSError:
        pass
    return "127.0.0.1"


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

def _to_int(value: Any, default: int) -> int:
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        try:
            return int(round(value))
        except (OverflowError, ValueError):
            return default
    if isinstance(value, str):
        m = re.search(r"-?\d+(\.\d+)?", value)
        if m:
            return int(round(float(m.group(0))))
    return default


def clamp(value: Any, lo: int, hi: int) -> int:
    n = _to_int(value, (lo + hi) // 2)
    return max(lo, min(hi, n))


def trim_text(value: Any, max_words: int, max_chars: int, fallback: str) -> str:
    if not isinstance(value, str):
        value = "" if value is None else str(value)
    text = re.sub(r"\s+", " ", value).strip()
    if not text:
        return fallback
    words = text.split(" ")
    if len(words) > max_words:
        text = " ".join(words[:max_words])
    if len(text) > max_chars:
        cut = text[:max_chars]
        if " " in cut:
            cut = cut.rsplit(" ", 1)[0]
        text = cut
    return text.strip(" ,;:-") or fallback


def normalize_element(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    v = value.strip().lower()
    for el in ELEMENTS:
        if v == el.lower():
            return el
    for el in ELEMENTS:  # e.g. "Snack type", "caffeinated"
        if el.lower() in v or v.startswith(el.lower()[:4]):
            return el
    return None


def validate_card(raw: Any, keep_identity: bool = False) -> dict:
    """Force any model (or client) output into a legal card."""
    if not isinstance(raw, dict):
        raw = {}
    card: dict[str, Any] = {}
    for key, (max_words, max_chars) in TEXT_LIMITS.items():
        card[key] = trim_text(raw.get(key), max_words, max_chars, TEXT_FALLBACKS[key])

    element = normalize_element(raw.get("element")) or "Ink"
    weakness = normalize_element(raw.get("weakness"))
    if weakness is None or weakness == element:
        weakness = DEFAULT_WEAKNESS[element]
    card["element"] = element
    card["weakness"] = weakness

    for key, (lo, hi) in STAT_RANGES.items():
        card[key] = clamp(raw.get(key), lo, hi)

    if keep_identity and isinstance(raw.get("id"), str) and re.fullmatch(r"[0-9a-fA-F-]{8,40}", raw["id"]):
        card["id"] = raw["id"]
    else:
        card["id"] = str(uuid.uuid4())
    created = raw.get("created_at") if keep_identity else None
    if isinstance(created, str) and len(created) <= 40:
        card["created_at"] = created
    else:
        card["created_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return card


def sniff_image(data: bytes) -> str | None:
    """Return a MIME type from magic bytes, or None if it isn't an allowed image."""
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand in (b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis"):
            return "image/heic"
        if brand in (b"mif1", b"msf1", b"heif"):
            return "image/heif"
    return None


# ---------------------------------------------------------------------------
# Gemini
# ---------------------------------------------------------------------------

class GeminiBusy(Exception):
    """Rate limited or timed out twice."""


class GeminiFailed(Exception):
    """Any other failure talking to Gemini."""


_client = None


def get_client():
    global _client
    if _client is None:
        from google import genai  # imported lazily so tests never need a key

        _client = genai.Client(api_key=os.environ["GEMINI_API_KEY"].strip())
    return _client


def _is_rate_limit(exc: Exception) -> bool:
    """429 (free-tier limit) or 503 (model overloaded): both are worth one retry."""
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code in (429, 503):
        return True
    text = str(exc)
    return any(s in text for s in ("429", "RESOURCE_EXHAUSTED", "503", "UNAVAILABLE"))


async def _generate(contents: list, schema: dict, system: str, temperature: float) -> str:
    """One raw Gemini call. Returns the response text (JSON). Tests replace this."""
    from google.genai import types

    client = get_client()
    resp = await client.aio.models.generate_content(
        model=gemini_model(),
        contents=contents,
        config=types.GenerateContentConfig(
            system_instruction=system,
            response_mime_type="application/json",
            response_schema=schema,
            temperature=temperature,
        ),
    )
    return resp.text or ""


async def gemini_json(contents: list, schema: dict, system: str, temperature: float = 0.9) -> dict:
    """Call Gemini for JSON, retrying once after a 429 or timeout."""
    for attempt in range(2):
        try:
            text = await asyncio.wait_for(
                _generate(contents, schema, system, temperature), timeout=GEMINI_TIMEOUT_S
            )
        except asyncio.TimeoutError:
            reason = "timeout"
        except Exception as exc:  # noqa: BLE001 - SDK raises several types
            if _is_rate_limit(exc):
                reason = "rate limit"
            else:
                log.warning("Gemini call failed: %s", type(exc).__name__)
                raise GeminiFailed(type(exc).__name__) from exc
        else:
            try:
                data = json.loads(text)
            except json.JSONDecodeError as exc:
                raise GeminiFailed("bad json") from exc
            if not isinstance(data, dict):
                raise GeminiFailed("not an object")
            return data
        if attempt == 0:
            log.info("Gemini %s, retrying in %.0fs", reason, RETRY_DELAY_S)
            await asyncio.sleep(RETRY_DELAY_S)
    raise GeminiBusy()


CARD_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "name": {"type": "STRING"},
        "what_it_is": {"type": "STRING"},
        "element": {"type": "STRING", "enum": ELEMENTS},
        "hp": {"type": "INTEGER"},
        "attack": {"type": "INTEGER"},
        "defense": {"type": "INTEGER"},
        "speed": {"type": "INTEGER"},
        "signature_move": {"type": "STRING"},
        "weakness": {"type": "STRING", "enum": ELEMENTS},
        "flavor_text": {"type": "STRING"},
        "drawing_review": {"type": "STRING"},
    },
    "required": [
        "name", "what_it_is", "element", "hp", "attack", "defense", "speed",
        "signature_move", "weakness", "flavor_text", "drawing_review",
    ],
    "propertyOrdering": [
        "what_it_is", "name", "element", "hp", "attack", "defense", "speed",
        "signature_move", "weakness", "flavor_text", "drawing_review",
    ],
}

CARD_SYSTEM = """You are the card printer for DOODLE DUEL, a live party game at a student code jam.
Someone drew a monster on paper, or pointed the camera at an object. Turn what you see into a
collectible battle card.

Rules:
- what_it_is: an honest 3-6 word description of what is actually in the photo.
- name: a fun 1-4 word monster name.
- element: one of Ink, Chaos, Snack, Caffeine, Spark, Gloom. Pick by what you see: pen-heavy
  drawings or blots are Ink, messy scribbles are Chaos, food is Snack, coffee/tea/energy drinks
  are Caffeine, electricity/lightning/screens/bright colors are Spark, sad, dark or ghostly
  things are Gloom. Objects count too: a coffee cup is Caffeine.
- Base stats on what is visible:
  attack 10-40: spikes, teeth, claws, horns, weapons push it up.
  defense 5-30: shells, armor, helmets, thick outlines push it up.
  speed 1-10: wings, many legs, motion lines push it up.
  hp 60-140: bigger drawings and denser scribbling push it up.
  Make the stats feel earned and varied, not all maxed out.
- signature_move: 2-4 words, themed on the drawing.
- weakness: one element that is different from its own element.
- flavor_text: at most 20 words, funny, like the text on a trading card.
- drawing_review: one playful, kind line about the drawing skill. Never mean.
- Keep everything PG and kind. If a person is in the photo, make the card about the drawing or
  object only. Never comment on anyone's appearance, body, clothing or identity.
- If the image is blank, dark or unreadable, still return a valid card named
  "Mysterious Smudge" with low stats.
Return only the JSON object."""


COMMENTARY_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "lines": {"type": "ARRAY", "items": {"type": "STRING"}},
        "finale": {"type": "STRING"},
    },
    "required": ["lines", "finale"],
}

COMMENTARY_SYSTEM = """You are the announcer for DOODLE DUEL, a fighting game where hand-drawn
monsters battle on a projector in front of a cheering student audience. Your voice is an
over-the-top fighting-game / sports announcer: loud, punchy, funny, family friendly.

You will receive both cards and the battle log. The result is already decided by the game code.
Write exactly one line per log entry, in order, and one finale line.
- Each line at most 18 words. The finale at most 22 words.
- Describe ONLY what that log entry says: who attacked, the move name, the damage number,
  whether it was a critical hit, super effective, a signature move, or a knockout.
- Use the monster names. Mention the damage number in most lines.
- Never invent extra hits, misses, dodges, healing, or a different winner.
- The finale crowns the winner named in the input.
Return only the JSON object."""


def _turn_name(entry: dict, key: str, names: dict) -> str:
    return names.get(entry.get(key), "The challenger")


def template_line(entry: dict, names: dict) -> str:
    attacker = _turn_name(entry, "attacker", names)
    defender = _turn_name(entry, "defender", names)
    move = trim_text(entry.get("move"), 4, 32, "a wild swing")
    dmg = _to_int(entry.get("damage"), 0)
    if entry.get("signature"):
        line = f"SIGNATURE MOVE! {attacker} unleashes {move} for {dmg}!"
    else:
        line = f"{attacker} uses {move} for {dmg}!"
    if entry.get("crit"):
        line += " Critical hit!"
    if entry.get("superEffective"):
        line += " Super effective!"
    if entry.get("ko"):
        line += f" {defender} is DOWN!"
    return line


def template_finale(winner_name: str) -> str:
    return f"{winner_name} takes the crown! What a duel, folks!"


def _card_names(p1: dict, p2: dict) -> dict:
    n1 = trim_text(p1.get("name"), 4, 32, "Player One")
    n2 = trim_text(p2.get("name"), 4, 32, "Player Two")
    if n1 == n2:
        n1, n2 = f"{n1} (P1)", f"{n2} (P2)"
    return {"p1": n1, "p2": n2}


def fix_commentary(data: Any, log_entries: list, names: dict, winner: str) -> dict:
    """Exactly one line per turn; pad from templates, trim extras, cap word counts."""
    lines_in = data.get("lines") if isinstance(data, dict) else None
    if not isinstance(lines_in, list):
        lines_in = []
    out = []
    for i, entry in enumerate(log_entries):
        candidate = lines_in[i] if i < len(lines_in) else None
        text = trim_text(candidate, 18, 140, "") if isinstance(candidate, str) else ""
        out.append(text or template_line(entry, names))
    finale_in = data.get("finale") if isinstance(data, dict) else None
    finale = trim_text(finale_in, 22, 160, "") if isinstance(finale_in, str) else ""
    return {"lines": out, "finale": finale or template_finale(names.get(winner, "Our winner"))}


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

app = FastAPI(title="Doodle Duel")

QUEUE: list[dict] = []
QUEUE_MAX = 24
QUEUE_TTL_S = 60 * 60


def error(status: int, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": message})


@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "gemini_configured": gemini_configured(),
        "model": gemini_model(),
        "lan_ip": lan_ip(),
        "port": int(os.getenv("PORT", "8000")),
    }


@app.post("/api/card")
async def make_card(image: UploadFile = File(...)):
    data = await image.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        return error(413, "That photo is over 8 MB. Try a smaller one.")
    if not data:
        return error(400, "The photo was empty. Snap it again.")
    mime = sniff_image(data)
    if mime is None:
        return error(415, "That file isn't a photo we can read. Use JPEG, PNG, WebP or HEIC.")
    if not gemini_configured():
        return error(503, NOT_CONFIGURED_MESSAGE)

    from google.genai import types

    contents = [
        types.Part.from_bytes(data=data, mime_type=mime),
        "Print the battle card for this doodle.",
    ]
    try:
        raw = await gemini_json(contents, CARD_SCHEMA, CARD_SYSTEM, temperature=1.0)
    except GeminiBusy:
        return error(503, BUSY_MESSAGE)
    except GeminiFailed:
        return error(502, "Gemini couldn't read that one. Snap it again with more light.")
    return validate_card(raw)


@app.post("/api/commentary")
async def commentary(request: Request):
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        return error(400, "Send the two cards and the battle log as JSON.")
    if not isinstance(body, dict):
        return error(400, "Send the two cards and the battle log as JSON.")
    p1 = body.get("p1") if isinstance(body.get("p1"), dict) else {}
    p2 = body.get("p2") if isinstance(body.get("p2"), dict) else {}
    log_entries = body.get("log") if isinstance(body.get("log"), list) else []
    log_entries = [e for e in log_entries[:40] if isinstance(e, dict)]
    winner = body.get("winner") if body.get("winner") in ("p1", "p2") else "p1"
    names = _card_names(p1, p2)

    if not gemini_configured() or not log_entries:
        return fix_commentary({}, log_entries, names, winner)

    summary = {
        "p1": {k: p1.get(k) for k in ("name", "element", "signature_move", "weakness")} | {"name": names["p1"]},
        "p2": {k: p2.get(k) for k in ("name", "element", "signature_move", "weakness")} | {"name": names["p2"]},
        "winner": names[winner],
        "log": [
            {
                "turn": e.get("turn"),
                "attacker": names.get(e.get("attacker"), "?"),
                "defender": names.get(e.get("defender"), "?"),
                "move": e.get("move"),
                "damage": e.get("damage"),
                "crit": bool(e.get("crit")),
                "superEffective": bool(e.get("superEffective")),
                "signature": bool(e.get("signature")),
                "defenderHpAfter": e.get("defenderHpAfter"),
                "ko": bool(e.get("ko")),
            }
            for e in log_entries
        ],
    }
    prompt = (
        f"Write exactly {len(log_entries)} lines (one per log entry) and a finale.\n"
        + json.dumps(summary, ensure_ascii=False)
    )
    try:
        data = await gemini_json([prompt], COMMENTARY_SCHEMA, COMMENTARY_SYSTEM, temperature=1.0)
    except (GeminiBusy, GeminiFailed):
        data = {}
    return fix_commentary(data, log_entries, names, winner)


def _prune_queue() -> None:
    cutoff = time.time() - QUEUE_TTL_S
    QUEUE[:] = [q for q in QUEUE if q["ts"] >= cutoff][-QUEUE_MAX:]


@app.post("/api/queue")
async def queue_add(request: Request):
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        return error(400, "Send your nickname and card as JSON.")
    if not isinstance(body, dict) or not isinstance(body.get("card"), dict):
        return error(400, "Send your nickname and card as JSON.")
    nickname = body.get("nickname")
    nickname = re.sub(r"[^\w'-]", "", nickname.split()[0])[:16] if isinstance(nickname, str) and nickname.split() else ""
    if not nickname:
        return error(400, "Add a one-word nickname first.")
    image = body.get("image")
    if not (isinstance(image, str) and re.match(r"^data:image/(jpeg|png|webp);base64,", image)):
        image = None
    elif len(image) > 1_500_000:
        return error(413, "That photo is too big to send. Try again.")
    card = validate_card(body["card"], keep_identity=True)
    entry = {"id": str(uuid.uuid4()), "nickname": nickname, "card": card, "image": image, "ts": time.time()}
    _prune_queue()
    if len(QUEUE) >= QUEUE_MAX:
        QUEUE.pop(0)
    QUEUE.append(entry)
    return {"ok": True, "id": entry["id"], "position": len(QUEUE)}


@app.get("/api/queue")
async def queue_list():
    _prune_queue()
    return {"queue": QUEUE}


@app.delete("/api/queue/{entry_id}")
async def queue_take(entry_id: str):
    for i, q in enumerate(QUEUE):
        if q["id"] == entry_id:
            QUEUE.pop(i)
            return {"ok": True}
    return error(404, "That challenger already left the queue.")


@app.get("/tests/battle.test.html", include_in_schema=False)
async def battle_checks():
    """Battle-engine checks, runnable in any browser pointed at the server."""
    return FileResponse(BASE_DIR / "tests" / "battle.test.html", media_type="text/html")


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
