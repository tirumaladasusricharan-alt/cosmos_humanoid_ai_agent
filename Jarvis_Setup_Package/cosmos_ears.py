"""COSMOS hearing: waits while the Boss is talking, and answers when he has finished.

The room's noise is measured all the time, so a fan or traffic does not count as speech and a short breath does not end
his turn. Speech becomes text with Google's free recogniser, backed by Groq Whisper (English and Telugu)."""

import difflib
import io
import re
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

END_SILENCE = 0.75    # seconds of quiet that end his turn
START_SPEECH = 0.12   # seconds of voice that begin it
PREROLL = 0.5
MAX_TURN = 30
WHISPER = ("whisper-large-v3-turbo", "whisper-large-v3")


class TurnTaker:
    """Follows loudness chunk by chunk: "quiet", "talking" or "done"."""

    def __init__(self, dt, levels=()):
        self.dt = dt
        self.levels = deque(levels, maxlen=max(10, int(8 / dt)))
        self.voice = self.silence = self.again = 0.0
        self.talking = False
        self.his = deque(maxlen=int(4 / dt))      # how loud he has been in the last seconds of his turn

    def noise(self, part=1 / 6):
        ordered = sorted(self.levels)
        return ordered[int(len(ordered) * part)] if ordered else 60

    def feed(self, level):
        if not self.talking or level < 4 * self.noise():
            self.levels.append(level)
        # A room with a television or people in it is never quiet: he has to stand out from its usual loudness
        usual = self.noise(0.8)
        start, keep = max(130, self.noise() * 2.0, usual * 1.25), max(100, self.noise() * 1.5, usual * 1.1)
        if not self.talking:
            self.voice = self.voice + self.dt if level > start else max(0.0, self.voice - self.dt)
            if self.voice >= START_SPEECH:
                self.talking, self.silence = True, 0.0
            return "talking" if self.talking else "quiet"
        # A television or people further away are quieter than he is: they must not keep his turn open
        self.his.append(level)
        if len(self.his) * self.dt > 0.4:
            keep = max(keep, 0.28 * sorted(self.his)[int(len(self.his) * 0.9)])
        if level > keep:                 # a single knock does not count as him going on
            self.again += self.dt
            if self.again >= 0.1:
                self.silence = 0.0
        else:
            self.again = max(0.0, self.again - self.dt)
            self.silence += self.dt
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
    """His words, "" when there were none, or None when no service could be reached.

    Google's free recogniser goes first. Groq Whisper allows only 100 requests a day on the free plan, so it is kept for
    when Google fails, and for a second opinion at most once a minute when Google makes out no words."""
    global _second_opinion_at
    try:
        text = _google(wav)
    except Exception as e:
        print(f"[COSMOS EARS]: Google unavailable ({e}); trying Whisper", flush=True)
        return _whisper(wav)
    # Whisper invents sentences for long stretches of noise, so it is asked only about short ones
    if not text and len(wav) < 8 * 32000 and time.monotonic() >= _second_opinion_at:
        _second_opinion_at = time.monotonic() + 60
        text = _whisper(wav) or ""
    print(f"[COSMOS EARS]: {len(wav) / 32000:.1f}s of sound -> {text!r}", flush=True)
    return text


_second_opinion_at = 0.0
_whisper_free_at = {}     # model -> when its daily or minute limit lets us ask again
_pool = ThreadPoolExecutor(4)


def _google(wav):
    """Hears the turn as Indian English and as Telugu at the same time and keeps the right one."""
    import speech_recognition as sr

    with sr.AudioFile(io.BytesIO(wav)) as f:
        audio = sr.Recognizer().record(f)

    def ask(language):
        ear = sr.Recognizer()
        ear.operation_timeout = 8
        try:
            best = (ear.recognize_google(audio, language=language, show_all=True) or {}).get("alternative", [{}])[0]
        except sr.UnknownValueError:
            return ""
        return best.get("transcript", "").strip()

    telugu = _pool.submit(ask, "te-IN")
    english = ask("en-IN")
    try:
        telugu = telugu.result(timeout=8)
    except Exception:
        telugu = ""
    # The Telugu ear writes English words in Telugu letters too. Telugu, though, reaches the English ear as nothing or as
    # Telugu in English letters ("naa peru enti").
    from jarvis_brain import is_telugu_query
    return telugu if telugu and (not english or is_telugu_query(english)) else english


def _whisper(wav):
    import requests
    from cosmos_secrets_config import CosmosSecretsConfig

    key = CosmosSecretsConfig.get_groq_key()
    if not key:
        return None

    def ask(model, **extra):
        r = requests.post("https://api.groq.com/openai/v1/audio/transcriptions",
                          headers={"Authorization": f"Bearer {key}"}, files={"file": ("turn.wav", wav, "audio/wav")},
                          data={"model": model, "response_format": "verbose_json", "temperature": "0",
                                **extra}, timeout=12)
        if r.status_code == 429:
            _whisper_free_at[model] = time.monotonic() + float(r.headers.get("retry-after") or 60)
        r.raise_for_status()
        return r.json()

    for model in WHISPER:
        if time.monotonic() < _whisper_free_at.get(model, 0):
            continue
        try:
            d = ask(model)
            if str(d.get("language", "")).lower() not in ("english", "en"):
                # short or Telugu turns get mistaken for other languages: hear it as both and keep the surer one
                d = max((ask(model, language="en"), ask(model, language="te")), key=_sureness)
        except Exception as e:
            print(f"[COSMOS EARS]: {model} unavailable ({e})", flush=True)
            continue
        said = [s["text"] for s in d.get("segments", []) if not (s.get("no_speech_prob", 0) > 0.6 and s.get("avg_logprob", 0) < -0.5)]
        text = "".join(said).strip()
        # what Whisper tends to write for noise
        return "" if re.search(r"^(thank you|you|bye)?$|thanks? (you )?for watching|next video|subscribe", text.lower().strip(" .!")) else text
    return None
