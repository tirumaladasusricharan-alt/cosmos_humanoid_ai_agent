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
SHORTEST = 0.15       # less voice than this after the beginning is a click or a knock
PEEK = 0.6            # while he talks his words are written down again this often; when they stop growing, he has finished
EARLY = 0.25           # after this much quiet his words are already being written down, in case he has finished
START_SPEECH = 0.12   # seconds of voice that begin it
PREROLL = 0.5
MAX_TURN = 30
WHISPER = ("whisper-large-v3-turbo", "whisper-large-v3")


def _samples(data, width):
    import numpy as np
    return np.frombuffer(data, {1: np.int8, 2: np.int16, 4: np.int32}[width]).astype(np.float32)


def voice_level(data, width, rate):
    """Loudness where speech is clearest. Most of what the microphone hears is the deep hum of fans, distant music and the
    laptop itself, which is louder than he is and would look like somebody talking all the time."""
    import numpy as np

    x = _samples(data, width)
    if len(x) < 64:
        return 0
    spectrum = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    f = np.fft.rfftfreq(len(x), 1 / rate)
    return int(np.sqrt(spectrum[(f >= 550) & (f <= 3800)].sum() * 2 / 0.375) / len(x))


def voiced_seconds(data, width, rate):
    """How long a human voice, which has a pitch, is heard in this recording."""
    import numpy as np

    x = _samples(data, width)
    step = max(1, round(rate / 8000))
    x = _without_rumble(x, rate, 550)[::step]
    rate, n, total = rate / step, int(rate / step * 0.04), 0.0
    if len(x) < n * 2:
        return 0.0
    parts = x[:len(x) // n * n].reshape(-1, n)
    power = np.abs(np.fft.rfft(parts * np.hanning(n), n * 2, axis=1)) ** 2
    echo = np.fft.irfft(power, axis=1)
    lags = slice(int(rate / 350), int(rate / 80))
    window = np.fft.irfft(np.abs(np.fft.rfft(np.hanning(n), n * 2)) ** 2)
    pitch = (echo[:, lags] / window[lags] * window[0]).max(axis=1) / np.maximum(echo[:, 0], 1e-6)
    return float((pitch > 0.6).sum() * 0.04)


def _without_rumble(x, rate, low=90):
    import numpy as np

    spectrum = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / rate)
    return np.fft.irfft(spectrum * np.clip((f - low) / 90, 0, 1), len(x))


class TurnTaker:
    """Follows loudness chunk by chunk: "quiet", "talking" or "done"."""

    def __init__(self, dt, levels=()):
        self.dt = dt
        self.levels = deque(levels, maxlen=max(10, int(8 / dt)))
        self.voice = self.silence = self.again = self.spoken = 0.0
        self.talking = self.heard = False
        self.his = deque(maxlen=int(4 / dt))      # how loud he has been in the last seconds of his turn

    def noise(self, part=1 / 6):
        ordered = sorted(self.levels)
        return ordered[int(len(ordered) * part)] if ordered else 60

    def feed(self, level):
        if not self.talking or level < 4 * self.noise():
            self.levels.append(level)
        # A room with a television or people in it is never quiet: he has to stand out from its usual loudness
        usual = self.noise(0.8)
        start, keep = max(45, self.noise() * 2.2, usual * 1.5), max(30, self.noise() * 1.6, usual * 1.25)
        if not self.talking:
            self.voice = self.voice + self.dt if level > start else max(0.0, self.voice - self.dt)
            if self.voice >= START_SPEECH:
                self.talking, self.silence = True, 0.0
            return "talking" if self.talking else "quiet"
        # A television or people further away are quieter than he is: they must not keep his turn open
        self.his.append(level)
        if len(self.his) * self.dt > 0.4:
            keep = max(keep, 0.12 * sorted(self.his)[int(len(self.his) * 0.9)])
        self.heard = level > keep
        if level > keep:                 # a single knock does not count as him going on
            self.again += self.dt
            self.spoken += self.dt
            if self.again >= 0.1:
                self.silence = 0.0
        else:
            self.again = max(0.0, self.again - self.dt)
            self.silence += self.dt
        return "done" if self.silence >= END_SILENCE else "talking"


_levels = deque(maxlen=400)
he_speaks = False     # for her face: she tilts and nods while he is talking


def _words(peek):
    return (peek.exception() is None and peek.result()) or ""


def _finished(peeks):
    """True when the last two looks at his turn gave the same words although more than half a second had passed."""
    done = [(at, _words(p)) for at, p in peeks if p.done()]
    return len(done) > 1 and len(done) == len(peeks) and done[-1][1] != "" and done[-1][1].lower() == done[-2][1].lower() and done[-1][0] - done[-2][0] >= PEEK


def room_level():
    """How loud the room usually is, in the range of speech."""
    ordered = sorted(_levels)
    return ordered[int(len(ordered) * 0.8)] if len(ordered) > 20 else 20


