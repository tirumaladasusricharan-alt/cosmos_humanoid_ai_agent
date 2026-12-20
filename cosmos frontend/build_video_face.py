"""Turn a short video of COSMOS into humanoid/video-face.bin: her frames, the tracked points of her lower face in each one,
how those points move together when she opens or widens her mouth, and a few filmed mouths for the lips and teeth. The page
bends her film with them, so lips, cheeks and jaw glide as one for every sound she says.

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
MOUTHS = [*range(97, 113), *range(124, 203)]     # frames whose lower faces are used for speech
# which frames suit which moment (frame numbers of the clip); while nobody speaks she rests on IDLE
MOODS = {"talk": [152, 198], "low": [131, 147]}
IDLE = 198
LIDS = [200, 202, 203, 204, 206]                 # her eyes closing; only the eyelids are taken from these, as her head moves too
EYE = (120, 90)                 # a cut-out eye, in face space
X0, X1 = 160, 1040              # the part of the picture that moves; the rest is a still
TILE = (300, 250)               # a filmed mouth with its chin, in face space (the eyes are 200 units apart)
COLS, KEEP = 4, 16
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
origin = (-TILE[0] / 2, -90.0)
print("mouth centre to nose", round(nose), "to chin", round(chin), "tile bottom", origin[1] + TILE[1])

yy, xx = np.mgrid[0:TILE[1], 0:TILE[0]]
ring = (np.abs(yy + origin[1] + 72) < 16) & (np.abs(xx - TILE[0] / 2) < 92)      # the cheeks where the two halves meet, for matching the light

def cut(i):
    back = cv2.invertAffineTransform(np.vstack([to_face[i]])[:2].astype(np.float64))     # face -> picture
    shift = np.array([[1, 0, origin[0]], [0, 1, origin[1]], [0, 0, 1]], float)
    return cv2.warpAffine(frames[i], back @ shift, TILE, flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)

light = np.array([cut(i)[ring].mean(0)[::-1] for i in range(n)])

# ---- the mesh: the tracked points below her eyes, and a fixed frame around her jaw and neck ----
flat = np.array([m @ a[:, :2].T + a[:, 2] for m, a in zip(marks, to_face)])           # every frame in face space
flat[1:-1] = sum(w[k] * flat[k:n - 2 + k] for k in range(3))
gap = np.hypot(*(flat[:, 13] - flat[:, 14]).T) / 2                                    # how far her mouth is open, and how wide
wide = np.hypot(*(flat[:, 61] - flat[:, 291]).T) / 2
use = [v for v in range(468) if mean[v, 1] > -125]
LX, TOP, LOW = 182, -135, 196
edge = [(x, LOW) for x in np.linspace(-LX, LX, 9)] + [(x * LX, y) for x in (-1, 1) for y in np.linspace(TOP, LOW, 9)[:-1]] + [(x, TOP) for x in np.linspace(-LX, LX, 9)[1:-1]]
points = np.concatenate([flat[:, use], np.repeat(np.array(edge)[None], n, 0)], 1)
shape = points[max(MOUTHS, key=lambda i: gap[i])]                                     # triangles drawn on her widest open mouth
sub = cv2.Subdiv2D((-400, -400, 800, 800))
number = {}
for k, (x, y) in enumerate(shape):
    number[sub.insert((float(x), float(y)))] = k
triangles = []
for t in sub.getTriangleList():
    ids = [number.get(sub.findNearest((float(t[c]), float(t[c + 1])))[0]) for c in (0, 2, 4)]
    if None not in ids and len(set(ids)) == 3 and np.abs(t).max() < 300:
        triangles.append(ids)

# only the lips and what is between them are taken from other frames
LIPS = {
    61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,          # outer edge
    78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191}         # inner edge

# how every point moves with the opening and the width of her mouth, and with the turn of her head (seen in her nose)
turn = flat[:, 1] - flat[MOUTHS, 1].mean(0)
def features(i): return np.stack([np.ones(len(i)), gap[i], wide[i] - 60, gap[i] ** 2 / 10, turn[i, 0], turn[i, 1]], 1)
F = features(np.array(MOUTHS))
moves = np.linalg.solve(F.T @ F + np.diag([0, .5, .5, .5, 5, 5]), F.T @ points[MOUTHS].reshape(len(MOUTHS), -1))
off = (F @ moves).reshape(len(MOUTHS), -1, 2) - points[MOUTHS]
print("points", len(use), "+", len(edge), "triangles", len(triangles), "| model error", np.abs(off).mean().round(2), "lips", np.abs(off[:, [use.index(v) for v in (13, 14, 61, 291, 0, 17)]]).mean().round(2))
print("opening", gap[MOUTHS].min().round(1), np.median(gap[MOUTHS]).round(1), gap[MOUTHS].max().round(1), "width", np.percentile(wide[MOUTHS], [0, 25, 50, 75, 100]).round(1))

# the filmed mouths: as different from one another as possible
place = np.stack([3.2 * np.sqrt(gap), 0.4 * wide], 1)
kept = [min(MOUTHS, key=lambda i: gap[i])]
while len(kept) < KEEP:
    kept.append(max(MOUTHS, key=lambda i: min(np.hypot(*(place[i] - place[j])) for j in kept)))
atlas = np.zeros((-(-KEEP // COLS) * TILE[1], COLS * TILE[0], 3), np.uint8)
for k, i in enumerate(kept):
    y, x = divmod(k, COLS)
    atlas[y * TILE[1]:(y + 1) * TILE[1], x * TILE[0]:(x + 1) * TILE[0]] = cut(i)
mouths = [[round(float(v), 2) for v in (gap[i], wide[i], *light[i])] + [i] for i in kept]
net = np.array(triangles, np.uint16).tobytes() + np.round(points[FIRST:] * 64).astype(np.int16).tobytes() + np.round(points[kept] * 64).astype(np.int16).tobytes()
net += b"\0" * (-len(net) % 4) + moves.astype(np.float32).tobytes()

# ---- her eyelids, lined up on the corners of each eye ----
eye = np.stack([(flat[:, 33] + flat[:, 133]) / 2, (flat[:, 362] + flat[:, 263]) / 2], 1)      # where each eye is in every frame
lids = np.zeros((len(LIDS) * EYE[1], 2 * EYE[0], 3), np.uint8)
ey, ex = np.mgrid[0:EYE[1], 0:EYE[0]]
skin = np.hypot((ex - EYE[0] / 2) / 52, (ey - EYE[1] / 2 + 4) / 32); skin = (skin > 0.85) & (skin < 1.1) & (ey > EYE[1] / 2)
for side in (0, 1):
    for k, i in enumerate(LIDS):
        back = cv2.invertAffineTransform(to_face[i].astype(np.float64))
        shift = np.array([[1, 0, eye[i, side, 0] - EYE[0] / 2], [0, 1, eye[i, side, 1] - EYE[1] / 2], [0, 0, 1]])
        t = cv2.warpAffine(frames[i], back @ shift, EYE, flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP).astype(np.float32)
        if k == 0: first = t[skin].mean(0)
        lids[k * EYE[1]:(k + 1) * EYE[1], side * EYE[0]:(side + 1) * EYE[0]] = np.clip(t * (first / t[skin].mean(0)), 0, 255)

still = np.median(np.array(frames[FIRST::6]), axis=0).astype(np.uint8)[:, :WIDTH]
blobs = [webp(still, 80), webp(atlas, 90), net, webp(lids, 90)] + [webp(frames[i][:, X0:X1], 74) for i in range(FIRST, n)]
head = {"fps": fps, "size": [WIDTH, frames[0].shape[0]], "x": [X0, X1], "first": FIRST, "moods": MOODS, "idle": IDLE, "lids": len(LIDS), "eye": EYE, "open": LIDS[0] - FIRST, "eyes": [[round(float(v), 2) for v in e.ravel()] for e in eye[FIRST:]], "lips": [1 if v in LIPS or (abs(mean[v, 0]) < 60 and -14 < mean[v, 1] < 16) else 0 for v in use] + [0] * len(edge), "points": int(points.shape[1]), "triangles": len(triangles), "turn": [[round(float(v), 2) for v in t] for t in turn[FIRST:]], "tile": TILE, "cols": COLS, "origin": [float(o) for o in origin],
        "centre": [round(float(v)) for v in marks[150:].mean(0)[1]], "mouths": mouths, "lens": [len(b) for b in blobs],
        "face": [[round(float(v), 5) for v in to_face[i].ravel()] + [round(float(v), 1) for v in light[i]] for i in range(FIRST, n)]}
text = json.dumps(head, separators=(",", ":")).encode()
data = struct.pack("<I", len(text)) + text + b"".join(blobs)
for o in OUT:
    o.write_bytes(data)
print(n, "frames,", len(mouths), "mouths,", round(len(data) / 1e6, 1), "MB; atlas", atlas.shape, round(len(blobs[1]) / 1e3), "KB")
if "--look" in sys.argv:
    cv2.imwrite("look_lids.jpg", lids); cv2.imwrite("look_atlas.jpg", cv2.resize(atlas, None, fx=0.55, fy=0.55)); cv2.imwrite("look_still.jpg", still)
    d = np.std(np.array(frames[FIRST::6]).astype(np.float32).mean(3), axis=0)
    print("still background wobble, left", d[:, :X0].mean().round(2), "right", d[:, X1:].mean().round(2), "| seam", d[:560, X0 - 4:X0 + 4].mean().round(2), d[:560, X1 - 4:X1 + 4].mean().round(2), "| top row", d[0].max().round(1))
