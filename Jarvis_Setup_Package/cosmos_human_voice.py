"""Human-sounding COSMOS speech using Edge neural TTS and in-memory playback."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import re
import sys
import threading
import time

import edge_tts
import pygame

VOICE = "en-US-AvaNeural"
VOICE_TELUGU = "en-US-AvaMultilingualNeural"
RATE = "+0%"
PITCH = "+0Hz"
VOICE_VOLUME = "+100%"
WINDOWS_VOLUME_BOOST = 1.0
MAX_WINDOWS_VOLUME = 0xFFFF

_playback_lock = threading.Lock()
_synthesis_executor = ThreadPoolExecutor(max_workers=3)

# What she is saying right now, for the face (word timing) and for interruption (loudness)
_STEP = 0.02
_stop = threading.Event()
waiting_since = 0.0       # when he finished speaking, to log how long he waited for her
_speech = {"id": 0, "started": 0.0, "active": False, "text": "", "words": [], "levels": [], "sound": ""}


def speech_state():
    """The current utterance for the page: seconds into it and [start, length, word] for each word."""
    s = _speech
    if not s["active"]:
        return None
    return {"id": s["id"], "pos": round(time.monotonic() - s["started"], 3), "text": s["text"], "words": s["words"], "sound": s["sound"]}


def level_now():
    """Her loudest level over the last 0.6 seconds (covers speaker and microphone delay)."""
    s = _speech
    if not s["active"] or not s["levels"]:
        return 0
    at = int((time.monotonic() - s["started"]) / _STEP)
    return max(s["levels"][max(0, at - int(0.6 / _STEP)):at + 3], default=0)


def stop_speaking():
    """Stop mid-sentence with a very short fade, as a person would."""
    _stop.set()
    try:
        if pygame.mixer.get_init():
            pygame.mixer.music.fadeout(90)
    except Exception:
        pass


_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _measure(audio):
    """Her loudness every 20 ms, and for her lips the same with the hiss of s, f and t: two letters for each 20 ms."""
    try:
        import audioop
        rate, size, channels = pygame.mixer.get_init()
        raw = pygame.mixer.Sound(BytesIO(audio.getvalue())).get_raw()
        width = abs(size) // 8
        n = int(rate * _STEP) * channels * width
        parts = [raw[i:i + n] for i in range(0, len(raw) - n, n)]
        levels = [audioop.rms(p, width) for p in parts]
        top = max(levels, default=0) or 1
        sound = []
        for p, v in zip(parts, levels):
            one = audioop.tomono(p, width, 1, 0) if channels == 2 else p
            hiss = audioop.cross(one, width) / (rate * _STEP) if v > top * 0.015 else 0
            sound.append(_DIGITS[round(61 * v / top)] + _DIGITS[min(61, round(61 * hiss / 0.5))])
        return levels, "".join(sound)
    except Exception as e:
        print(f"[COSMOS VOICE]: her voice could not be measured for the lips: {e}", flush=True)
        return [], ""


def _begin(text, words, levels=(), sound=""):
    global _speech
    _speech = {"id": _speech["id"] + 1, "started": time.monotonic() + 0.08, "active": True, "text": text,
               "words": words, "levels": list(levels), "sound": sound}


def _end():
    _speech["active"] = False


def _init_audio():
    """Initializes pygame mixer at 24000 Hz to match Edge-TTS native output."""
    if not pygame.mixer.get_init():
        try:
            pygame.mixer.init(frequency=24000, size=-16, channels=2, buffer=2048)
        except Exception:
            try:
                pygame.mixer.init()
            except Exception:
                pass


def ensure_windows_audio_master(min_volume: float = 0.90):
    """
    Disabled by creator order: COSMOS strictly respects user's manual Windows audio settings.
    Never alters, unmutes, or overrides the user's master volume slider or mute state.
    """
    pass


def humanize_spoken_text(text):
    """Remove formatting and normalize text for natural spoken delivery."""
    text = re.sub(r"```[\s\S]*?```", " ", text)
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"<https?://[^>]+>", " ", text)
    text = re.sub(r"https?://\S+|www\.\S+", " ", text)
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s*", "", text)
    text = re.sub(r"(?m)^\s*(?:[-*+]|\d+[.)])\s+", "", text)
    text = re.sub(r"[*_`#~]+", "", text)
    text = re.sub(r"[<>|{}\[\]]", " ", text)
    text = re.sub(r"[:;]\s*", ", ", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s*\n\s*", ". ", text)
    text = re.sub(r"(?:\.\s*){3,}", "... ", text)
    text = re.sub(r"\s+([,.!?])", r"\1", text)
    text = re.sub(r"([,.!?])(?=\S)", r"\1 ", text)
    return text.strip(" ,.")


class _Speech(BytesIO):
    """MP3 bytes plus the time of each word."""
    words = ()


def _voice_for(text):
    """She is one person: the same woman's voice, in the edition that can read Telugu when there is Telugu in the text."""
    return VOICE_TELUGU if re.search(r"[\u0c00-\u0c7f]", text) else VOICE


