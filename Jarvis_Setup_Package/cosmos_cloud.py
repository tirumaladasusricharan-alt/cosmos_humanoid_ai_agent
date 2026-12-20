"""COSMOS for a cloud host such as Render.

The host has no speakers, microphone or desktop, so the visitor's browser plays her voice, listens, and sends the camera.
Laptop control (opening apps, reading the screen) exists only in cosmos_server.py.

Environment: COSMOS_PASSWORD (required: everyone who signs in shares one conversation and your Groq key), GROQ_API_KEY."""

import asyncio
import hmac
import os
import secrets
import sys
import threading
import time
from urllib.parse import parse_qs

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
# What the browser should play: {id, text, more, pieces: [{id, text, words, sound, audio}]}. Her first sentence is there
# at once, the rest follows while she is speaking; "more" is true until the last piece has arrived.
utterance = None
clips = {}                # piece id -> mp3
turn = 0                  # a newer question cancels an older answer
busy = False
mic_enabled = True
quiet_at = 0.0            # when her current line will have finished playing
started = int(time.time())


LOGIN = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>COSMOS</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;color:#fff6ec;
background:radial-gradient(circle at 50% 36%,#8a705a,#4d3c30 55%,#2b211b)}
form{width:min(300px,84vw);padding:28px;border-radius:18px;background:rgba(43,33,27,.82);border:1px solid rgba(255,232,205,.22)}
h1{margin:0 0 18px;font-size:22px;letter-spacing:.14em;color:#ffd27a}label{font-size:14px}
input,button{width:100%;box-sizing:border-box;height:46px;margin-top:8px;border-radius:10px;font-size:16px}
input{padding:0 12px;border:1px solid rgba(255,232,205,.35);background:rgba(0,0,0,.25);color:inherit}
button{margin-top:16px;border:0;background:#ffd27a;color:#2b211b;font-weight:600;cursor:pointer}p{margin:12px 0 0;color:#ffb4a0;font-size:14px}
</style></head><body><form method="post" action="/login"><h1>COSMOS</h1><label for="p">Password</label>
<input id="p" name="password" type="password" autocomplete="current-password" autofocus required>
<button>Open COSMOS</button><!--note--></form></body></html>"""
failures = []             # times of recent wrong passwords


def session_token(password):
    return hmac.new(password.encode(), b"cosmos-session", "sha256").hexdigest()


def login_page(note="", status=200):
    return Response(LOGIN.replace("<!--note-->", f'<p role="alert">{note}</p>' if note else ""), status, {"Cache-Control": "no-store"}, "text/html")


@app.middleware("http")
async def sign_in(request: Request, call_next):
    path = request.url.path
    if path == "/healthz":
        return await call_next(request)
    password = os.environ.get("COSMOS_PASSWORD", "").strip()
    if not password:
        return Response("Set the COSMOS_PASSWORD environment variable to open COSMOS.", 503)
    if path == "/login" and request.method == "POST":
        now = time.monotonic()
        failures[:] = [t for t in failures if now - t < 300]
        if len(failures) >= 15:
            return login_page("Too many wrong passwords. Please wait five minutes.", 429)
        if int(request.headers.get("content-length") or 0) > 2000:
            return Response(status_code=413)
        given = parse_qs((await request.body()).decode("utf-8", "replace")).get("password", [""])[0].strip()
        if not secrets.compare_digest(given.encode(), password.encode()):
            failures.append(now)
            return login_page("That password is not right. Please try again.", 401)
        answer = Response(status_code=303, headers={"Location": "/"})
        answer.set_cookie("cosmos", session_token(password), max_age=30 * 86400, httponly=True, samesite="lax",
                          secure=request.headers.get("x-forwarded-proto", request.url.scheme) == "https")
        return answer
    if secrets.compare_digest(request.cookies.get("cosmos", "").encode(), session_token(password).encode()):
        return await call_next(request)
    if path.startswith("/api/"):
        return Response("Sign in to COSMOS.", 401)
    return login_page()


@app.get("/healthz")
def health():
    return {"ok": True}


def add_message(sender, text):
    messages.append({"id": messages[-1]["id"] + 1, "sender": sender, "text": text})
    del messages[:-60]


def say(text, mine=None):
    """Turn a line into voice and hand it to the browser piece by piece, unless a newer question has arrived."""
    global utterance, quiet_at
    spoken = cosmos_human_voice.humanize_spoken_text(text)
    reply = None
    made = cosmos_human_voice.synthesize_pieces(spoken)
    for n, (part, sound) in enumerate(made):
        try:
            sound = sound.result()
            data, words = sound.getvalue(), list(sound.words)
            cosmos_human_voice._init_audio()
            shape = cosmos_human_voice._measure(sound)[1]
        except Exception as e:
            print(f"[COSMOS VOICE]: {e}; the browser will use its own voice", flush=True)
            data, words, shape = b"", [], ""
        with lock:
            if (mine is not None and mine != turn) or (reply and utterance is not reply):
                for _, rest in made:
                    rest.cancel()
                return
            if not reply:
                add_message("bot", text)
                clips.clear()
                reply = utterance = {"id": f"{started}-{messages[-1]['id']}", "text": spoken, "pieces": [], "more": True}
                quiet_at = time.monotonic() + 1.5
            piece = f"{reply['id']}-{n}"
            clips[piece] = data
            reply["pieces"].append({"id": piece, "text": part, "words": words, "sound": shape, "audio": bool(data)})
            reply["more"] = n + 1 < len(made)
            quiet_at += words[-1][0] + words[-1][1] + 0.4 if words else len(part.split()) * 0.4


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
    audio = clips.get(utterance_id)
    if not audio:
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
