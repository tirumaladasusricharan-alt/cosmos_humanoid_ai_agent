"""Turn a short video of COSMOS into humanoid/video-face.bin: her frames, where her face is in each one, and every
filmed mouth shape cut out, so that the page can show real lips for each sound she says.

    python build_video_face.py clip.mp4 face_landmarker.task

Needs Python 3.12 or older with: pip install mediapipe opencv-contrib-python-headless
The model: https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"""
import json, struct, sys
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python as tasks
from mediapipe.tasks.python import vision

HERE = Path(__file__).resolve().parent
OUT = [HERE / "humanoid/video-face.bin", HERE.parent / "Jarvis_Setup_Package/cosmos frontend/humanoid/video-face.bin"]
FIRST = 96                      # from here on she faces the camera
MOUTHS = range(86, 200)         # frames whose mouths are used for speech
# which frames suit which moment (frame numbers of the clip)
MOODS = {"idle": [197, 239], "talk": [148, 196], "low": [124, 146]}
X0, X1 = 160, 1040              # the part of the picture that moves; the rest is a still
TILE = (240, 208)               # a cut-out mouth, in face space (100 units = half the distance between the eyes)
COLS = 12
WIDTH = 1112                    # the picture is used up to here, which leaves out the generator's logo in the corner
RIGID = [33, 133, 263, 362, 168, 6, 197, 195, 5, 4, 1, 2, 98, 327, 234, 454, 127, 356, 10]     # points that speech does not move


def read(video, model):
    finder = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=tasks.BaseOptions(model_asset_path=model), running_mode=vision.RunningMode.VIDEO))
    clip = cv2.VideoCapture(video)
    fps, frames, marks = clip.get(cv2.CAP_PROP_FPS), [], []
    while True:
        ok, f = clip.read()
        if not ok:
            return fps, frames, np.array(marks)
        r = finder.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(f, cv2.COLOR_BGR2RGB)), int(len(frames) * 1000 / fps))
        frames.append(f)
        marks.append([[p.x * f.shape[1], p.y * f.shape[0]] for p in r.face_landmarks[0]])


def affine(src, dst):
    return np.linalg.lstsq(np.c_[src, np.ones(len(src))], dst, rcond=None)[0].T      # 2x3


def webp(img, q):
    return cv2.imencode(".webp", img, [cv2.IMWRITE_WEBP_QUALITY, q])[1].tobytes()


fps, frames, marks = read(sys.argv[1], sys.argv[2])
n = len(frames)

# face space: the average face, upright, eyes 200 apart, origin at the middle of the mouth
def upright(m):
    a, b = m[33], m[263]; d = b - a; s = 200 / np.hypot(*d); c, q = d / np.hypot(*d)
    return (m - (a + b) / 2) @ (np.array([[c, -q], [q, c]]) * s)
mean = np.mean([upright(marks[i]) for i in range(150, n)], axis=0)
mean -= (mean[13] + mean[14]) / 2
to_face = np.array([affine(m[RIGID], mean[RIGID]) for m in marks])
w = np.array([1, 2, 1]) / 4                                                          # tracking jitter would shake the lips
to_face[1:-1] = sum(w[k] * to_face[k:n - 2 + k] for k in range(3))

nose, chin = mean[2, 1], mean[152, 1]
origin = (-TILE[0] / 2, nose - 14)
print("mouth centre to nose", round(nose), "to chin", round(chin), "tile bottom", origin[1] + TILE[1])

yy, xx = np.mgrid[0:TILE[1], 0:TILE[0]]
ring = np.abs(np.hypot((xx - TILE[0] / 2) / 100, (yy + origin[1] - 8) / 72) - 1) < 0.14   # skin around the mouth, for matching the light
ring &= yy + origin[1] < chin - 8

def cut(i):
    back = cv2.invertAffineTransform(np.vstack([to_face[i]])[:2].astype(np.float64))     # face -> picture
    shift = np.array([[1, 0, origin[0]], [0, 1, origin[1]], [0, 0, 1]], float)
    return cv2.warpAffine(frames[i], back @ shift, TILE, flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)

light = np.array([cut(i)[ring].mean(0)[::-1] for i in range(n)])
atlas = np.zeros((-(-len(MOUTHS) // COLS) * TILE[1], COLS * TILE[0], 3), np.uint8)
mouths = []
for k, i in enumerate(MOUTHS):
    y, x = divmod(k, COLS)
    atlas[y * TILE[1]:(y + 1) * TILE[1], x * TILE[0]:(x + 1) * TILE[0]] = cut(i)
    m = marks[i] @ to_face[i][:, :2].T + to_face[i][:, 2]
    mouths.append([round(float(v), 1) for v in (np.hypot(*(m[13] - m[14])) / 2, np.hypot(*(m[61] - m[291])) / 2, (m[61] + m[291])[1] / 2 - (m[0] + m[17])[1] / 2)] + [round(float(v), 1) for v in light[i]])

still = np.median(np.array(frames[FIRST::6]), axis=0).astype(np.uint8)[:, :WIDTH]
blobs = [webp(still, 80), webp(atlas, 86)] + [webp(frames[i][:, X0:X1], 74) for i in range(FIRST, n)]
head = {"fps": fps, "size": [WIDTH, frames[0].shape[0]], "x": [X0, X1], "first": FIRST, "moods": MOODS, "tile": TILE, "cols": COLS, "origin": [float(o) for o in origin],
        "chin": float(chin), "centre": [round(float(v)) for v in marks[150:].mean(0)[1]], "mouths": mouths, "lens": [len(b) for b in blobs],
        "face": [[round(float(v), 5) for v in to_face[i].ravel()] + [round(float(v), 1) for v in light[i]] for i in range(FIRST, n)]}
text = json.dumps(head, separators=(",", ":")).encode()
data = struct.pack("<I", len(text)) + text + b"".join(blobs)
for o in OUT:
    o.write_bytes(data)
print(n, "frames,", len(mouths), "mouths,", round(len(data) / 1e6, 1), "MB; atlas", atlas.shape, round(len(blobs[1]) / 1e3), "KB")
if "--look" in sys.argv:
    cv2.imwrite("look_atlas.jpg", cv2.resize(atlas, None, fx=0.55, fy=0.55)); cv2.imwrite("look_still.jpg", still)
    d = np.std(np.array(frames[FIRST::6]).astype(np.float32).mean(3), axis=0)
    print("still background wobble, left", d[:, :X0].mean().round(2), "right", d[:, X1:].mean().round(2), "| seam", d[:560, X0 - 4:X0 + 4].mean().round(2), d[:560, X1 - 4:X1 + 4].mean().round(2), "| top row", d[0].max().round(1))
