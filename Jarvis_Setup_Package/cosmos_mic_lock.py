"""One microphone door: PortAudio crashes the whole program when two threads open or close it at the same moment.
Importing this makes every speech_recognition.Microphone take turns. Reading from several open microphones is fine."""

import threading

import speech_recognition as sr

LOCK = threading.RLock()

if not getattr(sr.Microphone, "takes_turns", False):
    _init, _enter, _exit = sr.Microphone.__init__, sr.Microphone.__enter__, sr.Microphone.__exit__

    def _create(self, *a, **k):          # looks up the device, which opens the library too
        with LOCK:
            _init(self, *a, **k)

    def _open(self):
        with LOCK:
            return _enter(self)

    def _close(self, *error):
        with LOCK:
            return _exit(self, *error)

    sr.Microphone.__init__ = _create
    sr.Microphone.__enter__, sr.Microphone.__exit__, sr.Microphone.takes_turns = _open, _close, True
