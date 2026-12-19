"""Stop COSMOS the moment the Boss starts talking over her, and keep his first words.

While she speaks, a second microphone stream is compared with the loudness of her own voice, so the sound of her coming
back from the speakers does not count as him talking."""

import threading
import time
from collections import deque

import audioop
import speech_recognition as sr

import cosmos_human_voice as voice

HOLD = 0.28        # seconds of his voice before she stops
PREROLL = 1.2      # seconds kept from before that moment
MARGIN = 2.2       # how far above her own echo he must be
MIN_LEVEL = 140    # quietest microphone level that can count as speech


class EchoGate:
    """Decides, one chunk at a time, whether the microphone hears him or only her echo."""

    def __init__(self):
        self.gain = 0.0      # microphone level per unit of her own level (about 0 with headphones)
        self.noise = 40.0
        self.learned = 0.0   # seconds of her voice heard so far
        self.held = 0.0

    def begin(self):
        self.held = 0.0

    def hear(self, mic, her, dt):
        speaking = her > 300
        learning = speaking and self.learned < 0.7
        expected = self.gain * her + self.noise
        loud = not learning and mic > max(MIN_LEVEL, MARGIN * expected, 3 * self.noise)
        if speaking:
            self.learned += dt
            if not loud:
                ratio = max(0.0, mic - self.noise) / her
                self.gain += (ratio - self.gain) * (0.5 if ratio > self.gain else 0.01)
        elif not loud:
            self.noise += (mic - self.noise) * 0.05
        self.held = self.held + dt if loud else max(0.0, self.held - dt * 0.5)
        return self.held >= HOLD


_gate = EchoGate()
_lock = threading.Lock()
_session = None


class _Session:
    def __init__(self, device_index):
        self.device_index = device_index
        self.done = threading.Event()
        self.fired = False
        self.chunks = deque()
        self.rate, self.width = 0, 2
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self):
        try:
            with sr.Microphone(device_index=self.device_index) as mic:
                self.rate, self.width = mic.SAMPLE_RATE, mic.SAMPLE_WIDTH
                dt = mic.CHUNK / mic.SAMPLE_RATE
                _gate.begin()
                fired_at = 0.0
                while not self.done.is_set():
                    data = mic.stream.read(mic.CHUNK)
                    self.chunks.append(data)
                    if self.fired:
                        if time.monotonic() - fired_at > 15:
                            break
                        continue
                    while len(self.chunks) * dt > PREROLL:
                        self.chunks.popleft()
                    if _gate.hear(audioop.rms(data, mic.SAMPLE_WIDTH), voice.level_now(), dt):
                        self.fired, fired_at = True, time.monotonic()
                        print("[COSMOS BARGE-IN]: Boss is speaking; stopping.", flush=True)
                        voice.stop_speaking()
        except Exception as e:
            print(f"[COSMOS BARGE-IN]: microphone monitor unavailable: {e}", flush=True)


def start(device_index):
    global _session
    with _lock:
        if _session:
            _session.done.set()
        _session = _Session(device_index)


def finish():
    """She has finished speaking. Returns True if he interrupted (his words keep being recorded until take())."""
    global _session
    with _lock:
        if _session and not _session.fired:
            _session.done.set()
            _session = None
        return _session is not None


def take():
    """What he said while interrupting, as sr.AudioData, or None. Ends the recording."""
    global _session
    with _lock:
        s, _session = _session, None
    if not s:
        return None
    s.done.set()
    s.thread.join(0.5)
    return sr.AudioData(b"".join(s.chunks), s.rate, s.width) if s.fired and s.chunks else None


def join_audio(first, second):
    if first is None:
        return second
    if second is None or (first.sample_rate, first.sample_width) != (second.sample_rate, second.sample_width):
        return second or first
    return sr.AudioData(first.frame_data + second.frame_data, first.sample_rate, first.sample_width)
