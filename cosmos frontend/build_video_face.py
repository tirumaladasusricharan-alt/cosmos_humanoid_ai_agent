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
OPEN = 147                      # wide open, with a gap between the upper and the lower teeth
TEETH = (160, 80)               # the piece of face space that holds them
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
UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]       # the inner edges of her lips
DOWN = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
OUTER_UP, OUTER_DOWN = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291], [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291]
def patch(i, size, at, scale=1.0):                            # a piece of frame i in face space, its corner at "at"
    back = cv2.invertAffineTransform(to_face[i].astype(np.float64))
    return cv2.warpAffine(frames[i], back @ np.array([[1 / scale, 0, at[0]], [0, 1 / scale, at[1]], [0, 0, 1]], float), size, flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)

# The tracker puts the inner edges of her lips a little too low, most of all when they are closed. The picture knows better:
# closed lips meet in a dark line, and an open lip ends where its red ends.
def true_edges(i):
    img = cv2.GaussianBlur(patch(i, (800, 480), (-100, -50), 4), (9, 5), 0).astype(float)
    red, lum = img[..., 2] - img[..., 1], img.mean(2)
    out = []
    for inner, outer, way in ((UP, OUTER_UP, 1), (DOWN, OUTER_DOWN, -1)):
        row = []
        for k in range(1, 10):
            x, y = (flat[i, inner[k]] + [100, 50]) * 4
            y0 = (np.interp(flat[i, inner[k], 0], flat[i, outer, 0], flat[i, outer, 1]) + 50) * 4
            col = int(round(x))
            if gap[i] < 1.2:
                ys = np.arange(int(y - 34), int(y + 14)); row.append(ys[np.argmin(lum[ys, col] + 0.04 * (ys - y + 12) ** 2)] - y)
            else:
                ys = np.arange(int(min(y, y0) + (6 if way > 0 else -18)), int(max(y, y0) + (18 if way > 0 else -6)))
                fall = -way * np.gradient(red[:, col])[ys] - 0.004 * (ys - y) ** 2 / 4
                row.append(ys[np.argmax(fall)] - y)
        out.append(np.array(row) / 4)
    return out
fix = {}
for name, rows in (("shut", [i for i in MOUTHS if gap[i] < 0.6]), ("open", [i for i in MOUTHS if gap[i] > 5])):
    fix[name] = np.median([true_edges(i) for i in rows], axis=0)
    fix[name] = np.array([np.polyval(np.polyfit(np.arange(9), r, 2), np.arange(9)) for r in fix[name]])
    print("lip edges moved,", name, len(rows), "frames: upper", fix[name][0].round(1), "lower", fix[name][1].round(1))
seam = np.mean([e + flat[IDLE, ids[1:10], 1] for e, ids in zip(true_edges(IDLE), (UP, DOWN))], axis=0); seam = np.polyval(np.polyfit(np.arange(9), seam, 4), np.arange(9))
part = np.clip(gap / 5, 0, 1)[:, None]
for r, ids in enumerate((UP, DOWN)):
    flat[:, ids[1:10], 1] += fix["shut"][r] * (1 - part) + fix["open"][r] * part
    flat[IDLE, ids[1:10], 1] = seam                              # her resting lips are cut exactly along their line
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

# how every point moves with the opening and the width of her mouth, and with the turn of her head (seen in her nose)
turn = flat[:, 1] - flat[MOUTHS, 1].mean(0)
def features(i): return np.stack([np.ones(len(i)), gap[i], wide[i] - 60, gap[i] ** 2 / 10, turn[i, 0], turn[i, 1]], 1)
F = features(np.array(MOUTHS))
moves = np.linalg.solve(F.T @ F + np.diag([0, .5, .5, .5, 5, 5]), F.T @ points[MOUTHS].reshape(len(MOUTHS), -1))
off = (F @ moves).reshape(len(MOUTHS), -1, 2) - points[MOUTHS]
print("points", len(use), "+", len(edge), "triangles", len(triangles), "| model error", np.abs(off).mean().round(2), "lips", np.abs(off[:, [use.index(v) for v in (13, 14, 61, 291, 0, 17)]]).mean().round(2))
print("opening", gap[MOUTHS].min().round(1), np.median(gap[MOUTHS]).round(1), gap[MOUTHS].max().round(1), "width", np.percentile(wide[MOUTHS], [0, 25, 50, 75, 100]).round(1))

