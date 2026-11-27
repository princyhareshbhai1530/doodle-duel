"""Server tests. Gemini is always mocked; nothing here touches the network."""

import asyncio
import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


class RateLimited(Exception):
    code = 429


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.setattr(server, "RETRY_DELAY_S", 0)
    server.QUEUE.clear()
    yield
    server.QUEUE.clear()


@pytest.fixture
def client():
    return TestClient(server.app)


def fake_generate(payloads):
    """Replace server._generate with a stub that returns/raises items in order."""
    calls = {"n": 0}

    async def _gen(contents, schema, system, temperature):
        i = min(calls["n"], len(payloads) - 1)
        calls["n"] += 1
        item = payloads[i]
        if isinstance(item, BaseException):
            raise item
        if callable(item):
            return await item()
        return item if isinstance(item, str) else json.dumps(item)

    return _gen, calls


def post_image(client, data=PNG, name="doodle.png", ctype="image/png"):
    return client.post("/api/card", files={"image": (name, data, ctype)})


# --- health -----------------------------------------------------------------

def test_health_reports_config(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["gemini_configured"] is True
    assert body["model"] == server.DEFAULT_MODEL
    assert isinstance(body["lan_ip"], str) and body["lan_ip"]
    assert "test-key-not-real" not in r.text


def test_health_without_key(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-custom")
    body = client.get("/api/health").json()
    assert body["gemini_configured"] is False
    assert body["model"] == "gemini-custom"


# --- card validation --------------------------------------------------------

def test_card_clamps_numbers_and_adds_identity(client, monkeypatch):
    gen, _ = fake_generate([{
        "name": "Big Spiky Boi", "what_it_is": "a spiky ink monster", "element": "Ink",
        "hp": 999, "attack": -4, "defense": "70", "speed": 3.6,
        "signature_move": "Pointy Poke", "weakness": "Snack",
        "flavor_text": "Very pointy.", "drawing_review": "Great spikes!",
    }])
    monkeypatch.setattr(server, "_generate", gen)
    r = post_image(client)
    assert r.status_code == 200, r.text
    card = r.json()
    assert card["hp"] == 140
    assert card["attack"] == 10
    assert card["defense"] == 30
    assert card["speed"] == 4
    assert len(card["id"]) == 36
    assert card["created_at"]


def test_card_fixes_bad_element_and_weakness(client, monkeypatch):
    gen, _ = fake_generate([{
        "name": "Plasma Pal", "what_it_is": "glowing blob", "element": "Plasma",
        "hp": 100, "attack": 20, "defense": 10, "speed": 5,
        "signature_move": "Glow Up", "weakness": "Plasma",
        "flavor_text": "Glows.", "drawing_review": "Nice glow.",
    }])
    monkeypatch.setattr(server, "_generate", gen)
    card = post_image(client).json()
    assert card["element"] in server.ELEMENTS
    assert card["weakness"] in server.ELEMENTS
    assert card["weakness"] != card["element"]


def test_card_forces_weakness_different_from_element(client, monkeypatch):
    gen, _ = fake_generate([{
        "name": "Cup", "what_it_is": "a coffee cup", "element": "caffeine",
        "hp": 90, "attack": 20, "defense": 10, "speed": 5,
        "signature_move": "Hot Spill", "weakness": "Caffeine",
        "flavor_text": "Hot.", "drawing_review": "Cozy.",
    }])
    monkeypatch.setattr(server, "_generate", gen)
    card = post_image(client).json()
    assert card["element"] == "Caffeine"
    assert card["weakness"] != "Caffeine"


def test_card_trims_long_strings(client, monkeypatch):
    long = " ".join(["word"] * 60)
    gen, _ = fake_generate([{
        "name": "The Extremely Long Named Monster Of Doom", "what_it_is": long, "element": "Chaos",
        "hp": 80, "attack": 20, "defense": 10, "speed": 5,
        "signature_move": "A Move With Far Too Many Words", "weakness": "Gloom",
        "flavor_text": long, "drawing_review": long,
    }])
    monkeypatch.setattr(server, "_generate", gen)
    card = post_image(client).json()
    assert len(card["name"].split()) <= 4
    assert len(card["what_it_is"].split()) <= 6
    assert len(card["signature_move"].split()) <= 4
    assert len(card["flavor_text"].split()) <= 20
    assert len(card["flavor_text"]) <= 140


def test_card_missing_fields_still_valid():
    card = server.validate_card({"element": "Gloom"})
    assert card["name"] == "Mysterious Smudge"
    for key, (lo, hi) in server.STAT_RANGES.items():
        assert lo <= card[key] <= hi
    assert card["weakness"] != card["element"]


# --- Gemini retry / errors --------------------------------------------------

def test_rate_limit_retries_once_then_friendly_error(client, monkeypatch):
    gen, calls = fake_generate([RateLimited("429 RESOURCE_EXHAUSTED"), RateLimited("429 RESOURCE_EXHAUSTED")])
    monkeypatch.setattr(server, "_generate", gen)
    r = post_image(client)
    assert r.status_code == 503
    assert r.json()["error"] == "Gemini is catching its breath. Try again in a few seconds."
    assert calls["n"] == 2


class Overloaded(Exception):
    code = 503


def test_overloaded_model_retries_then_friendly_error(client, monkeypatch):
    gen, calls = fake_generate([Overloaded("503 UNAVAILABLE"), Overloaded("503 UNAVAILABLE")])
    monkeypatch.setattr(server, "_generate", gen)
    r = post_image(client)
    assert r.status_code == 503
    assert "catching its breath" in r.json()["error"]
    assert calls["n"] == 2


def test_rate_limit_then_success(client, monkeypatch):
    gen, calls = fake_generate([RateLimited("429"), {"name": "Okay", "element": "Spark", "weakness": "Ink"}])
    monkeypatch.setattr(server, "_generate", gen)
    r = post_image(client)
    assert r.status_code == 200
    assert r.json()["element"] == "Spark"
    assert calls["n"] == 2


def test_timeout_retries_then_friendly_error(client, monkeypatch):
    async def slow():
        await asyncio.sleep(1)
        return "{}"

    gen, calls = fake_generate([slow, slow])
    monkeypatch.setattr(server, "_generate", gen)
    monkeypatch.setattr(server, "GEMINI_TIMEOUT_S", 0.05)
    r = post_image(client)
    assert r.status_code == 503
    assert "catching its breath" in r.json()["error"]
    assert calls["n"] == 2


def test_no_key_returns_setup_message(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    r = post_image(client)
    assert r.status_code == 503
    assert "GEMINI_API_KEY" in r.json()["error"]


# --- file type and size -----------------------------------------------------

def test_rejects_non_image(client):
    r = post_image(client, data=b"hello, not a picture", name="notes.txt", ctype="text/plain")
    assert r.status_code == 415


def test_rejects_disguised_file(client):
    r = post_image(client, data=b"GIF89a" + b"\x00" * 40, name="fake.png", ctype="image/png")
    assert r.status_code == 415


def test_rejects_over_8mb(client):
    big = JPEG + b"\x00" * (8 * 1024 * 1024)
    r = post_image(client, data=big, name="big.jpg", ctype="image/jpeg")
    assert r.status_code == 413


def test_accepts_jpeg_webp_heic_magic():
    assert server.sniff_image(JPEG) == "image/jpeg"
    assert server.sniff_image(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert server.sniff_image(b"\x00\x00\x00\x18ftypheic\x00\x00") == "image/heic"


# --- commentary -------------------------------------------------------------

P1 = {"id": "a", "name": "Sir Snackalot", "element": "Snack", "signature_move": "Baguette Barrage"}
P2 = {"id": "b", "name": "Latte Lich", "element": "Caffeine", "signature_move": "Espresso Hex"}
LOG = [
    {"turn": 1, "attacker": "p2", "defender": "p1", "move": "Jitter Jab", "damage": 23, "crit": False, "superEffective": False, "signature": False, "defenderHpAfter": 95, "ko": False},
    {"turn": 2, "attacker": "p1", "defender": "p2", "move": "Crumb Toss", "damage": 30, "crit": False, "superEffective": True, "signature": False, "defenderHpAfter": 66, "ko": False},
    {"turn": 3, "attacker": "p2", "defender": "p1", "move": "Espresso Hex", "damage": 46, "crit": True, "superEffective": False, "signature": True, "defenderHpAfter": 49, "ko": False},
    {"turn": 4, "attacker": "p1", "defender": "p2", "move": "Baguette Barrage", "damage": 70, "crit": False, "superEffective": True, "signature": True, "defenderHpAfter": 0, "ko": True},
]


def post_commentary(client):
    return client.post("/api/commentary", json={"p1": P1, "p2": P2, "log": LOG, "winner": "p1"})


def test_commentary_pads_short_answer(client, monkeypatch):
    gen, calls = fake_generate([{"lines": ["Line one!", "Line two!"], "finale": "Snackalot wins!"}])
    monkeypatch.setattr(server, "_generate", gen)
    body = post_commentary(client).json()
    assert calls["n"] == 1  # one call per battle
    assert len(body["lines"]) == len(LOG)
    assert body["lines"][:2] == ["Line one!", "Line two!"]
    assert "Espresso Hex" in body["lines"][2]
    assert "Latte Lich is DOWN!" in body["lines"][3]
    assert body["finale"] == "Snackalot wins!"


def test_commentary_trims_long_answer(client, monkeypatch):
    lines = [f"Line {i}!" for i in range(9)] + [" ".join(["wow"] * 40)]
    gen, _ = fake_generate([{"lines": [" ".join(["wow"] * 40)] + lines, "finale": ""}])
    monkeypatch.setattr(server, "_generate", gen)
    body = post_commentary(client).json()
    assert len(body["lines"]) == len(LOG)
    assert all(len(l.split()) <= 18 for l in body["lines"])
    assert "Sir Snackalot" in body["finale"]


def test_commentary_falls_back_to_templates(client, monkeypatch):
    gen, _ = fake_generate([RuntimeError("boom")])
    monkeypatch.setattr(server, "_generate", gen)
    body = post_commentary(client).json()
    assert body["lines"][0] == "Latte Lich uses Jitter Jab for 23!"
    assert body["lines"][1] == "Sir Snackalot uses Crumb Toss for 30! Super effective!"
    assert body["lines"][2].startswith("SIGNATURE MOVE! Latte Lich unleashes Espresso Hex for 46!")
    assert "Critical hit!" in body["lines"][2]
    assert body["finale"]


def test_commentary_rate_limited_still_plays(client, monkeypatch):
    gen, calls = fake_generate([RateLimited("429"), RateLimited("429")])
    monkeypatch.setattr(server, "_generate", gen)
    r = post_commentary(client)
    assert r.status_code == 200
    assert len(r.json()["lines"]) == len(LOG)
    assert calls["n"] == 2


def test_commentary_without_key_uses_templates(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    body = post_commentary(client).json()
    assert len(body["lines"]) == len(LOG)


def test_commentary_bad_body(client):
    r = client.post("/api/commentary", content=b"not json", headers={"Content-Type": "application/json"})
    assert r.status_code == 400


# --- queue ------------------------------------------------------------------

def test_queue_add_list_take(client):
    card = {"name": "Phone Pal", "element": "Gloom", "weakness": "Spark", "hp": 999}
    r = client.post("/api/queue", json={"nickname": "Scribbles the Great", "card": card, "image": "data:image/jpeg;base64,AAAA"})
    assert r.status_code == 200, r.text
    entry_id = r.json()["id"]
    assert r.json()["position"] == 1

    q = client.get("/api/queue").json()["queue"]
    assert len(q) == 1
    assert q[0]["nickname"] == "Scribbles"
    assert q[0]["card"]["hp"] == 140
    assert q[0]["image"].startswith("data:image/jpeg")

    assert client.delete(f"/api/queue/{entry_id}").status_code == 200
    assert client.get("/api/queue").json()["queue"] == []
    assert client.delete(f"/api/queue/{entry_id}").status_code == 404


def test_queue_requires_nickname(client):
    r = client.post("/api/queue", json={"nickname": "  ", "card": {"name": "X"}})
    assert r.status_code == 400


def test_queue_drops_unsafe_image(client):
    r = client.post("/api/queue", json={"nickname": "Bo", "card": {"name": "X"}, "image": "javascript:alert(1)"})
    assert r.status_code == 200
    assert client.get("/api/queue").json()["queue"][0]["image"] is None


def test_static_index_served(client):
    r = client.get("/")
    assert r.status_code == 200
    assert "DOODLE" in r.text or "Doodle Duel" in r.text
