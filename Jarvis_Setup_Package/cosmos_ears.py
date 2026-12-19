"""COSMOS hearing: waits while the Boss is talking, and answers when he has finished.

The room's noise is measured all the time, so a fan or traffic does not count as speech and a short breath does not end
his turn. Speech becomes text with Groq Whisper (English and Telugu)."""

import difflib
import re
import time
from collections import deque

END_SILENCE = 0.9     # seconds of quiet that end his turn
START_SPEECH = 0.12   # seconds of voice that begin it
PREROLL = 0.5
MAX_TURN = 60
WHISPER = "whisper-large-v3-turbo"


class TurnTaker:
    """Follows loudness chunk by chunk: "quiet", "talking" or "done"."""

    def __init__(self, dt, levels=()):
        self.dt = dt
        self.levels = deque(levels, maxlen=max(10, int(8 / dt)))
        self.voice = self.silence = 0.0
        self.talking = False

    def noise(self):
        ordered = sorted(self.levels)
        return ordered[len(ordered) // 6] if ordered else 60

    def feed(self, level):
        if not self.talking or level < 4 * self.noise():
            self.levels.append(level)
        start, keep = max(130, self.noise() * 2.0), max(100, self.noise() * 1.5)
        if not self.talking:
            self.voice = self.voice + self.dt if level > start else max(0.0, self.voice - self.dt)
            if self.voice >= START_SPEECH:
                self.talking, self.silence = True, 0.0
            return "talking" if self.talking else "quiet"
        self.silence = 0.0 if level > keep else self.silence + self.dt
        return "done" if self.silence >= END_SILENCE else "talking"


_levels = deque(maxlen=400)


def listen(source, timeout, carry_on, already_talking=False):
    """One complete turn as sr.AudioData, or None. carry_on() is checked so she can stop listening when she must speak."""
    import audioop
    import speech_recognition as sr

    dt = source.CHUNK / source.SAMPLE_RATE
    turn = TurnTaker(dt, _levels)
    turn.talking = already_talking
    chunks, waited = deque(), 0.0
    while carry_on():
        data = source.stream.read(source.CHUNK)
        chunks.append(data)
        state = turn.feed(audioop.rms(data, source.SAMPLE_WIDTH))
        if state == "quiet":
            waited += dt
            while len(chunks) * dt > PREROLL:
                chunks.popleft()
            if waited >= timeout:
                break
        elif state == "done" or len(chunks) * dt > MAX_TURN:
            _levels.extend(turn.levels)
            return sr.AudioData(b"".join(chunks), source.SAMPLE_RATE, source.SAMPLE_WIDTH)
    _levels.extend(turn.levels)
    return None


def is_echo(heard, spoken):
    """True when what the microphone heard is a piece of her own sentence coming back from the speakers."""
    mine, hers = ([w for w in re.sub(r"[^\w\s]", " ", t.lower()).split()] for t in (heard, spoken))
    if len(mine) < 2 or not hers:
        return False
    same = sum(b.size for b in difflib.SequenceMatcher(None, mine, hers, autojunk=False).get_matching_blocks() if b.size > 1)
    return same / len(mine) >= 0.7


def _sureness(d):
    scores = [x.get("avg_logprob", -9) for x in d.get("segments", [])]
    return sum(scores) / len(scores) if scores else -9


def transcribe(audio):
    return transcribe_wav(audio.get_wav_data(convert_rate=16000, convert_width=2))


def transcribe_wav(wav):
    """His words, "" when there were none, or None when Whisper is unavailable (the caller then uses another service)."""
    import requests
    from cosmos_secrets_config import CosmosSecretsConfig

    key = CosmosSecretsConfig.get_groq_key()
    if not key:
        return None

    def ask(**extra):
        r = requests.post("https://api.groq.com/openai/v1/audio/transcriptions",
                          headers={"Authorization": f"Bearer {key}"}, files={"file": ("turn.wav", wav, "audio/wav")},
                          data={"model": WHISPER, "response_format": "verbose_json", "temperature": "0",
                                **extra}, timeout=12)
        r.raise_for_status()
        return r.json()

    try:
        d = ask()
        if str(d.get("language", "")).lower() not in ("english", "en"):
            # short or Telugu turns get mistaken for other languages: hear it as both and keep the surer one
            d = max((ask(language="en"), ask(language="te", model="whisper-large-v3")), key=_sureness)
    except Exception as e:
        print(f"[COSMOS EARS]: Whisper unavailable ({e}); using the other recogniser", flush=True)
        return None
    said = [s["text"] for s in d.get("segments", []) if not (s.get("no_speech_prob", 0) > 0.6 and s.get("avg_logprob", 0) < -0.5)]
    text = "".join(said).strip()
    # what Whisper tends to write for noise
    return "" if text.lower().strip(" .!") in ("", "thank you", "thanks for watching", "you", "bye") else text