# ---- her teeth: one set, from one wide open mouth. The upper ones are fixed to her skull, so they never move in face space;
# the lower ones ride on the jaw. Lips are always her resting lips, bent, so nothing is ever faded over anything else.
TW, TH = TEETH
corner = np.array([-TW / 2, -32.0])
big = patch(OPEN, (TW * 2, TH * 2), corner, 2)
ring = [(flat[OPEN, v] - corner) * 2 for v in UP + DOWN[::-1]]
hole = np.zeros(big.shape[:2], np.uint8); cv2.fillPoly(hole, [np.round(np.array(ring)).astype(np.int32)], 255)
R, G = big[..., 2].astype(int), big[..., 1].astype(int)
white = ((R - G < 42) & (G > 105)).astype(np.uint8) * 255                                  # the tracked edge cuts the teeth a little short
hole = cv2.erode(hole, np.ones((5, 5), np.uint8)) | (cv2.dilate(hole, np.ones((17, 5), np.uint8)) & cv2.morphologyEx(white, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)))
gy, gx = np.mgrid[0:TH * 2, 0:TW * 2]
below = gy - np.maximum(76, 86 - 5 * ((gx - TW) / 70) ** 2)      # the dark line between the two rows of frame OPEN
dark = np.percentile(big[hole > 0], 4, axis=0)
def half(keep):                                                # one row of teeth; what the lips hid is filled in from its edge
    m = (hole > 0) & keep
    return cv2.inpaint(big, np.where(m, 0, 255).astype(np.uint8), 5, cv2.INPAINT_TELEA), m
upper, _ = half(below < 0); lower, _ = half(below >= 0)
bright = lambda img: np.clip((cv2.GaussianBlur(img, (3, 3), 0).astype(float).mean(2) - dark.mean() - 18) / 45, 0, 1)
soft = lambda d: np.clip(d / 3 + 0.5, 0, 1)
# each row ends where it turns dark, or at the line between them
masks = np.zeros_like(big); masks[..., 2] = 255 * soft(-below) * np.maximum(bright(upper), soft(-below - 14)); masks[..., 1] = 255 * soft(below) * np.maximum(bright(lower), soft(below - 14))
teeth = np.hstack([upper, lower, masks])
# where each eye is open while she rests; only there can the iris move
eyebox = np.zeros((EYE[1], 2 * EYE[0]), np.float32)
CONTOUR = ([33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], [362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382])
for side, ids in enumerate(CONTOUR):
    mid = (flat[IDLE, ids[0]] + flat[IDLE, ids[8]]) / 2
    m = np.zeros((EYE[1] * 8, EYE[0] * 8), np.uint8)
    cv2.fillPoly(m, [np.round((flat[IDLE, ids] - mid + np.array(EYE) / 2) * 8).astype(np.int32)], 255)
    eyebox[:, side * EYE[0]:(side + 1) * EYE[0]] = cv2.GaussianBlur(cv2.resize(m, EYE, interpolation=cv2.INTER_AREA).astype(np.float32), (0, 0), 0.9)
iris = [[round(float(v), 1) for v in flat[IDLE, k] - (flat[IDLE, a] + flat[IDLE, b]) / 2] for k, a, b in ((468, 33, 133), (473, 362, 263))]
net = np.array(triangles, np.uint16).tobytes() + np.round(points[FIRST:] * 64).astype(np.int16).tobytes()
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
blobs = [webp(still, 80), webp(teeth, 101), net, webp(lids, 90), webp(cv2.merge([eyebox.astype(np.uint8)] * 3), 101)] + [webp(frames[i][:, X0:X1], 74) for i in range(FIRST, n)]
head = {"fps": fps, "size": [WIDTH, frames[0].shape[0]], "x": [X0, X1], "first": FIRST, "moods": MOODS, "idle": IDLE, "lids": len(LIDS), "eye": EYE, "open": LIDS[0] - FIRST, "eyes": [[round(float(v), 2) for v in e.ravel()] for e in eye[FIRST:]], "points": int(points.shape[1]), "triangles": len(triangles), "turn": [[round(float(v), 2) for v in t] for t in turn[FIRST:]], "teeth": TEETH, "corner": [float(v) for v in corner], "jaw": round(float(flat[OPEN, 14, 1]), 2), "dark": [round(float(v) / 255, 3) for v in dark[::-1]], "lamp": [round(float(v), 1) for v in light[OPEN]],
        "up": [use.index(v) for v in UP], "down": [use.index(v) for v in DOWN], "iris": iris,
        "centre": [round(float(v)) for v in marks[150:].mean(0)[1]], "lens": [len(b) for b in blobs],
        "face": [[round(float(v), 5) for v in to_face[i].ravel()] + [round(float(v), 1) for v in light[i]] for i in range(FIRST, n)]}
text = json.dumps(head, separators=(",", ":")).encode()
data = struct.pack("<I", len(text)) + text + b"".join(blobs)
for o in OUT:
    o.write_bytes(data)
print(n, "frames,", round(len(data) / 1e6, 1), "MB; teeth", round(len(blobs[1]) / 1e3), "KB")
if "--look" in sys.argv:
    cv2.imwrite("look_lids.jpg", lids); cv2.imwrite("look_teeth.png", np.vstack([np.hstack([big, upper]), np.hstack([lower, masks])])); cv2.imwrite("look_eyes.png", eyebox); cv2.imwrite("look_still.jpg", still)
    d = np.std(np.array(frames[FIRST::6]).astype(np.float32).mean(3), axis=0)
    print("still background wobble, left", d[:, :X0].mean().round(2), "right", d[:, X1:].mean().round(2), "| seam", d[:560, X0 - 4:X0 + 4].mean().round(2), d[:560, X1 - 4:X1 + 4].mean().round(2), "| top row", d[0].max().round(1))