def in_pieces(text):
    """A short first piece that is ready quickly, then the rest in larger ones."""
    pieces = []
    for s in re.split(r"(?<=[.!?।])\s+", text):
        if pieces and (len(pieces[-1].split()) < 3 or len(pieces) > 1 and len((pieces[-1] + s).split()) <= 32):
            pieces[-1] += " " + s
        else:
            pieces.append(s)
    first = pieces[0].split()
    if len(first) > 9:                 # a long first sentence starts with its first clause
        cut = next((i + 1 for i, w in enumerate(first) if i >= 2 and re.search(r"[,;:—–-]$", w) and len(first) - i > 3), 0)
        if cut:
            pieces[:1] = [" ".join(first[:cut]), " ".join(first[cut:])]
    return pieces


def synthesize_pieces(text):
    """[(piece, future of its audio)], all made at the same time and with the same voice."""
    voice = _voice_for(text)
    return [(p, _synthesis_executor.submit(lambda p=p: asyncio.run(asyncio.wait_for(_synthesize(p, voice), 25)))) for p in in_pieces(text)]


async def _synthesize(text, voice=None):
    try:
        return await _synthesize_once(text, voice)
    except Exception as e:
        print(f"[COSMOS VOICE]: {type(e).__name__}; trying once more", flush=True)
        await asyncio.sleep(0.4)
        return await _synthesize_once(text, voice)


async def _synthesize_once(text, voice=None):
    audio = _Speech()
    voice_to_use = voice or _voice_for(text)
    communicator = edge_tts.Communicate(
        text,
        voice_to_use,
        rate=RATE,
        pitch=PITCH,
        volume=VOICE_VOLUME,
        boundary="WordBoundary",
    )
    words = []
    async for chunk in communicator.stream():
        if chunk["type"] == "audio":
            audio.write(chunk["data"])
        elif chunk["type"] == "WordBoundary":
            words.append([round(chunk["offset"] / 1e7, 3), round(chunk["duration"] / 1e7, 3), chunk["text"]])
    if not audio.getbuffer().nbytes:
        raise RuntimeError("Edge TTS returned no audio.")
    audio.seek(0)
    audio.words = words
    return audio


def prepare_speech(text):
    """Begin neural speech generation while the UI prepares the reply."""
    spoken_text = humanize_spoken_text(text)
    if not spoken_text:
        return None
    return _synthesis_executor.submit(_synthesize_and_load, spoken_text)


def _synthesize_and_load(text):
    audio = asyncio.run(_synthesize(text))
    _playback_lock.acquire()
    try:
        _init_audio()
        pygame.mixer.music.load(audio, namehint="mp3")
    except Exception:
        _playback_lock.release()
        raise
    return audio


def _speak_with_edge_tts(text, prepared_audio=None):
    """Says the first piece as soon as it is ready while the rest is still being made."""
    global waiting_since
    if prepared_audio is not None:
        pieces = [(text, prepared_audio)]
        prepared_audio.result()                # holds the playback lock already
    else:
        pieces = synthesize_pieces(text)
        pieces[0][1].result()
        _playback_lock.acquire()

    try:
        _init_audio()
        for n, (piece, made) in enumerate(pieces):
            try:
                audio = made.result()
                if prepared_audio is None:
                    audio.seek(0)
                    pygame.mixer.music.load(audio, namehint="mp3")
            except Exception as error:
                error.unsaid = " ".join(p for p, _ in pieces[n:])
                raise
            levels, sound = _measure(audio)
            if _stop.is_set():
                return
            pygame.mixer.music.set_volume(1.0)
            pygame.mixer.music.play()
            _begin(piece, list(audio.words), levels, sound)
            if waiting_since:
                print(f"[COSMOS TIMING]: her voice started {time.monotonic() - waiting_since:.2f}s after his turn ended", flush=True)
                waiting_since = 0.0
            # the recording ends with a second of silence: between two pieces a breath is enough
            end = audio.words[-1][0] + audio.words[-1][1] + 0.4 if audio.words and n + 1 < len(pieces) else 1e9
            while pygame.mixer.music.get_busy() and time.monotonic() - _speech["started"] < end:
                time.sleep(0.02)
            if _stop.is_set():
                return
    finally:
        for _, made in pieces:
            made.cancel()
        _end()
        try:
            pygame.mixer.music.stop()
        finally:
            _playback_lock.release()


def cosmos_speak(text, prepared_audio=None):
    """Speak COSMOS text with Edge TTS, falling back to the existing local TTS."""
    spoken_text = humanize_spoken_text(text)
    if not spoken_text:
        return
    _stop.clear()
    try:
        _speak_with_edge_tts(spoken_text, prepared_audio)
    except Exception as error:
        spoken_text = getattr(error, "unsaid", spoken_text)
        # never a stranger's voice: without her own she stays silent, and her answer can be read in the chat
        print(f"[COSMOS VOICE ERROR] Her voice could not be reached ({error}); unsaid: {spoken_text[:60]!r}", flush=True)


def cosmos_vibe_check():
    """Play a short, conversational voice test."""
    cosmos_speak(
        "Hey, Charan... COSMOS is online, feeling sharp, and right here with you. "
        "How's the vibe? Everything's running smooth, so let's make today count."
    )


if __name__ == "__main__":
    cosmos_vibe_check()
