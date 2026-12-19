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
RATE = "+0%"
PITCH = "+0Hz"
VOICE_VOLUME = "+100%"
WINDOWS_VOLUME_BOOST = 1.0
MAX_WINDOWS_VOLUME = 0xFFFF

_playback_lock = threading.Lock()
_synthesis_executor = ThreadPoolExecutor(max_workers=2)

# What she is saying right now, for the face (word timing) and for interruption (loudness)
_STEP = 0.02
_stop = threading.Event()
_speech = {"id": 0, "started": 0.0, "active": False, "text": "", "words": [], "levels": []}


def speech_state():
    """The current utterance for the page: seconds into it and [start, length, word] for each word."""
    s = _speech
    if not s["active"]:
        return None
    return {"id": s["id"], "pos": round(time.monotonic() - s["started"], 3), "text": s["text"], "words": s["words"]}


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


def _measure(audio):
    """Her loudness every 20 ms."""
    try:
        import audioop
        rate, size, channels = pygame.mixer.get_init()
        raw = pygame.mixer.Sound(BytesIO(audio.getvalue())).get_raw()
        width = abs(size) // 8
        n = int(rate * _STEP) * channels * width
        return [audioop.rms(raw[i:i + n], width) for i in range(0, len(raw) - n, n)]
    except Exception:
        return []


def _begin(text, words, levels=()):
    global _speech
    _speech = {"id": _speech["id"] + 1, "started": time.monotonic() + 0.08, "active": True, "text": text,
               "words": words, "levels": list(levels)}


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


async def _synthesize(text):
    audio = _Speech()
    voice_to_use = VOICE
    try:
        from cosmos_telugu_voice import detect_language_and_select_voice
        voice_to_use = detect_language_and_select_voice(text)
    except Exception:
        pass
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
    preloaded = prepared_audio is not None
    if preloaded:
        audio = prepared_audio.result()
    else:
        audio = asyncio.run(_synthesize(text))
        _playback_lock.acquire()

    try:
        _init_audio()
        if not preloaded:
            pygame.mixer.music.load(audio, namehint="mp3")
        levels = _measure(audio)
        if _stop.is_set():
            return
        pygame.mixer.music.set_volume(1.0)
        pygame.mixer.music.play()
        _begin(text, list(audio.words), levels)
        while pygame.mixer.music.get_busy():
            time.sleep(0.02)
    finally:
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
        print(f"[COSMOS VOICE ERROR] Edge TTS failed; using local speech: {error}")
        import jarvis_voice

        # no word timing from the local voice, so the face follows an estimate
        _begin(spoken_text, [[round(i * 0.36, 2), 0.3, w] for i, w in enumerate(spoken_text.split())])
        try:
            jarvis_voice.speak(spoken_text)
        finally:
            _end()


def cosmos_vibe_check():
    """Play a short, conversational voice test."""
    cosmos_speak(
        "Hey, Charan... COSMOS is online, feeling sharp, and right here with you. "
        "How's the vibe? Everything's running smooth, so let's make today count."
    )


if __name__ == "__main__":
    cosmos_vibe_check()
