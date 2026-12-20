"""Put human COSMOS into index.html (both copies). Safe to run again after editing humanoid/human-face.js,
or after another build script has regenerated index.html."""
import base64, re
from pathlib import Path

HERE = Path(__file__).resolve().parent
TARGETS = [HERE / "index.html", HERE.parent / "Jarvis_Setup_Package" / "cosmos frontend" / "index.html"]
START, END = "<!-- cosmos-human-face -->", "<!-- /cosmos-human-face -->"
# (original, patched): no neon figure, hair, fog, waves or bloom, and tell the face layer which state she is in
PATCHES = [
    ('.get("off")||"").split(",").filter(Boolean))', '.get("off")||"").split(",").filter(Boolean).concat("hair","figure","fog","waves","bloom"))'),
    ('j=a.hair?Nw(', 'j=a.hair&&!Ur.has("hair")?Nw('),
    ('window.__cosmos_set_state=r;let g=0', 'window.__cosmos_set_state=r;window.__cosmos_face_state=n;let g=0'),
    ('        // 0. Smoothly close', '        window.__cosmos_state_hook && window.__cosmos_state_hook(d);\n        // 0. Smoothly close'),
    # the camera is for the video call only: a sharper picture, no second microphone, no hand tracking for the old 3D figure
    ('{video:{facingMode:"user",width:320,height:240},audio:!0}', '{video:{facingMode:"user",width:{ideal:640},height:{ideal:480}}}'),
    ('const ae=await new Promise(be=>{try{E=URL', 'if(window.__cosmos_camera)return p("");const ae=await new Promise(be=>{try{E=URL'),
    ('content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"'),
    # her film starts loading with the page
    ('  <head>\n', '  <head>\n    <link rel="preload" href="humanoid/video-face.bin" as="fetch" crossorigin>\n'),
    ('  setInterval(() => {\n    const isCamOn', '  setInterval(() => {\n    if (window.__cosmos_camera) return;\n    const isCamOn'),
]

uri = "data:image/webp;base64," + base64.b64encode((HERE / "humanoid/cosmos-human-v1.webp").read_bytes()).decode()
js = (HERE / "humanoid/video-face.js").read_text(encoding="utf-8") + (HERE / "humanoid/human-face.js").read_text(encoding="utf-8").replace("__PORTRAIT__", uri)
block = f"{START}\n<script>\n{js}</script>\n{END}\n"

for path in TARGETS:
    if not path.exists():
        continue
    html = path.read_bytes().decode("utf-8")
    html = re.sub(re.escape(START) + r".*?" + re.escape(END) + r"\r?\n", "", html, flags=re.S)
    for old, new in PATCHES:
        if new in html:
            continue
        if html.count(old) != 1:
            raise SystemExit(f"{path}: expected exactly one match for {old!r}, found {html.count(old)}")
        html = html.replace(old, new)
    at = html.rindex("</body>")
    path.write_bytes((html[:at] + block + html[at:]).encode("utf-8"))
    print("updated", path)
