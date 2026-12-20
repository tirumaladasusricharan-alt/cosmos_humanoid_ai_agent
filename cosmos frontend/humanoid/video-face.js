/* COSMOS on video: real frames of her, walked back and forth so that they never jump, and for every sound she says
   the filmed mouth that fits it best, set into the moving face. The data comes from build_video_face.py.
   Until it has loaded, or if it cannot, the animated portrait in human-face.js is shown. */
window.__cosmos_video = async box => {
  const res = await fetch("humanoid/video-face.bin");
  if (!res.ok) throw new Error("no video face");
  const buf = await res.arrayBuffer(), size = new DataView(buf).getUint32(0, true);
  const D = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)));
  const at = []; D.lens.reduce((a, l, i) => (at[i] = a, a + l), 4 + size);
  const open = i => createImageBitmap(new Blob([new Uint8Array(buf, at[i], D.lens[i])], { type: "image/webp" }));
  const [W, H] = D.size, [X0, X1] = D.x, N = D.face.length, [TW, TH] = D.tile, AW = TW * D.cols, AH = TH * Math.ceil(D.mouths.length / D.cols);
  const [still, atlas, firstFrame] = await Promise.all([open(0), open(1), open(2 + D.moods.idle[0] - D.first)]);

  const cv = document.createElement("canvas");
  const gl = cv.getContext("webgl", { alpha: false, antialias: false });
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < Math.max(AW, AH)) throw new Error("no graphics for the video face");
  const FRAG = `precision highp float;
  uniform sampler2D uA, uB, uStill, uMouths;
  uniform vec4 uView;          // canvas height, pixels per picture pixel, left, bottom
  uniform float uMix, uTalk, uBlend, uTall;
  uniform vec3 uFaceX, uFaceY; // picture -> face space
  uniform vec2 uTileA, uTileB; uniform vec3 uLightA, uLightB;
  const vec2 SIZE = vec2(${W}.0, ${H}.0);
  vec3 mouth(vec2 f, vec2 tile, vec3 light) {
    vec2 q = clamp(f - vec2(${D.origin.map(v => v.toFixed(2))}), vec2(1.0), vec2(${TW - 1}.0, ${TH - 1}.0));
    return texture2D(uMouths, (tile + q) / vec2(${AW}.0, ${AH}.0)).rgb * light;
  }
  void main() {
    vec2 p = vec2(gl_FragCoord.x - uView.z, uView.x - gl_FragCoord.y - uView.w) / uView.y; p.y += SIZE.y;
    float under = smoothstep(0.0, 160.0, p.y - SIZE.y); p.y = min(p.y, SIZE.y - 1.0);
    float x = p.x;                                                // the blurred room goes on to both sides, without meeting her again
    if (x > SIZE.x) x = SIZE.x - 80.0 * (1.0 - exp((SIZE.x - x) / 160.0)); else if (x < 0.0) x = 140.0 * (1.0 - exp(x / 200.0));
    vec3 c = texture2D(uStill, vec2(x, p.y) / SIZE).rgb;
    float live = smoothstep(${X0}.0, ${X0 + 30}.0, p.x) * smoothstep(${X1}.0, ${X1 - 30}.0, p.x);
    if (live > 0.0) {
      vec2 uv = vec2((p.x - ${X0}.0) / ${X1 - X0}.0, p.y / SIZE.y);
      vec3 her = mix(texture2D(uA, uv).rgb, texture2D(uB, uv).rgb, uMix);
      vec2 f = vec2(dot(uFaceX, vec3(p, 1.0)), dot(uFaceY, vec3(p, 1.0)));
      vec2 e = (f - vec2(0.0, 22.0)) / vec2(mix(117.0, 80.0, smoothstep(2.0, 52.0, f.y)), f.y < 22.0 ? 62.0 : ${(D.chin + 2).toFixed(1)});
      float k = uTalk * (1.0 - smoothstep(0.76, 1.0, length(e)));
      if (k > 0.0) her = mix(her, mix(mouth(f, uTileA, uLightA), mouth(f, uTileB, uLightB), uBlend), k);
      c = mix(c, her, live);
    }
    c = mix(vec3(0.085, 0.060, 0.048), c, mix(1.0, smoothstep(0.0, 130.0, p.y), uTall));
    gl_FragColor = vec4(c * (1.0 - 0.6 * under), 1.0);
  }`;
  let U, pool, stillTex, atlasTex;
  function texture(img) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    return t;
  }
  function setup() {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, "a"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    U = n => U[n] || (U[n] = gl.getUniformLocation(prog, n));
    ["uA", "uB", "uStill", "uMouths"].forEach((n, i) => gl.uniform1i(U(n), i));
    stillTex = texture(still); atlasTex = texture(atlas);
    pool = [0, 1, 2, 3].map(() => ({ tex: texture(firstFrame), frame: -1, used: 0 }));
  }
  setup();
  let lost = false;
  cv.addEventListener("webglcontextlost", e => { e.preventDefault(); lost = true; });
  cv.addEventListener("webglcontextrestored", () => { setup(); lost = false; });

  // ---- her frames: opened shortly before they are needed ----
  const bitmaps = new Map();       // frame -> picture, or null while it is being opened
  function want(i) {
    if (i < 0 || i >= N || bitmaps.has(i)) return;
    bitmaps.set(i, null);
    open(2 + i).then(b => bitmaps.set(i, b), () => bitmaps.delete(i));
  }
  let tick = 0;
  function frameTexture(i) {
    let t = pool.find(t => t.frame === i);
    if (!t) {
      const b = bitmaps.get(i); if (!b) return null;
      t = pool.reduce((a, b) => a.used < b.used ? a : b);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, b);
      t.frame = i;
    }
    t.used = ++tick;
    return t.tex;
  }

  // ---- which moment of the film: she wanders inside the range that suits her mood, and walks over to another one ----
  const range = m => D.moods[m].map(f => f - D.first);
  let pos = range("idle")[0] + 2, speed = 0, way = 1, turnAt = 0;
  function walk(mood, dt, now) {
    const [a, b] = range(mood), rate = mood === "idle" ? 0.62 : 0.95;
    if (pos < a) way = 1; else if (pos > b) way = -1;
    else if (pos > b - 5) way = -1; else if (pos < a + 5) way = 1;
    else if (now > turnAt) { turnAt = now + 1500 + 3500 * Math.random(); if (Math.random() < 0.35) way = -way; }
    const outside = pos < a - 1 || pos > b + 1;
    speed += (way * D.fps * rate * (outside ? 1.6 : 1) - speed) * Math.min(1, dt * 5);      // slows down and turns, never jumps
    const to = Math.max(0, Math.min(N - 1.001, pos + speed * dt));
    const i = Math.floor(to), dir = speed < 0 ? -1 : 1;
    for (let k = -1; k <= 7; k++) want(i + (dir < 0 ? 1 : 0) + k * dir);
    for (const [f, bmp] of bitmaps) if (bmp && Math.abs(f - i) > 12) { bmp.close(); bitmaps.delete(f); }
    if ((bitmaps.get(i) || pool.some(t => t.frame === i)) && (bitmaps.get(i + 1) || pool.some(t => t.frame === i + 1))) pos = to;
  }

  // ---- which mouth for each 24th of a second of speech ----
  // a small opening matters more than the same difference in a wide one
  const shape = D.mouths.map(m => [3.2 * Math.sqrt(m[0]), m[1] * 0.4]);
  const REST = D.mouths.length - 2, M = shape.length;
  function wanted(track, t) {
    let wj = 0.02, wl = 0.02, jaw = 0, wide = 0, shut = 0;
    for (const e of track) {
      const x = e.t - t; if (x < -0.25) continue; if (x > 0.25) break;
      const a = e.l * Math.exp(-((x / 0.06) ** 2)), b = e.l * Math.exp(-((x / 0.05) ** 2));
      wj += a; jaw += a * e.jaw; wl += b; wide += b * e.wide;
      if (e.press) shut = Math.max(shut, Math.exp(-((x / Math.max(0.035, e.l * 0.55)) ** 2)));
    }
    return [3.2 * Math.sqrt(Math.max(0, jaw / wj * 1.05 * (1 - shut))), (60 + 11 * wide / wl) * 0.4, 1 + 2 * shut];
  }
  const step = shape.map((a, i) => shape.map((b, j) => (i === j ? 0.5 : Math.abs(i - j) === 1 ? 0 : 1 + 0.45 * (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])))));
  function plan(track, smiling) {           // the smoothest row of filmed mouths that says it all
    const n = Math.ceil(((track.length ? track[track.length - 1].t : 0) + 0.4) * D.fps), from = [];
    let cost = shape.map((_, i) => step[REST][i]);
    for (let f = 0; f < n; f++) {
      const [o, w0, sure] = wanted(track, f / D.fps), w = w0 + (smiling ? 4 * Math.max(0, 1 - f / 30) : 0), next = new Float32Array(M), prev = new Uint8Array(M);
      for (let j = 0; j < M; j++) {
        let best = 1e9, arg = 0;
        for (let i = 0; i < M; i++) { const c = cost[i] + step[i][j]; if (c < best) { best = c; arg = i; } }
        next[j] = best + sure * Math.abs(shape[j][0] - o) + 0.6 * Math.abs(shape[j][1] - w); prev[j] = arg;
      }
      cost = next; from.push(prev);
    }
    const row = new Array(n); let j = cost.indexOf(Math.min(...cost));
    for (let f = n - 1; f >= 0; f--) { row[f] = j; j = from[f][j]; }
    return row;
  }

  const LOW = { sorry: 1, worry: 1, think: 1, earnest: 1 };
  let row = null, rowOf = null, shown = 0, mouthA = REST, mouthB = REST, blend = 0;
  box.prepend(cv);
  Object.assign(cv.style, { left: 0, top: 0, width: "100%", height: "100%" });
  const tile = k => [k % D.cols * TW, Math.floor(k / D.cols) * TH];

  return {
    mouth: () => [mouthA, mouthB, blend, pos + D.first, shown],      // for testing
    /** talk: the line being said ({track}) or null; t: seconds into it; mid, ground: where she sits in the window */
    draw(now, dt, { talk, t, feel, mid, ground, still: frozen }) {
      if (lost) return;
      if (talk && rowOf !== talk) { rowOf = talk; row = plan(talk.track, pos > range("idle")[0] - 4); }
      walk(talk ? (LOW[feel] ? "low" : "talk") : "idle", frozen ? 0 : dt, now);
      if (talk) {
        const f = Math.max(0, (t + 0.03) * D.fps), i = Math.min(row.length - 1, Math.floor(f)), x = f - Math.floor(f);
        mouthA = row[i]; mouthB = row[Math.min(row.length - 1, i + 1)]; blend = x * x * (3 - 2 * x);
      } else if (rowOf) {          // after the last word her lips close over a moment
        if (mouthB !== REST) { mouthA = blend > 0.5 ? mouthB : mouthA; mouthB = REST; blend = 0; }
        blend = Math.min(1, blend + dt * 7);
      }
      // the film's own mouth comes back only where it is not talking
      const own = !talk && pos >= range("idle")[0];
      shown = own ? Math.max(0, shown - dt * 4) : Math.min(1, shown + dt * 14);
      if (own && !shown) rowOf = null;

      // on an upright phone she sits further back, and the picture fades out above her
      const tall = ground / H > innerWidth / 470, k = tall ? innerWidth / 470 : Math.max(ground / H, innerWidth / 1900), px = Math.min(devicePixelRatio || 1, 1.35 / k);
      const w = Math.round(innerWidth * px), h = Math.round(innerHeight * px);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
      const i = Math.floor(pos), x = pos - i, A = frameTexture(i), B = frameTexture(i + 1);
      if (!A || !B) return;
      [A, B, stillTex, atlasTex].forEach((tex, n) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, tex); });
      const a = D.face[i], b = D.face[i + 1], F = a.map((v, n) => v + (b[n] - v) * x);
      const light = m => D.mouths[m].slice(3).map((v, n) => Math.max(0.8, Math.min(1.25, F[6 + n] / v)));
      gl.uniform4f(U("uView"), h, k * px, (mid - D.centre[0] * k) * px, ground * px);
      gl.uniform1f(U("uMix"), x); gl.uniform1f(U("uTall"), tall ? 1 : 0); gl.uniform1f(U("uTalk"), shown); gl.uniform1f(U("uBlend"), blend);
      gl.uniform3f(U("uFaceX"), ...F.slice(0, 3)); gl.uniform3f(U("uFaceY"), ...F.slice(3, 6));
      gl.uniform2f(U("uTileA"), ...tile(mouthA)); gl.uniform2f(U("uTileB"), ...tile(mouthB));
      gl.uniform3f(U("uLightA"), ...light(mouthA)); gl.uniform3f(U("uLightB"), ...light(mouthB));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
};
