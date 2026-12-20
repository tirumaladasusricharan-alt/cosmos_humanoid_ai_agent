/* COSMOS as a person: an animated portrait in a warm room, framed like a video call.
   She sits in the space the chat panel leaves free, and reacts to idle / listening / talking. */
(() => {
  const SRC = "__PORTRAIT__";
  const W = 864, H = 1152;                         // portrait pixels
  const CROP = 846;                                // the portrait row that sits on the window's bottom edge
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const phone = matchMedia("(max-width: 720px), (max-height: 500px)");

  const FRAG = `
  precision highp float;
  uniform sampler2D uMap; varying vec2 vUv;
  uniform vec4 uHead;   // yaw, pitch, roll, unused
  uniform vec4 uMouth;  // jaw (px), width (-1 rounded .. 1 stretched), teeth, lips pressed
  uniform vec4 uExpr;   // smile, inner brows up, outer brows up, frown (px)
  uniform vec4 uEyes;   // blink, gaze x, gaze y (px), squint
  uniform vec4 uSide;   // smile left-right, brows left-right, blink of the second eye, unused
  uniform vec3 uRim; uniform float uRimK;
  const vec2 SIZE = vec2(${W}.0, ${H}.0);
  vec4 tex(vec2 p) { return texture2D(uMap, p / SIZE); }
  float bump(vec2 p, vec2 c, vec2 r) { vec2 q = (p - c) / r; return exp(-dot(q, q)); }

  vec2 gaze(vec2 p, vec2 c, float hw, vec2 iris) {  // the iris moves inside the open eye; the lower lid lifts in a squint
    p.y += uEyes.w * bump(p, vec2(c.x, 381.0), vec2(34.0, 8.0));
    float t = (p.x - c.x) / hw; if (abs(t) >= 1.0) return p;
    float k = 1.0 - t * t, r = length(p - iris - uEyes.yz) / 19.0;
    float open = smoothstep(-1.0, 4.0, p.y - (c.y - 15.0 * k)) * smoothstep(-1.0, 3.0, c.y + 7.0 * k - p.y);
    return p - uEyes.yz * exp(-r * r * r * r) * open;
  }
  vec3 lid(vec3 under, vec2 p, vec2 c, float hw, float shut) {   // an eyelid that closes over the eye
    float t = (p.x - c.x) / hw; if (abs(t) >= 1.0 || shut < 0.04) return under;
    float k = 1.0 - t * t, top = c.y - 16.0 * k, from = top - 6.0 * k, edge = mix(top, c.y + 8.0 * k, shut);
    if (p.y < from || p.y > edge + 6.0) return under;
    float way = clamp((p.y - from) / max(0.5, edge - from), 0.0, 1.0), on = smoothstep(0.04, 0.22, shut);
    vec3 skin = tex(vec2(c.x + t * hw * 0.75, c.y - 30.0 + 4.0 * way)).rgb;
    skin *= mix(0.93, 1.0, smoothstep(0.0, 0.5, way)) * (1.0 - 0.14 * smoothstep(0.65, 1.0, way)) * (0.80 + 0.20 * k);
    under = mix(under, skin, on * smoothstep(0.0, 0.10, way) * smoothstep(0.0, 0.22, k) * smoothstep(edge + 0.8, edge - 0.8, p.y));
    float line = smoothstep(2.4, 0.5, abs(p.y - edge));
    float hairs = smoothstep(5.0, 0.0, p.y - edge) * step(edge, p.y) * (0.5 + 0.5 * sin(p.x * 2.1 + (p.y - edge) * 0.5 * t));
    return mix(under, vec3(0.15, 0.09, 0.07), on * smoothstep(0.0, 0.35, k) * max(line * 0.75, hairs * 0.4));
  }
  void main() {
    vec2 p = vUv * SIZE;
    // the head turns, the shoulders stay
    float h = 1.0 - smoothstep(560.0, 800.0, p.y);
    vec2 piv = vec2(432.0, 690.0), d = p - piv;
    float cs = cos(uHead.z * h), sn = sin(uHead.z * h);
    p = piv + vec2(cs * d.x + sn * d.y, -sn * d.x + cs * d.y);
    float depth = h * (0.35 + 0.65 * bump(p, vec2(432.0, 420.0), vec2(170.0, 230.0)));
    p -= uHead.xy * depth;
    float a = tex(p).a;

    // brows: inner ends (worry), outer ends (interest, surprise), and drawn together (concentration)
    float bl = bump(p, vec2(396.0, 326.0), vec2(26.0, 17.0)), br = bump(p, vec2(466.0, 325.0), vec2(26.0, 17.0));
    float ol = bump(p, vec2(332.0, 319.0), vec2(40.0, 17.0)), or_ = bump(p, vec2(532.0, 317.0), vec2(40.0, 17.0));
    p.y += uExpr.y * (bl + br) + uExpr.z * ((ol + 0.6 * bl) * (1.0 + uSide.y) + (or_ + 0.6 * br) * (1.0 - uSide.y)) - 0.55 * uExpr.w * (bl + br);
    p.x += uExpr.w * (br - bl) * 0.8;
    // smile: corners up and out, cheeks lift
    float cl = bump(p, vec2(363.0, 507.0), vec2(30.0, 24.0)), cr = bump(p, vec2(499.0, 506.0), vec2(30.0, 24.0));
    cl *= 1.0 + uSide.x; cr *= 1.0 - uSide.x;
    p += vec2(0.7 * (cl - cr), cl + cr) * uExpr.x;
    p.y += uExpr.x * 0.45 * (bump(p, vec2(330.0, 450.0), vec2(42.0, 36.0)) + bump(p, vec2(533.0, 450.0), vec2(42.0, 36.0)));
    // rounded or stretched lips
    p.x = 431.0 + (p.x - 431.0) * (1.0 - 0.24 * uMouth.y * bump(p, vec2(431.0, 516.0), vec2(95.0, 42.0)));
    // pressed lips
    p.y += uMouth.w * 2.6 * (bump(p, vec2(431.0, 534.0), vec2(55.0, 12.0)) - bump(p, vec2(431.0, 500.0), vec2(55.0, 9.0)));

    // the mouth: everything below the lip line drops with the jaw
    float t = (p.x - 431.0) / 66.0;
    float open = uMouth.x * pow(max(0.0, 1.0 - t * t), 1.4);      // the corners stay together
    float line = 515.5 - 10.0 * pow(min(1.0, abs((p.x - 431.0) / 69.0)), 2.6);
    float up = open * 0.16, y0 = line - up, y1 = line + open * 0.84;
    vec4 col; float inside = 0.0; vec2 q = p;
    if (p.y < y0) p.y += up * smoothstep(line - 34.0, line, p.y);
    else if (p.y > y1) {
      float jaw = uMouth.x * 0.84 * exp(-pow((p.x - 431.0) / 105.0, 2.0));
      float drop = mix(jaw, open * 0.84, 1.0 - smoothstep(line + 12.0, line + 40.0, p.y));
      p.y -= drop * (1.0 - smoothstep(560.0, 650.0, p.y));
      p.y = max(p.y, line);
    } else {
      inside = smoothstep(0.0, 1.6, p.y - y0) * smoothstep(0.0, 2.0, y1 - p.y) * smoothstep(1.0, 3.5, open);
      p.y = line;
    }

    vec2 e = p;
    p = gaze(p, vec2(355.5, 369.0), 38.0, vec2(355.5, 364.0));
    p = gaze(p, vec2(510.0, 368.0), 41.0, vec2(509.0, 363.0));
    col = tex(p);
    col.rgb = lid(col.rgb, e, vec2(355.5, 369.0), 38.0, uEyes.x);
    col.rgb = lid(col.rgb, e, vec2(510.0, 368.0), 41.0, uSide.z);

    if (inside > 0.0) {
      // seen from the skull: the upper teeth do not move with the jaw, the tongue does
      float x = abs(q.x - 431.0), y = q.y - y0, low = y1 - q.y;
      vec3 mouth = mix(vec3(0.15, 0.05, 0.05), vec3(0.09, 0.025, 0.03), smoothstep(3.0, 12.0, y));
      float tongue = smoothstep(9.0, 1.0, low + 7.0 * t * t) * smoothstep(7.0, 15.0, open);
      mouth = mix(mouth, vec3(0.56, 0.25, 0.24), tongue * 0.75);
      // centre, side, eye tooth and beyond: widths 19, 15, 16 px, each with a rounded lower edge
      float a0 = 0.0, a1 = 19.0, len = 9.5;
      if (x > 50.0) { a0 = 50.0; a1 = 66.0; len = 7.0; } else if (x > 34.0) { a0 = 34.0; a1 = 50.0; len = 8.8; } else if (x > 19.0) { a0 = 19.0; a1 = 34.0; len = 8.0; }
      float u = (x - a0) / (a1 - a0) * 2.0 - 1.0, rim = len - 1.5 * u * u * u * u;
      float tooth = smoothstep(rim + 0.8, rim - 0.8, y) * (0.35 + 0.65 * uMouth.z);
      float lit = mix(0.42, 1.0, smoothstep(0.0, 6.0, y)) * mix(0.5, 1.0, smoothstep(3.0, 11.0, open)) * (1.0 - 0.72 * smoothstep(12.0, 58.0, x));
      lit *= 1.0 - 0.16 * smoothstep(0.84, 1.0, abs(u)) - 0.06 * u * u;
      mouth = mix(mouth, vec3(0.97, 0.87, 0.77) * lit * vec3(1.0, 0.97, 0.94), tooth);
      col.rgb = mix(col.rgb, mouth, inside);
    }

    // a soft light on the edge of her hair and shoulders shows her state
    vec3 c = col.rgb;
    float n = 0.0;
    if (length((p - vec2(432.0, 440.0)) / vec2(170.0, 270.0)) < 1.0) n = 8.0;      // no edge inside the face
    else for (int i = 0; i < 8; i++) { float an = float(i) * 0.7854; n += tex(p + vec2(cos(an), sin(an)) * 7.0).a; }
    c += uRim * clamp(1.0 - n / 8.0, 0.0, 1.0) * uRimK;
    float alpha = col.a;
    gl_FragColor = vec4(min(c, 1.0) * alpha, alpha);
  }`;
  const VERT = "attribute vec2 a; varying vec2 vUv; void main(){ vUv = vec2(a.x, 1.0 - a.y); gl_Position = vec4(a * 2.0 - 1.0, 0.0, 1.0); }";

  const box = document.createElement("div");
  box.id = "cosmos-human-face";
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", "COSMOS");
  const cv = document.createElement("canvas");
  cv.width = W * 1.25; cv.height = H * 1.25;
  const css = document.createElement("style");
  css.textContent = `
    #cosmos-human-face { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1;
      background: radial-gradient(60vmax 60vmax at var(--x, 50%) 36%, #b59a80 0%, #8a705a 38%, #4d3c30 72%, #2b211b 100%); }
    #cosmos-deaf { position: fixed; left: 50%; top: 72px; transform: translateX(-50%); z-index: 60; width: max-content; max-width: 88vw; padding: 13px 20px; border: 0; border-radius: 12px; background: #ffd27a; color: #2b211b; font: 600 16px system-ui, sans-serif; cursor: pointer; }
    #cosmos-deaf[hidden] { display: none; }
    #cosmos-deaf:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
    #cosmos-human-face canvas { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
    #cosmos-self-view { position: absolute; left: 22px; top: 116px; width: 168px; border-radius: 12px; transform: scaleX(-1); z-index: 2;
      border: 1px solid rgba(255, 232, 205, 0.35); box-shadow: 0 8px 24px rgba(20, 12, 8, 0.4); pointer-events: none; }
    #cosmos-side-chat { background: rgba(43, 33, 27, 0.82) !important; border-color: rgba(255, 232, 205, 0.22) !important; box-shadow: 0 18px 50px rgba(20, 12, 8, 0.4) !important; }
    #cosmos-side-chat > * { background-color: transparent !important; background-image: none !important; }
    #cosmos-side-chat .cosmos-bubble { background: rgba(255, 240, 224, 0.12) !important; border-color: rgba(255, 232, 205, 0.18) !important; color: #fff6ec !important; }
    #cosmos-side-chat .cosmos-user { background: rgba(214, 150, 96, 0.34) !important; }
    @media (max-width: 720px), (max-height: 500px) {
      html #cosmos-side-chat { top: auto !important; left: 10px !important; right: 10px !important; bottom: calc(10px + env(safe-area-inset-bottom) + var(--kb, 0px)); width: auto !important; max-width: none;
        height: max(38vh, 220px); transform: none !important; z-index: 9998; }
      html #cosmos-side-chat.minimized { height: 46px !important; }
      html #cosmos-chat-header { cursor: pointer; min-height: 46px; box-sizing: border-box; }
      html #cosmos-minimize-btn { width: 40px !important; height: 34px !important; }
      html #cosmos-query-field { font-size: 16px !important; min-width: 0; height: 44px; box-sizing: border-box; }
      html #cosmos-send-button { width: 44px !important; height: 44px !important; }
      html .cosmos-bubble { font-size: 15px !important; }
      html .mira-page-row { left: 10px !important; right: 10px !important; gap: 6px !important; flex-wrap: nowrap !important;
        bottom: calc(var(--chat, 46px) + 18px + env(safe-area-inset-bottom) + var(--kb, 0px)) !important; }
      html .mira-page-row button { flex: 1 1 auto; height: 40px; padding: 0 4px !important; font-size: 11px !important; letter-spacing: .04em !important; }
      html.cosmos-typing .mira-page-row { display: none !important; }
      html .mira-own-row { top: calc(14px + env(safe-area-inset-top)) !important; right: 14px !important; bottom: auto !important; }
      html .mira-own-row button { height: 40px; }
      html #cosmos-self-view { left: auto; right: 14px; top: calc(66px + env(safe-area-inset-top)); width: 92px; }
    }
    @media (max-height: 500px) and (orientation: landscape) {
      html #cosmos-side-chat { left: auto !important; width: min(44vw, 340px) !important; height: calc(100vh - 20px); }
      html .mira-page-row { right: auto !important; bottom: 10px !important; }
      html .mira-page-row button { padding: 0 10px !important; }
      html .mira-own-row { right: auto !important; left: 176px !important; }
      html #cosmos-self-view { right: auto; left: 18px; }
    }`;
  document.head.appendChild(css);
  box.appendChild(cv);
  let video = null;                                // the filmed COSMOS takes over as soon as she has loaded
  if (window.__cosmos_video) {
    cv.style.display = "none";                     // the portrait is only for when the film cannot be shown, never a first glimpse
    window.__cosmos_video(box).then(v => { video = window.__cosmos_film = v; box.firstElementChild.animate([{ opacity: 0 }, { opacity: 1 }], 350); },
      e => { cv.style.display = ""; console.warn("[cosmos video]", e.message); });
  }

  // ---- phone: the chat starts as a slim bar so that she is fully visible; a tap on the bar opens it ----
  addEventListener("load", () => {
    const chat = document.getElementById("cosmos-side-chat"), head = document.getElementById("cosmos-chat-header"), fold = document.getElementById("cosmos-minimize-btn");
    if (!chat || !head || !fold) return;
    if (phone.matches && !chat.classList.contains("minimized")) fold.click();
    head.addEventListener("click", e => { if (phone.matches && !fold.contains(e.target)) fold.click(); });
    new ResizeObserver(() => document.documentElement.style.setProperty("--chat", chat.offsetHeight + "px")).observe(chat);
    const view = window.visualViewport;                    // the on-screen keyboard must not cover the text field
    const fit = () => {
      const kb = view ? Math.max(0, innerHeight - view.height - view.offsetTop) : 0;
      document.documentElement.style.setProperty("--kb", (kb > 80 ? kb : 0) + "px");
      document.documentElement.classList.toggle("cosmos-typing", phone.matches && document.activeElement && document.activeElement.id === "cosmos-query-field");
    };
    if (view) { view.addEventListener("resize", fit); view.addEventListener("scroll", fit); }
    document.addEventListener("focusin", fit); document.addEventListener("focusout", () => setTimeout(fit, 50));
  });

  let gl, U, ready = false;
  const img = new Image();
  function setup() {
    gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error("[cosmos face]", gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    U = Object.fromEntries(["uHead", "uMouth", "uExpr", "uEyes", "uSide", "uRim", "uRimK"].map(n => [n, gl.getUniformLocation(prog, n)]));
    gl.viewport(0, 0, cv.width, cv.height);
    ready = true;
  }
  img.onload = setup;
  img.src = SRC;
  cv.addEventListener("webglcontextlost", e => { e.preventDefault(); ready = false; });
  cv.addEventListener("webglcontextrestored", setup);

  const mouse = { x: 0, y: 0, at: -1e9 };
  addEventListener("pointermove", e => {
    mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = e.clientY / innerHeight * 2 - 1; mouse.at = performance.now();
  });

  const RIM = { idle: [0.30, 0.22, 0.15], listening: [0.30, 0.62, 0.66], talking: [0.95, 0.66, 0.34] };
  const s = { yaw: 0, pitch: 0, roll: 0, jaw: 0, wide: 0, teeth: 0, press: 0, smile: 0, inner: 0, outer: 0, frown: 0, squint: 0,
    gx: 0, gy: 0, rimK: 0.8, rim: [...RIM.idle], side: 0, brow: 0 };
  const speed = {};                                // of each feature that moves like a muscle
  let mid = null, ground = null, last = 0, blink = { at: 2500, open: 190, depth: 1, again: false }, look = { x: 0, y: 0, until: 0 };

  // ---- speech: mouth shapes from the letters of each word, at the moment she says it ----
  //            [jaw px, width, teeth, pressed]
  const SHAPE = {
    a: [17, 0.15, 0.5, 0], e: [10.5, 0.5, 0.8, 0], i: [6.5, 0.75, 0.9, 0], o: [13, -0.85, 0.1, 0], u: [6, -1.1, 0, 0], w: [4, -1, 0, 0], y: [5, 0.6, 0.8, 0],
    m: [0, 0, 0, 1], b: [0, 0, 0, 1], p: [0, 0, 0, 1], f: [2.5, 0.1, 1, 0.3], v: [2.5, 0.1, 1, 0.3],
    s: [2.5, 0.5, 1, 0], z: [2.5, 0.5, 1, 0], t: [4, 0.25, 0.8, 0], d: [4.5, 0.2, 0.7, 0], n: [4, 0.2, 0.6, 0], l: [6, 0.2, 0.6, 0],
    r: [5, -0.4, 0.3, 0], c: [4.5, 0, 0.7, 0], j: [4, -0.5, 0.8, 0], k: [6, 0.1, 0.4, 0], g: [6, 0.1, 0.4, 0], q: [5, -0.7, 0.2, 0], h: [7, 0.1, 0.3, 0], x: [4, 0.2, 0.8, 0],
  };
  const TELUGU = [[/[పఫబభమం]/, "m"], [/[వ]/, "v"], [/[సశషజఝచఛ]/, "s"], [/[ఆఅా]/, "a"], [/[ఇఈిీృయ]/, "i"], [/[ఉఊుూ]/, "u"], [/[ఎఏఐెేై]/, "e"], [/[ఒఓఔొోౌ]/, "o"], [/[లళనణ]/, "l"], [/[రఱ]/, "r"], [/[\u0c15-\u0c39]/, "t"]];
  const REST = [0, 0, 0, 0];
  // English spelling to sounds: groups of letters that make one sound
  const SOUNDS = { tion: "jen", sion: "jen", th: "l", sh: "j", ch: "j", ph: "f", wh: "w", ck: "k", ng: "n", qu: "kw", oo: "u", ee: "i", ea: "i", ie: "i",
    ou: "au", ow: "ou", oa: "o", ai: "ei", ay: "ei", ey: "i", oi: "oi", oy: "oi", au: "o", aw: "o", igh: "ai", er: "er", ir: "er", ur: "er", gh: "" };
  const cache = new Map();
  function sounds(word) {                  // [shape key, relative length]
    if (cache.has(word)) return cache.get(word);
    let keys = "";
    const low = word.toLowerCase();
    if (/[\u0c00-\u0c7f]/.test(low)) [...low].forEach((ch, n, all) => {
      keys += (TELUGU.find(([re]) => re.test(ch)) || [])[1] || "";
      if (/[\u0c15-\u0c39]/.test(ch) && !/[\u0c3e-\u0c4d]/.test(all[n + 1] || "")) keys += "a";   // consonants carry an "a"
    });
    else keys = low.replace(/([a-z]{2,}[^aeiou\W])e\b/, "$1").replace(/(.)\1/g, (m, c) => "eo".includes(c) ? m : c)
      .replace(/tion|sion|igh|th|sh|ch|ph|wh|ck|ng|qu|oo|ee|ea|ie|ou|ow|oa|ai|ay|ey|oi|oy|au|aw|er|ir|ur|gh|\d/g, m => SOUNDS[m] ?? "en").replace(/[^a-z]/g, "");
    const out = [...(keys || "e")].map(k => [k, "aeiou".includes(k) ? 1.9 : "mbp".includes(k) ? 1.1 : 0.8]);
    if (cache.size > 400) cache.clear();
    cache.set(word, out);
    return out;
  }

  // ---- expressions: the feeling of each sentence ----
  const FEEL = [
    ["sorry", /\b(sorry|apolog|unfortunately|sad|miss(ed)? you|hurt|pain|lost|lonely|tired|hard day|passed away|regret|క్షమించ|బాధ)/i],
    ["worry", /\b(error|problem|careful|warning|fail|issue|danger|risk|wrong|can't|cannot|couldn't|unable|broken|jagratta|సమస్య|జాగ్రత్త)/i],
    ["wow", /\b(wow|whoa|amazing|incredible|unbelievable|really\?|no way|guess what|fantastic|brilliant)/i],
    ["happy", /\b(happy|great|love|welcome|namaste|glad|awesome|congrat|thank|perfect|beautiful|wonderful|good (morning|evening|job)|proud|nice|haha|fun|excited|done|నమస్తే|బాగ|సంతోష)/i],
    ["think", /\b(maybe|perhaps|hmm|i think|let me|consider|wonder|depends|actually|because|means|basically|ఆలోచ)/i],
  ];
  const FLOW = ["warm", "explain", "earnest", "playful", "explain", "warm", "earnest"];
  const POSE = {
    calm:  { smile: -1 },
    // how a face moves through ordinary sentences
    warm:    { smile: 3.6, outer: 1.5, squint: 2 },
    explain: { smile: -0.5, inner: 3, outer: 6.5, pitch: -1.5 },
    earnest: { smile: -3.5, inner: 4, outer: 0.5, frown: 2.5, squint: 1, roll: 0.018, pitch: 2 },
    playful: { smile: 5, side: 0.55, outer: 4.5, brow: 0.6, squint: 2.2, roll: -0.026 },
    happy: { smile: 6.5, outer: 3, squint: 3.5, pitch: -1 },
    wow:   { smile: 1, inner: 4, outer: 10, squint: -2.5, pitch: -3 },
    sorry: { smile: -8.5, inner: 9, outer: -2, pitch: 4, roll: 0.03 },
    worry: { smile: -6.5, inner: 1, outer: -1.5, frown: 7, squint: 2.5 },
    think: { smile: -4.5, outer: 2.5, frown: 3.5, squint: 1.5, roll: -0.02 },
    ask:   { smile: 1, inner: 3.5, outer: 6.5, roll: 0.026, pitch: -2 },
    listen:{ smile: 1, outer: 2.8, roll: 0.024, pitch: 2 },
    muse:  { smile: -4, outer: 3, frown: 2.5, squint: 1.2, roll: -0.022, pitch: -2 },
  };
  let talk = null;
  function prepare(sp) {
    // each spoken word belongs to a phrase, and each phrase has one feeling
    const spans = [];
    let from = 0, turn = Math.random() * FLOW.length | 0;
    for (const t of sp.text.match(/[^.!?।]+[.!?।]*/g) || [sp.text]) {
      const feel = /\?\s*$/.test(t) ? "ask" : (FEEL.find(([, re]) => re.test(t)) || [/!\s*$/.test(t) ? "happy" : ""])[0];
      (t.match(/[^,;:—]+[,;:—]*/g) || [t]).forEach((part, n) => {
        spans.push({ to: from += part.length, feel: feel && (n === 0 || feel !== "think") ? feel : FLOW[turn++ % FLOW.length],
          yaw: 9 * (Math.random() - 0.5), pitch: 5 * (Math.random() - 0.5), roll: 0.05 * (Math.random() - 0.5) });
      });
    }
    let at = 0, prev = -1;
    const track = [], words = sp.words.map(([t, d, w], n) => {
      const hit = sp.text.indexOf(w, at); if (hit >= 0) at = hit + 1;
      const k = Math.max(0, spans.findIndex(x => at - 1 < x.to)), first = k !== prev; prev = k;
      const small = /^(a|an|the|to|of|and|in|is|it|at|as|for|or|i|am|are|was|be|on|that|this|with|your|my)$/i.test(w);
      const stress = !small && (first || w.length > 6 || /^(very|so|never|always|now|not|you|love|best)$/i.test(w));
      // small words are mumbled, important ones are opened up; no two words are quite alike
      const size = (small ? 0.6 : stress ? 1.15 : 0.9) * (0.88 + 0.24 * Math.random());
      const list = sounds(w), total = list.reduce((a, x) => a + x[1], 0);
      let c = t;
      for (const [key, len] of list) {
        const l = d * len / total, [jaw, wide, teeth, press] = SHAPE[key];
        track.push({ t: c + l / 2, l, jaw: jaw * size, wide, teeth, press }); c += l;
      }
      const next = sp.words[n + 1];
      if (!next || next[0] - t - d > 0.1) track.push({ t: t + d + 0.09, l: 0.12, jaw: 0.8, wide: 0, teeth: 0, press: 0 });
      return { t, d, w, span: spans[k], stress, no: /^(no|not|never|don't|can't|won't|nothing|కాదు|లేదు)$/i.test(w) };
    });
    if (sp.sound) listenTo(sp.sound, words, track);
    return { id: sp.id, t0: 0, words, track, i: 0, j: 0 };
  }
  // The spelling says which sounds come, her voice says when: inside each word, loud moments are vowels, hissing ones are
  // s, sh, f or t, and quiet ones are closed lips. "sound" has two letters for every 20 ms: loudness and hiss, each 0 to 61.
  function listenTo(sound, words, track) {
    const num = c => c > 96 ? c - 61 : c > 64 ? c - 55 : c - 48, N = sound.length >> 1, loud = [], hiss = [];
    for (let i = 0; i < N; i++) { loud.push(num(sound.charCodeAt(2 * i)) / 61); hiss.push(num(sound.charCodeAt(2 * i + 1)) / 61); }
    const top = [...loud].sort((a, b) => b - a)[N / 12 | 0] || 1;
    track.length = 0;
    words.forEach((w, n) => {
      const list = sounds(w.w), K = list.length, total = list.reduce((a, x) => a + x[1], 0);
      const from = Math.max(0, Math.round(w.t * 50) - 1), next = words[n + 1], to = Math.min(N, Math.max(from + K, Math.round(Math.min(w.t + w.d + 0.04, next ? next.t + 0.02 : 1e9) * 50))), L = to - from;
      const peak = Math.max(0.05, ...loud.slice(from, to));
      const cost = list.map(([key]) => {                   // how badly each sound fits each moment, summed up
        let s = 0; const out = [0];
        for (let i = from; i < to; i++) {
          const v = loud[i] / peak, h = hiss[i];
          out.push(s += "aeiou".includes(key) ? 1 - v + 0.6 * h : "pb".includes(key) ? 1.3 * v : "szfjcxt".includes(key) ? 0.9 - 1.6 * h + 0.2 * v : key === "m" ? Math.abs(v - 0.45) : 0.35);
        }
        return out;
      });
      let best = [0], back = [];
      for (let i = 1; i <= L; i++) best[i] = 1e9;
      list.forEach(([, len], k) => {
        const now = new Array(L + 1).fill(1e9), prev = new Array(L + 1).fill(0), ideal = Math.max(1, L * len / total);
        for (let e = k + 1; e <= L; e++) for (let b = k; b < e; b++) {
          const c = best[b] + cost[k][e] - cost[k][b] + 1.1 * (e - b - ideal) ** 2 / ideal;
          if (c < now[e]) { now[e] = c; prev[e] = b; }
        }
        best = now; back.push(prev);
      });
      const cuts = [L]; for (let k = K - 1; k >= 0; k--) cuts.unshift(back[k][cuts[0]]);
      list.forEach(([key], k) => {
        const b = from + cuts[k], e = from + Math.max(cuts[k + 1], cuts[k] + 1), l = (e - b) / 50, [jaw, wide, teeth, press] = SHAPE[key];
        const v = Math.max(0, ...loud.slice(b, e)) / top;
        track.push({ t: (b + e) / 100, l, jaw: jaw * Math.min(1.15, 0.35 + 0.75 * v), wide, teeth, press });
      });
      for (let i = to; i < Math.min(N, next ? Math.round(next.t * 50) - 1 : N); i += 4)      // a real silence closes the lips
        if (loud[i] < 0.2 * top) track.push({ t: i / 50 + 0.04, l: 0.1, jaw: 0.3, wide: 0, teeth: 0, press: 0 });
    });
    track.sort((a, b) => a.t - b.t);
  }
  // Lips blend neighbouring sounds, as muscles do: the heavy jaw follows syllables, the lips follow each sound,
  // and only m, b and p must really close.
  function lips(t) {
    const list = talk.track;
    while (talk.j < list.length - 1 && list[talk.j].t < t - 0.25) talk.j++;
    let wj = 0.02, wl = 0.02, jaw = 0, wide = 0, teeth = 0, shut = 0;
    for (let i = talk.j; i < list.length && list[i].t < t + 0.25; i++) {
      const e = list[i], x = e.t - t, a = e.l * Math.exp(-((x / 0.072) ** 2)), b = e.l * Math.exp(-((x / 0.05) ** 2));
      wj += a; jaw += a * e.jaw; wl += b; wide += b * e.wide; teeth += b * e.teeth;
      if (e.press) shut = Math.max(shut, e.press * Math.exp(-((x / Math.max(0.035, e.l * 0.55)) ** 2)));
    }
    return [jaw / wj * (1 - 0.97 * shut), wide / wl, teeth / wl, shut * 0.8];
  }
  function speech(now, sp, at) {           // sp.pos seconds had been spoken at time "at"
    if (!sp) { talk = null; return null; }
    const t0 = at - sp.pos * 1000;
    if (!talk || talk.id !== sp.id) { talk = prepare(sp); talk.t0 = t0; }
    else if (t0 < talk.t0) talk.t0 += Math.max(-1.5, t0 - talk.t0);   // answers only ever arrive late, so the earliest one is right
    const t = (now - talk.t0) / 1000;
    while (talk.i < talk.words.length - 1 && t >= talk.words[talk.i + 1].t) talk.i++;
    const w = talk.words[talk.i], next = talk.words[talk.i + 1];
    if (!w) return { shape: REST, span: { feel: "calm", yaw: 0, pitch: 0, roll: 0 }, beat: 0, gap: 0, no: 0 };
    const since = t - w.t, gap = since - w.d;
    return { shape: lips(t + 0.035), span: next && next.t - t < 0.22 ? next.span : w.span,      // the face changes just before the words do
      beat: w.stress && since > 0 && since < 0.4 ? Math.sin(Math.PI * since / 0.4) : 0, gap, no: w.no && since < 0.7 ? Math.sin(since * 13) * (1 - since / 0.7) : 0 };
  }
  // the page's own TALKING button has no words behind it, so it plays a sample line
  const DEMO = "Namaste Boss! I love working with you. Hmm, let me think about that. Wow, this is amazing! Sorry, that was a problem. What should we build next?";
  let demo = null;

  // ---- each reply from the server passes through here before the page uses it ----
  const estimate = text => text.split(/\s+/).filter(Boolean).reduce((a, w) => {
    const t = a.length ? a[a.length - 1].end : 0.1, d = 0.14 + Math.min(12, w.length) * 0.045;
    a.push(Object.assign([t, d, w.replace(/[.,!?]/g, "")], { end: t + d + (/[.!?]$/.test(w) ? 0.45 : /,$/.test(w) ? 0.2 : 0.03) }));
    return a;
  }, []);
  let guess = null;
  // with the microphone off she cannot hear him, and that must be impossible to miss
  const deafNote = document.createElement("button");
  deafNote.id = "cosmos-deaf"; deafNote.type = "button"; deafNote.hidden = true;
  deafNote.textContent = "Microphone is off. Tap here to talk to me.";
  deafNote.onclick = () => { deafNote.hidden = true; fetch("/api/mic_toggle", { method: "POST" }).catch(() => {}); };
  document.body.appendChild(deafNote);
  window.__cosmos_state_hook = d => {
    const now = performance.now();
    if (d.mode === "cloud") cloud(d, now);
    else if (d.state === "talking" && !("speech" in d) && d.last_response) {      // a server without word timing
      if (!guess || guess.text !== d.last_response) guess = { id: now, at: now, text: d.last_response, words: estimate(d.last_response) };
      d.speech = { ...guess, pos: (now - guess.at) / 1000 };
    } else if (d.state !== "talking") guess = null;
    window.__cosmos_live = d; window.__cosmos_live_at = now;
    deafNote.hidden = d.mic_enabled !== false;
  };

  // ---- cloud: this browser is her voice and her ears ----
  const sound = new Audio();
  let line = null, heard = null, waiting = null, reply = null, said = 0;
  let clips = {};                                          // pieces of her reply, fetched before their turn comes
  function quieten() {
    sound.pause(); if (window.speechSynthesis) speechSynthesis.cancel();
    line = waiting = null;
    if (window.__cosmos_live) window.__cosmos_live.speech = null;
  }
  function hush() { quieten(); said = Infinity; }          // he interrupts: the rest stays unsaid
  function go() { if (!line && !waiting && reply && reply.pieces[said]) begin(reply.pieces[said++]); }
  sound.onended = () => { if (line && !line.own) { quieten(); go(); } };
  function begin(u) {
    quieten();
    const mine = line = { id: u.id, text: u.text, sound: u.words.length ? u.sound : "", words: u.words.length ? u.words : estimate(u.text), own: !u.audio, at: 0 };
    if (u.audio) {
      sound.src = clips[u.id] || "/api/voice/" + u.id;
      sound.play().then(() => { if (line === mine) mine.at = performance.now(); })
        .catch(e => { if (line === mine) { line = null; if (e.name === "NotAllowedError") waiting = u; } });   // the browser wants a click first
    } else if (window.speechSynthesis) {
      const s = new SpeechSynthesisUtterance(u.text);
      s.onstart = () => { mine.at = performance.now(); };
      s.onend = s.onerror = () => { if (line === mine) { line = null; go(); } };
      speechSynthesis.speak(s);
    } else line = null;
  }
  let unlocked = false;
  for (const type of ["pointerdown", "touchend", "click", "keydown"]) addEventListener(type, () => {
    if (hearing) hearing.ctx.resume();
    if (waiting) begin(waiting);
    else if (!unlocked && !line) {                         // phones allow her voice only after it was started by a touch once
      sound.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
      sound.play().then(() => { unlocked = true; }, e => { if (e.name !== "NotAllowedError") unlocked = true; });
    }
    if (navigator.wakeLock && !awake) navigator.wakeLock.request("screen").then(l => { awake = l; l.onrelease = () => { awake = null; }; }, () => {});
  });
  let awake = null;
  function cloud(d, now) {
    const u = d.utterance;
    if (heard === null) { heard = u ? u.id : ""; said = Infinity; }            // a line from before this page opened stays unsaid
    else if (u && u.id !== heard) { heard = u.id; quieten(); said = 0; Object.values(clips).forEach(c => c && URL.revokeObjectURL(c)); clips = {}; }
    reply = u;
    // a recording ends with a second of silence: between two pieces a breath is enough
    if (line && line.at && !line.own && reply && reply.pieces[said]) {
      const w = line.words[line.words.length - 1];
      if (w && sound.currentTime > w[0] + w[1] + 0.35) quieten();
    }
    go();
    if (reply) for (const p of reply.pieces.slice(said, said + 2)) if (p.audio && !(p.id in clips)) {
      clips[p.id] = "";
      const mine = clips;
      fetch("/api/voice/" + p.id).then(r => r.ok ? r.blob() : null).then(b => { if (b && mine === clips) clips[p.id] = URL.createObjectURL(b); }, () => {});
    }
    if (line && line.at) {
      d.state = "talking";
      d.speech = { id: line.id, text: line.text, words: line.words, sound: line.sound, pos: line.own ? (now - line.at) / 1000 : sound.currentTime };
    } else if (d.busy || line || (reply && reply.more && said < Infinity)) d.state = "talking";       // thinking
    ears(d.mic_enabled);
  }

  // The microphone is followed here and each complete turn goes to the server, which writes it down with Whisper.
  // This works the same in Chrome and Safari, on computers and phones.
  let hisTurn = false;                                     // he is speaking right now (cloud)
  let hearing = null, opening = false, refused = false;
  const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
    constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
    process(i) { const c = i[0][0]; if (c) for (const v of c) { this.b[this.n++] = v; if (this.n === 1024) { this.port.postMessage(this.b.slice()); this.n = 0; } } return true; }
  })`;
  function deaf() {
    if (!hearing) return;
    hisTurn = false; hearing.stream.getTracks().forEach(t => t.stop()); hearing.ctx.close(); hearing = null;
  }
  async function ears(on) {
    if (!on) { deaf(); return; }
    if (hearing && hearing.track.readyState === "ended") deaf();      // another app or a call took the microphone
    if (hearing || opening || refused || !navigator.mediaDevices || !window.AudioWorkletNode) return;
    opening = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: "text/javascript" })));
      const node = new AudioWorkletNode(ctx, "tap", { numberOfOutputs: 0 });
      ctx.createMediaStreamSource(stream).connect(node);
      hearing = { stream, ctx, track: stream.getAudioTracks()[0] };
      node.port.onmessage = follow(ctx.sampleRate);
    } catch (e) { if (e.name === "NotAllowedError" || e.name === "NotFoundError") refused = true; console.warn("[cosmos ears]", e.name, e.message); }
    opening = false;
  }
  // whose turn is it? It starts after a moment of voice and ends after 0.75 s of quiet, measured against the room's own noise
  function follow(rate) {
    const dt = 1024 / rate, levels = [];
    let chunks = [], voice = 0, quiet = 0, his = false, loud = [], again = 0;
    return ({ data }) => {
      const level = Math.sqrt(data.reduce((a, v) => a + v * v, 0) / data.length);
      const order = [...levels].sort((a, b) => a - b), noise = levels.length ? order[levels.length / 6 | 0] : 0.003;
      const usual = levels.length ? order[levels.length * 0.8 | 0] : 0.003;       // a room with a television is never quiet: he has to stand out from it
      if (!his || level < 4 * noise) { levels.push(level); if (levels.length > 8 / dt) levels.shift(); }
      chunks.push(data); hisTurn = his;
      if (!his) {
        const her = !!(line && line.at);                   // over her voice he must be clearer, and for longer
        voice = level > Math.max(her ? 0.02 : 0.008, noise * (her ? 4 : 2.5), usual * 1.25) ? voice + dt : Math.max(0, voice - dt);
        while (chunks.length * dt > 0.8) chunks.shift();
        if (voice < (her ? 0.3 : 0.12)) return;
        his = true; quiet = 0; loud = []; if (her) hush();
      }
      loud.push(level); if (loud.length > 4 / dt) loud.shift();       // a television further away must not keep his turn open
      const own = loud.length * dt > 0.4 ? 0.28 * [...loud].sort((a, b) => a - b)[loud.length * 0.9 | 0] : 0;
      if (level > Math.max(0.006, noise * 1.8, usual * 1.1, own)) { again += dt; if (again >= 0.1) quiet = 0; }      // a single knock does not count as him going on
      else { again = Math.max(0, again - dt); quiet += dt; }
      if (quiet < 0.75 && chunks.length * dt < 30) return;
      const turn = chunks; chunks = []; his = false; voice = 0;
      fetch("/api/hear", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav(turn, rate) }).catch(() => {});
    };
  }
  function wav(chunks, rate) {                             // 16 kHz, 16 bit
    const all = new Float32Array(chunks.length * 1024); chunks.forEach((c, n) => all.set(c, n * 1024));
    const step = rate / 16000, n = Math.floor(all.length / step), v = new DataView(new ArrayBuffer(44 + n * 2));
    const put = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    put(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); put(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step)); let s = 0;
      for (let q = a; q < b; q++) s += all[q];
      v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s / (b - a))) * 32767, true);
    }
    return v.buffer;
  }

  // ---- the camera: what she sees ----
  window.__cosmos_camera = true;
  const eye = document.createElement("canvas");
  const self = document.createElement("video");
  self.muted = true; self.playsInline = true; self.id = "cosmos-self-view"; self.setAttribute("aria-label", "Your camera");
  let sending = false, seeing = false;
  setInterval(async () => {
    const v = [...document.querySelectorAll("#root video")].find(x => x !== self && x.srcObject && x.srcObject.active && x.videoWidth);
    if (!v && !seeing) return;
    if (sending) return;
    sending = true;
    try {
      let body = { camera_active: false };
      if (v) {
        if (self.srcObject !== v.srcObject) { self.srcObject = v.srcObject; box.parentElement.appendChild(self); self.play().catch(() => {}); }
        eye.width = 512; eye.height = Math.round(512 * v.videoHeight / v.videoWidth);
        eye.getContext("2d").drawImage(v, 0, 0, eye.width, eye.height);
        body = { camera_active: true, frame: eye.toDataURL("image/jpeg", 0.7) };
      } else { self.srcObject = null; self.remove(); }
      seeing = !!v;
      await fetch("/api/camera_frame", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch { /* the server is restarting; the next frame will get through */ }
    sending = false;
  }, 1500);

  // The old 3D scene is completely covered by her room. Its drawing is switched off, so the computer's effort goes to her face.
  function restScene() {
    for (const c of document.querySelectorAll("#root canvas")) {
      if (c.closest("#cosmos-human-face")) continue;
      const g = c.getContext("webgl2") || c.getContext("webgl");
      if (g) for (const f of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "clear", "blitFramebuffer"]) if (g[f]) g[f] = () => {};
    }
  }
  setInterval(restScene, 3000);                    // the page may create its canvas again

  function frame(now) {
    requestAnimationFrame(frame);
    if (!box.isConnected) {
      const fig = document.querySelector('#root img[aria-hidden="true"]');
      if (!fig) return;
      fig.parentElement.appendChild(box);
      restScene();
    }
    if (!ready && !video) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const chat = document.getElementById("cosmos-side-chat"), r = chat && chat.getBoundingClientRect();
    const room = r && r.width && r.left > innerWidth * 0.4 ? r.left : innerWidth;
    mid = mid === null ? room / 2 : mid + (room / 2 - mid) * Math.min(1, dt * 4);
    const breath = calm.matches ? 0 : 0.003 * Math.sin(now / 1000 * 1.25);
    // on a phone held upright she sits above the chat, whether it is open or closed
    const floor = r && r.width && phone.matches && innerHeight > innerWidth ? r.top + 14 : innerHeight;
    ground = ground === null ? floor : ground + (floor - ground) * Math.min(1, dt * 7);
    const k = Math.min(ground * 0.97 / (CROP - 60), phone.matches ? Math.max(innerWidth / 470, ground * 0.6 / (CROP - 60)) : 9) * (1 + breath);
    cv.style.transform = `translate(${mid - 432 * k}px, ${ground - CROP * k}px) scale(${k * W / cv.width})`;
    if (!video) {
    const size = Math.round(Math.min(1.25, Math.max(0.7, k * Math.min(devicePixelRatio, 1.5))) * 8) / 8 * W;      // no more pixels than the screen shows
    if (cv.width !== size) { cv.width = size; cv.height = size * H / W; gl.viewport(0, 0, cv.width, cv.height); cv.style.transform = `translate(${mid - 432 * k}px, ${ground - CROP * k}px) scale(${k * W / cv.width})`; }
    }
    box.style.setProperty("--x", mid + "px");

    const T = now / 1000, st = window.__cosmos_face_state || "idle", live = calm.matches ? 0 : 1;
    const served = window.__cosmos_live && now - window.__cosmos_live_at < 2500;
    let said;
    if (served || !/^(talking|speaking)$/.test(st)) { demo = null; said = speech(now, served && window.__cosmos_live.speech, window.__cosmos_live_at); }
    else {
      if (!demo || now - demo.at > demo.len) {
        let t = 0.2;
        const words = DEMO.split(" ").map(w => {
          const d = 0.12 + w.length * 0.045, x = [t, d, w.replace(/[.,!?]/g, "")];
          t += d + (/[.!?]$/.test(w) ? 0.55 : /,$/.test(w) ? 0.25 : 0.04);
          return x;
        });
        demo = { at: now, len: t * 1000 + 600, speech: { id: now, pos: 0, text: DEMO, words } };
      }
      said = speech(now, demo.speech, demo.at);
    }

    const talking = !!said, listening = !talking && st === "listening", thinking = !talking && !listening && st === "talking";
    const pose = POSE[talking ? said.span.feel : listening ? "listen" : thinking ? "muse" : "calm"];
    const want = k => pose[k] || 0, beat = talking ? said.beat : 0;
    const go = (k, to, rate) => { s[k] += (to - s[k]) * (1 - Math.exp(-dt * rate)); };
    // a spring: starts gently, arrives with a trace of overshoot
    const move = (k, to, w, z = 0.72) => { const v = speed[k] = (speed[k] || 0) + ((to - s[k]) * w * w - 2 * z * w * (speed[k] || 0)) * dt; s[k] += v * dt; };
    const wander = (a, f) => Math.sin(T * f + a) + 0.6 * Math.sin(T * f * 1.73 + a * 2.1) + 0.35 * Math.sin(T * f * 3.1 + a * 0.7);

    // mouth: closes fast, opens a little slower; a breath parts the lips in longer pauses
    const m = talking ? said.shape : REST, breathIn = talking && said.gap > 0.22 && said.gap < 0.6 ? 2.5 : 0;
    go("jaw", m[0] + breathIn, 42); go("wide", m[1], 32); go("teeth", m[2], 25); go("press", m[3], 48);

    // feelings rise and fade, brows jump with emphasis, and nothing is ever perfectly still or symmetric
    const loud = Math.min(1, s.jaw / 12);
    move("smile", (st === "idle" && !talking ? 0 : want("smile")) + live * 0.5 * wander(1, 0.5), 7);
    move("inner", want("inner") + 1.8 * beat + live * 0.3 * wander(4, 0.6), 11); move("outer", want("outer") + 4 * beat + 0.8 * loud + live * 0.4 * wander(2, 0.47), 12);
    move("frown", want("frown") + (talking && said.no ? 2.5 : 0), 8); move("squint", want("squint") + 0.6 * beat, 8);
    move("side", want("side") + live * 0.07 * wander(3, 0.23), 6); move("brow", want("brow") + live * 0.1 * wander(5, 0.31), 7);

    // eyes: hold contact, with tiny jumps; glance away while thinking and sometimes between phrases
    if (now > look.until) {
      const away = thinking || (talking && said.span.feel === "think") ? 0.75 : talking ? 0.14 : 0.06;
      const from = look;
      look = Math.random() < away
        ? { x: (Math.random() < 0.5 ? -1 : 1) * (2.5 + 2 * Math.random()), y: -1.8 + 1.2 * Math.random(), until: now + 500 + 700 * Math.random() }
        : { x: 1.0 * (Math.random() - 0.5), y: 0.7 * (Math.random() - 0.5), until: now + 700 + 1500 * Math.random() };
      if (Math.abs(look.x - from.x) > 2 && Math.random() < 0.45) blink.at = Math.min(blink.at, now);      // people blink as their eyes move
    }
    go("gx", look.x + live * 0.12 * wander(6, 1.3), 45); go("gy", look.y, 45);

    // head: drifts, nods on stressed words, tilts with the feeling, gives small nods while listening
    const seen = now - mouse.at < 4000 ? 1 : 0, aim = talking ? said.span : { yaw: 0, pitch: 0, roll: 0 };
    const nod = listening ? 3.5 * Math.max(0, Math.sin(T * 5)) * (Math.sin(T * 0.8) > 0.82 ? 1 : 0) : 0;
    move("yaw", live * (6 * seen * mouse.x + 1.7 * wander(0, 0.41) + aim.yaw + 1.2 * look.x + (talking ? 5 * said.no : 0)), 5.5, 0.8);
    move("pitch", live * (3 * seen * mouse.y + 1.1 * wander(2, 0.53) + want("pitch") + aim.pitch + 6 * beat + (video ? 0 : nod)), 9, 0.75);
    move("roll", live * (0.005 * wander(5, 0.3) + want("roll") + aim.roll), 4.5, 0.8);

    if (video) {
      video.draw(now, dt, { talk: said ? talk : null, t: said ? (now - talk.t0) / 1000 : 0, feel: said && said.span.feel, hearing: served && !!(window.__cosmos_live.hearing || hisTurn),
        mid, ground, still: calm.matches, move: { yaw: s.yaw, pitch: s.pitch, roll: s.roll, breath } });
      return;
    }

    // blinks: lids drop fast and rise slowly, the eyes a few milliseconds apart; some are half blinks, some come in pairs
    const lidAt = x => { const c = (x - blink.at) / 75, o = (x - blink.at - 115) / blink.open;
      return c <= 0 || o >= 1 ? 0 : blink.depth * (c < 1 ? c * c * (3 - 2 * c) : o <= 0 ? 1 : (1 - o) ** 2 * (1 + 1.2 * o)); };
    if (now > blink.at + 125 + blink.open) {
      const pair = !blink.again && Math.random() < 0.14;
      blink = { at: now + (pair ? 70 : 900 + 4600 * Math.random() ** 1.4), open: 170 + 110 * Math.random(), depth: !pair && Math.random() < 0.15 ? 0.6 : 1, again: pair };
    }
    if (talking && said.gap > 0.1 && said.gap < 0.2 && blink.at - now > 500 && Math.random() < 0.1) blink.at = now;
    const lidL = lidAt(now), lidR = lidAt(now - 9);

    const rim = RIM[talking ? "talking" : listening ? "listening" : "idle"];
    for (let i = 0; i < 3; i++) s.rim[i] += (rim[i] - s.rim[i]) * Math.min(1, dt * 4);
    go("rimK", (talking ? 1.15 : listening ? 1.1 : 0.8) + 0.08 * Math.sin(T * 1.3), 4);

    gl.uniform4f(U.uHead, s.yaw, s.pitch, s.roll, 0);
    gl.uniform4f(U.uMouth, s.jaw, s.wide, s.teeth, s.press);
    gl.uniform4f(U.uExpr, s.smile, s.inner - 0.8 * lidL, s.outer - 0.8 * lidL, s.frown);
    gl.uniform4f(U.uEyes, lidL, s.gx, s.gy + 1.6 * lidL, s.squint + 1.8 * lidL);
    gl.uniform4f(U.uSide, s.side, s.brow, lidR, 0);
    gl.uniform3f(U.uRim, ...s.rim);
    gl.uniform1f(U.uRimK, s.rimK);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  requestAnimationFrame(frame);
})();