def listen(source, timeout, carry_on, already_talking=False):
    """One complete turn as sr.AudioData, or None. carry_on() is checked so she can stop listening when she must speak."""
    import speech_recognition as sr

    global he_speaks
    dt = source.CHUNK / source.SAMPLE_RATE
    turn = TurnTaker(dt, _levels)
    turn.talking = already_talking
    chunks, waited, early, peeks, peeked = deque(), 0.0, None, [], 0.0

    def write_down():
        return _early_pool.submit(transcribe, boosted(sr.AudioData(b"".join(chunks), source.SAMPLE_RATE, source.SAMPLE_WIDTH)))

    while carry_on():
        data = source.stream.read(source.CHUNK)
        chunks.append(data)
        state = turn.feed(voice_level(data, source.SAMPLE_WIDTH, source.SAMPLE_RATE))
        he_speaks = state == "talking" and turn.spoken >= SHORTEST
        if state == "quiet":
            waited += dt
            while len(chunks) * dt > PREROLL:
                chunks.popleft()
            if waited >= timeout:
                break
        elif state == "done" or len(chunks) * dt > MAX_TURN:
            sound = b"".join(chunks)
            if not already_talking and (turn.spoken < SHORTEST or voiced_seconds(sound, source.SAMPLE_WIDTH, source.SAMPLE_RATE) < 0.12):
                turn, early, peeks = TurnTaker(dt, list(turn.levels) + list(turn.his)), None, []      # a noise: keep listening at once
                while len(chunks) * dt > PREROLL:
                    chunks.popleft()
                continue
            _levels.extend(turn.levels)
            audio = sr.AudioData(sound, source.SAMPLE_RATE, source.SAMPLE_WIDTH)
            audio.early = early
            print(f"[COSMOS EARS]: a turn of {len(chunks) * dt:.1f}s, {turn.spoken:.1f}s of it voice, loudness {sorted(turn.his)[int(len(turn.his) * 0.9)] if turn.his else 0}, room {turn.noise(0.8)}", flush=True)
            return audio
        elif _finished(peeks):            # the room is still noisy, but he has said nothing new
            _levels.extend(turn.levels)
            audio = sr.AudioData(b"".join(chunks), source.SAMPLE_RATE, source.SAMPLE_WIDTH)
            audio.early = peeks[-1][1]
            print(f"[COSMOS EARS]: his words stopped growing after {len(chunks) * dt:.1f}s", flush=True)
            return audio
        elif len(peeks) > 4 and all(p.done() and not _words(p) for _, p in peeks[-4:]):
            turn, early, peeks = TurnTaker(dt, list(turn.levels) + list(turn.his)), None, []          # long noise without a word
            while len(chunks) * dt > 1.5:
                chunks.popleft()
            continue
        elif turn.silence == 0.0 or turn.heard:
            early = None                  # he went on
        if turn.talking and len(chunks) * dt > 1.2 and len(chunks) * dt - peeked * (len(peeks) > 0) >= PEEK and (not peeks or peeks[-1][1].done()):
            peeked = len(chunks) * dt
            peeks.append((peeked, write_down()))
        if state == "talking" and early is None and turn.silence >= EARLY and (turn.spoken >= SHORTEST or already_talking):
            early = write_down()
    _levels.extend(turn.levels)
    he_speaks = False
    return None


def is_echo(heard, spoken):
    """True when what the microphone heard is a piece of her own sentence coming back from the speakers."""
    mine, hers = ([w for w in re.sub(r"[^\w\s]", " ", t.lower()).split()] for t in (heard, spoken))
    if mine and set(heard.lower().strip(" .!,").split()) <= {"namaste", "నమస్తే", "boss", "బాస్"} and "namaste" in hers:      # her own greeting
        return True
    if len(mine) < 2 or not hers:
        return False
    same = sum(b.size for b in difflib.SequenceMatcher(None, mine, hers, autojunk=False).get_matching_blocks() if b.size > 1)
    return same / len(mine) >= 0.7


def _sureness(d):
    scores = [x.get("avg_logprob", -9) for x in d.get("segments", [])]
    return sum(scores) / len(scores) if scores else -9


def boosted(audio):
    """His voice for the recogniser: the room's rumble taken away, and a quiet voice made louder."""
    import numpy as np
    import speech_recognition as sr

    if audio.sample_width != 2:
        return audio
    x = _without_rumble(_samples(audio.get_raw_data(), 2), audio.sample_rate, 260)
    x *= max(1.0, min(12.0, 9000 / max(1.0, float(np.percentile(np.abs(x), 98)))))
    return sr.AudioData(np.clip(x, -32000, 32000).astype(np.int16).tobytes(), audio.sample_rate, 2)


def transcribe(audio):
    if getattr(audio, "early", None) is not None:
        return audio.early.result(timeout=25)
    return transcribe_wav(audio.get_wav_data(convert_rate=16000, convert_width=2))


def transcribe_wav(wav):
    """His words, "" when there were none, or None when no service could be reached.

    Google's free recogniser goes first. Groq Whisper is only for when Google fails: it allows few requests a day on the
    free plan, and it invents sentences when it is given noise."""
    try:
        text = _google(wav)
    except Exception as e:
        print(f"[COSMOS EARS]: Google unavailable ({e}); trying Whisper", flush=True)
        return _whisper(wav)
    print(f"[COSMOS EARS]: {len(wav) / 32000:.1f}s of sound -> {text!r}", flush=True)
    return text


_whisper_free_at = {}     # model -> when its daily or minute limit lets us ask again
_pool = ThreadPoolExecutor(8)
_early_pool = ThreadPoolExecutor(4)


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
