"""COSMOS sight: what she actually sees through the page's camera.

Frames stay in RAM. A frame is sent to the vision model only when the Boss says something while the camera is on.
When vision fails she says so; she never pretends to see."""

import os
import re
import threading
import time

VISION_MODEL = os.environ.get("COSMOS_VISION_MODEL", "qwen/qwen3.8-27b")
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
FRESH_SECONDS = 6.0
GLANCE_EVERY = 90.0   # Groq allows few images per minute, so direct questions come first
_last_glance = (-1e9, "")

OFF_EN = "I can't see you right now, Boss. Your camera is off. Click ENABLE CAMERA at the top left and I'll look."
OFF_TE = "బాస్, మీ కెమెరా ఆఫ్‌లో ఉంది. పైన ఎడమవైపు ENABLE CAMERA నొక్కండి, నేను చూస్తాను."
FAIL_EN = "Your camera is on, Boss, but I couldn't make out the picture just now. Ask me again in a moment."
FAIL_TE = "కెమెరా ఆన్‌లో ఉంది బాస్, కానీ ఇప్పుడు నాకు సరిగ్గా కనిపించలేదు. మళ్ళీ ఒకసారి అడగండి."


def _telugu(text):
    return any("\u0c00" <= c <= "\u0c7f" for c in text)


_frame = ("", -1e9)


def set_frame(b64):
    """Store the newest frame from the page ("" when the camera is switched off)."""
    global _frame
    _frame = (b64.split(",", 1)[-1], time.monotonic()) if b64 else ("", -1e9)


def current_frame():
    """The newest camera frame (base64 JPEG), or "" when the camera is off or the frame is stale."""
    b64, stamp = _frame
    return b64 if time.monotonic() - stamp < FRESH_SECONDS else ""


def _ask(system, question, frame, timeout, max_tokens):
    import requests
    from cosmos_secrets_config import CosmosSecretsConfig

    key = CosmosSecretsConfig.get_groq_key()
    if not key:
        return ""
    try:
        r = requests.post(
            GROQ_URL,
            headers={"Authorization": f"Bearer {key}"},
            json={
                "model": VISION_MODEL,
                "reasoning_effort": "none",
                "max_tokens": max_tokens,
                "temperature": 0.4,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": [
                        {"type": "text", "text": question},
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{frame}"}},
                    ]},
                ],
            },
            timeout=timeout,
        )
        if r.status_code != 200:
            print(f"[COSMOS SIGHT]: HTTP {r.status_code} {r.text[:160]}", flush=True)
            return ""
        return (r.json()["choices"][0]["message"]["content"] or "").split("</think>")[-1].strip()
    except Exception as e:
        print(f"[COSMOS SIGHT]: {e}", flush=True)
        return ""


def look(question):
    """Answer a question about what the camera shows."""
    te = _telugu(question)
    frame = current_frame()
    if not frame:
        return OFF_TE if te else OFF_EN
    answer = _ask(
        "You are COSMOS, talking face to face with your creator, whom you call Boss. The image is your live view of them "
        "through their webcam. Answer in one or two short, natural spoken sentences, in the language of the question. "
        "Describe only what is really visible: what they are doing, holding or showing you. If something is unclear, say so. "
        "No lists, no markdown.",
        question, frame, 12, 200,
    )
    return answer or (FAIL_TE if te else FAIL_EN)


def glance():
    """One factual line about what the Boss is doing now, for the conversation's context. "" when the camera is off."""
    global _last_glance
    frame = current_frame()
    if not frame:
        _last_glance = (-1e9, "")
        return ""
    if time.monotonic() - _last_glance[0] < GLANCE_EVERY:
        return _last_glance[1]
    seen = _ask(
        "Describe this webcam frame in one factual sentence: what the person is doing, holding, and their apparent mood. "
        "Only what is visible.",
        "What is happening?", frame, 3, 70,
    )
    _last_glance = (time.monotonic(), seen)
    return seen


REMARK_EVERY = 90.0

CALL_PROMPT = (
    "You are COSMOS, on a live video call with your creator, whom you call Boss. The image is what you see of them now. "
    "Reply in exactly two lines.\n"
    "SEEN: one factual sentence about what the person is doing, holding and how they seem. Only what is visible.\n"
    "SAY: what you say out loud, one short, warm, natural spoken sentence, like a friend on a call."
)


def _remark(previous):
    """Look once. Returns (what she saw, what she says or "")."""
    global _last_glance
    frame = current_frame()
    if not frame:
        return "", ""
    question = (
        f"Last time you saw: {previous} If nothing meaningful has changed, write SAY: NOTHING. "
        "Otherwise mention what they are doing now." if previous
        else "The camera was just switched on. Greet them and mention what you see them doing."
    )
    answer = _ask(CALL_PROMPT, question, frame, 12, 140)
    seen = re.search(r"SEEN:\s*(.+)", answer)
    say = re.search(r"SAY:\s*(.+)", answer)
    seen, say = seen.group(1).strip() if seen else "", say.group(1).strip(' "') if say else ""
    if seen:
        _last_glance = (time.monotonic(), seen)
    return seen, "" if say.upper().startswith("NOTHING") else say


def start_call_companion(say, can_speak):
    """While the camera is on, she tells him what she sees: once when it opens, then when something changes."""
    def run():
        seen, next_look, quiet = "", 0.0, 0
        while True:
            time.sleep(1)
            if not current_frame():
                seen, next_look = "", 0.0
                continue
            quiet = quiet + 1 if can_speak() else 0
            if time.monotonic() < next_look or quiet < (6 if seen else 1):
                continue
            try:
                now_seen, line = _remark(seen)
                next_look = time.monotonic() + (REMARK_EVERY if now_seen else 20)
                seen = now_seen or seen
                if line and can_speak():
                    say(line)
            except Exception as e:
                next_look = time.monotonic() + 20
                print(f"[COSMOS SIGHT]: {e}", flush=True)
    threading.Thread(target=run, daemon=True).start()
