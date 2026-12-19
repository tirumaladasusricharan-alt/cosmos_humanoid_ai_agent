"""COSMOS for a cloud host such as Render.

The host has no speakers, microphone or desktop, so the visitor's browser plays her voice, listens, and sends the camera.
Laptop control (opening apps, reading the screen) exists only in cosmos_server.py.

Environment: COSMOS_PASSWORD (required: everyone who signs in shares one conversation and your Groq key), GROQ_API_KEY."""

import asyncio
import base64
import os
import secrets
import sys
import threading
import time

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)
os.chdir(BASE_DIR)
os.environ.setdefault("SDL_AUDIODRIVER", "dummy")

from fastapi import FastAPI, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles

import cosmos_ears
import cosmos_human_voice
import cosmos_sight
import jarvis_brain

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
lock = threading.Lock()
messages = [{"id": 1, "sender": "bot", "text": "Namaste Boss! Online and ready for your commands."}]
utterance = None          # what the browser should play: {id, text, words, audio}
audio = b""
turn = 0                  # a newer question cancels an older answer
busy = False
mic_enabled = True
quiet_at = 0.0            # when her current line will have finished playing
started = int(time.time())


@app.middleware("http")
async def sign_in(request: Request, call_next):
    if request.url.path == "/healthz":
        return await call_next(request)
    password = os.environ.get("COSMOS_PASSWORD", "")
    if not password:
        return Response("Set the COSMOS_PASSWORD environment variable to open COSMOS.", 503)
    kind, _, value = request.headers.get("authorization", "").partition(" ")
    given = ""
    if kind.lower() == "basic":
        try:
            given = base64.b64decode(value).decode("utf-8").partition(":")[2]
        except ValueError:
            pass
    if not secrets.compare_digest(given.encode(), password.encode()):
        return Response("Sign in to COSMOS.", 401, {"WWW-Authenticate": 'Basic realm="COSMOS", charset="UTF-8"'})
    return await call_next(request)


@app.get("/healthz")
def health():
    return {"ok": True}


def add_message(sender, text):
    messages.append({"id": messages[-1]["id"] + 1, "sender": sender, "text": text})
    del messages[:-60]


def say(text, mine=None):
    """Turn a line into voice and hand it to the browser, unless a newer question has arrived."""
    global utterance, audio, quiet_at
    spoken = cosmos_human_voice.humanize_spoken_text(text)
    try:
        sound = asyncio.run(asyncio.wait_for(cosmos_human_voice._synthesize(spoken), 25))
        data, words = sound.getvalue(), list(sound.words)
    except Exception as e:
        print(f"[COSMOS VOICE]: {e}; the browser will use its own voice", flush=True)
        data, words = b"", []
    with lock:
        if mine is not None and mine != turn:
            return
        add_message("bot", text)
        audio = data
        utterance = {"id": f"{started}-{messages[-1]['id']}", "text": spoken, "words": words, "audio": bool(data)}
        length = words[-1][0] + words[-1][1] if words else len(spoken.split()) * 0.4
        quiet_at = time.monotonic() + length + 1.5


def answer(query, mine):
    global busy
    try:
        reply = jarvis_brain.think(query, use_actions=False)
    except Exception as e:
        print(f"[COSMOS BRAIN]: {e}", flush=True)
        reply = "Sorry Boss, I lost my train of thought. Could you say that again?"
    say(reply or "Sorry Boss, I didn't catch that. Could you say it again?", mine)
    with lock:
        if mine == turn:
            busy = False


@app.post("/api/command")
@app.post("/api/query")
async def query(request: Request):
    data = await request.json()
    return ask(str(data.get("query") or data.get("command") or data.get("text") or ""))


def ask(text):
    global turn, busy
    text = text.strip()[:4000]
    if not text:
        return {"status": "empty"}
    with lock:
        turn += 1
        mine, busy = turn, True
        add_message("user", text)
    threading.Thread(target=answer, args=(text, mine), daemon=True).start()
    return {"status": "ok"}


STOP = {"stop", "wait", "enough", "quiet", "pause", "ok stop", "okay stop", "stop it", "stop cosmos", "cosmos stop", "aagu"}


@app.post("/api/hear")
async def hear(request: Request):
    """One spoken turn, as a WAV file from the browser."""
    if int(request.headers.get("content-length") or 0) > 1_500_000:
        return Response(status_code=413)
    sound = await request.body()
    text = await run_in_threadpool(cosmos_ears.transcribe_wav, sound)
    if not text or text.lower().strip(" .,!?") in STOP:
        return {"status": "empty", "text": text or ""}
    if utterance and time.monotonic() < quiet_at + 3 and cosmos_ears.is_echo(text, utterance["text"]):
        return {"status": "echo"}
    return {**ask(text), "text": text}


@app.get("/api/state")
def state():
    with lock:
        return {"mode": "cloud", "state": "listening" if mic_enabled else "idle", "busy": busy, "speech": None,
                "utterance": utterance, "mic_enabled": mic_enabled, "is_sleeping": False, "messages": list(messages)}


@app.get("/api/voice/{utterance_id}")
def voice(utterance_id: str):
    if not utterance or utterance["id"] != utterance_id or not audio:
        return Response(status_code=404)
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})


@app.post("/api/mic_toggle")
def mic_toggle():
    global mic_enabled
    mic_enabled = not mic_enabled
    return {"mic_enabled": mic_enabled}


@app.post("/api/camera_frame")
async def camera_frame(request: Request):
    if int(request.headers.get("content-length") or 0) > 1_000_000:
        return Response(status_code=413)
    data = await request.json()
    cosmos_sight.set_frame(data.get("frame") or "" if data.get("camera_active") else "")
    return {"status": "ok"}


cosmos_sight.start_call_companion(say, lambda: not busy and time.monotonic() > quiet_at)
app.mount("/", StaticFiles(directory=os.path.join(BASE_DIR, "cosmos frontend"), html=True))
