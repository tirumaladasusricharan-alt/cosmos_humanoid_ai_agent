/* COSMOS on video: real frames of her, bent by a mesh of tracked points. For every sound she says, lips, cheeks and jaw
   glide together the way they do in her own film, and the lips and teeth come from the filmed mouths nearest to that shape,
   each bent to fit it exactly, so nothing is ever swapped. Her head is lined up in every frame: it rests while nobody
   speaks, and shifts now and then while she talks. Blinks are only her eyelids, laid over whatever she is doing. The data comes from build_video_face.py.
   Until it has loaded, or if it cannot, the animated portrait in human-face.js is shown. */
window.__cosmos_video = async box => {
  const res = await fetch("humanoid/video-face.bin");
  if (!res.ok) throw new Error("no video face");
  const buf = await res.arrayBuffer(), size = new DataView(buf).getUint32(0, true);
  const D = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)));
  const at = []; D.lens.reduce((a, l, i) => (at[i] = a, a + l), 4 + size);
  const open = i => createImageBitmap(new Blob([new Uint8Array(buf, at[i], D.lens[i])], { type: "image/webp" }));
  const [W, H] = D.size, [X0, X1] = D.x, N = D.face.length, [TW, TH] = D.tile, AW = TW * D.cols, AH = TH * Math.ceil(D.mouths.length / D.cols);
  const [still, atlas, lids, firstFrame] = await Promise.all([open(0), open(1), open(3), open(4 + D.idle - D.first)]);

  // the mesh
  const V = D.points, net = buf.slice(at[2], at[2] + D.lens[2]);
  const TRI = new Uint16Array(net, 0, D.triangles * 3), FILM = new Int16Array(net, TRI.byteLength, N * V * 2);
  const MOUTH = new Int16Array(net, TRI.byteLength + FILM.byteLength, D.mouths.length * V * 2);
  const MOVE = new Float32Array(net, Math.ceil((TRI.byteLength + FILM.byteLength + MOUTH.byteLength) / 4) * 4, 6 * V * 2);

  const cv = document.createElement("canvas");
  const gl = cv.getContext("webgl", { alpha: false, antialias: false });
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < Math.max(AW, AH)) throw new Error("no graphics for the video face");
  const FRAG = `precision highp float;
  uniform sampler2D uA, uB, uStill, uMouths, uLids;
  uniform vec4 uEyes; uniform vec3 uLid, uLidLight;      // where her eyes are; lid step, blend to the next, strength
  uniform vec4 uView;          // canvas height, pixels per picture pixel, left, bottom
  uniform float uMix, uTalk, uTall;
  uniform vec3 uFaceX, uFaceY; // picture -> face space, where her head is shown
  uniform vec3 uAX, uAY, uBX, uBY;   // face space -> picture, where her head is in frame A and frame B
  uniform vec2 uTile[4]; uniform vec3 uLight[4]; uniform vec4 uPart;
  varying vec4 vFilm, vM01, vM23;   // how far each point was moved from its place in the film; its place in each filmed mouth
  const vec2 SIZE = vec2(${W}.0, ${H}.0);
  vec3 mouth(vec2 f, vec2 tile, vec3 light) {
    vec2 q = clamp(f - vec2(${D.origin.map(v => v.toFixed(2))}), vec2(1.0), vec2(${TW - 1}.0, ${TH - 1}.0));
    return texture2D(uMouths, (tile + q) / vec2(${AW}.0, ${AH}.0)).rgb * light;
  }
  vec3 eyelid(vec3 her, vec2 d, float side) {
    float m = uLid.z * (1.0 - smoothstep(0.62, 1.0, length((d + vec2(0.0, 4.0)) / vec2(54.0, 32.0))));
    if (m <= 0.0) return her;
    vec2 z = vec2(${2 * D.eye[0]}.0, ${D.eye[1] * D.lids}.0), q = d + vec2(${D.eye[0] / 2}.0 + side * ${D.eye[0]}.0, ${D.eye[1] / 2}.0);
    vec3 lid = mix(texture2D(uLids, (q + vec2(0.0, uLid.x * ${D.eye[1]}.0)) / z).rgb, texture2D(uLids, (q + vec2(0.0, (uLid.x + 1.0) * ${D.eye[1]}.0)) / z).rgb, uLid.y);
    return mix(her, lid * uLidLight, m);
  }
  void main() {
    vec2 p = vec2(gl_FragCoord.x - uView.z, uView.x - gl_FragCoord.y - uView.w) / uView.y; p.y += SIZE.y;
    float under = smoothstep(0.0, 160.0, p.y - SIZE.y); p.y = min(p.y, SIZE.y - 1.0);
    float x = p.x;                                                // the blurred room goes on to both sides, without meeting her again
    if (x > SIZE.x) x = SIZE.x - 80.0 * (1.0 - exp((SIZE.x - x) / 160.0)); else if (x < 0.0) x = 140.0 * (1.0 - exp(x / 200.0));
    vec3 c = texture2D(uStill, vec2(x, p.y) / SIZE).rgb;
    float live = smoothstep(${X0}.0, ${X0 + 30}.0, p.x) * smoothstep(${X1}.0, ${X1 - 30}.0, p.x);
    if (live > 0.0) {
      vec2 f = vec2(dot(uFaceX, vec3(p, 1.0)), dot(uFaceY, vec3(p, 1.0)));
      float head = 1.0 - smoothstep(1.0, 2.0, length((f - vec2(0.0, -70.0)) / vec2(185.0, 215.0)));      // the room and the shoulders stay
      vec3 fa = vec3(f + vFilm.xy, 1.0), fb = vec3(f + vFilm.zw, 1.0);
      vec2 a = mix(p, vec2(dot(uAX, fa), dot(uAY, fa)), head), b = mix(p, vec2(dot(uBX, fb), dot(uBY, fb)), head);
      vec2 o = vec2(${X0}.0, 0.0), z = vec2(${X1 - X0}.0, SIZE.y);
      vec3 her = mix(texture2D(uA, (a - o) / z).rgb, texture2D(uB, (b - o) / z).rgb, uMix);
      float k = uTalk * smoothstep(-74.0, -34.0, f.y) * (1.0 - smoothstep(88.0, 128.0, f.y)) * (1.0 - smoothstep(84.0, 128.0, abs(f.x)));
      if (k > 0.0) her = mix(her, mouth(vM01.xy, uTile[0], uLight[0]) * uPart.x + mouth(vM01.zw, uTile[1], uLight[1]) * uPart.y
        + mouth(vM23.xy, uTile[2], uLight[2]) * uPart.z + mouth(vM23.zw, uTile[3], uLight[3]) * uPart.w, k);
      if (uLid.z > 0.0) her = eyelid(eyelid(her, f - uEyes.xy, 0.0), f - uEyes.zw, 1.0);
      c = mix(c, her, live);
    }
    c = mix(vec3(0.085, 0.060, 0.048), c, mix(1.0, smoothstep(0.0, 130.0, p.y), uTall));
    gl_FragColor = vec4(c * (1.0 - 0.6 * under), 1.0);
  }`;
  let U, pool, stillTex, atlasTex, lidTex, quad, mesh, index, slot;
  const VERT = "attribute vec2 a; attribute vec4 film, m01, m23; varying vec4 vFilm, vM01, vM23; void main(){ vFilm = film; vM01 = m01; vM23 = m23; gl_Position = vec4(a, 0.0, 1.0); }";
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
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    quad = gl.createBuffer(); mesh = gl.createBuffer(); index = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, TRI, gl.STATIC_DRAW);
    slot = ["a", "film", "m01", "m23"].map(n => gl.getAttribLocation(prog, n));
    gl.enableVertexAttribArray(slot[0]);
    U = n => U[n] || (U[n] = gl.getUniformLocation(prog, n));
    ["uA", "uB", "uStill", "uMouths", "uLids"].forEach((n, i) => gl.uniform1i(U(n), i));
    stillTex = texture(still); atlasTex = texture(atlas); lidTex = texture(lids);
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
    open(4 + i).then(b => bitmaps.set(i, b), () => bitmaps.delete(i));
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

  // ---- which moment of the film ----
  // Talking, she wanders inside the range that suits her mood. Otherwise she rests on one frame.
  const REST = D.idle - D.first;
  let pos = REST, speed = 0, way = 1, turnAt = 0;
  function walk(mood, dt, now) {
    let go;
    if (mood) {
      const [a, b] = D.moods[mood].map(f => f - D.first);
      if (pos < a) way = 1; else if (pos > b) way = -1;
      else if (pos > b - 2) way = -1; else if (pos < a + 5) way = 1;
      else if (now > turnAt) { turnAt = now + 1500 + 3500 * Math.random(); if (Math.random() < 0.35) way = -way; }
      go = way * D.fps * (pos < a - 1 || pos > b + 1 ? 1.2 : 0.6);       // quicker on the way over from another mood
    } else {
      const left = REST - pos;
      go = Math.abs(left) < 0.02 ? 0 : Math.sign(left) * Math.min(D.fps * 1.5, 2 + Math.abs(left) * 14);
    }
    speed += (go - speed) * Math.min(1, dt * (mood ? 7 : 22));            // slows down and turns, never jumps
    let to = Math.max(0, Math.min(N - 1.001, pos + speed * dt));
    if (!mood && Math.abs(to - REST) < 0.15) { to = REST; speed = 0; }
    const i = Math.floor(to), dir = speed < 0 ? -1 : 1;
    for (let k = -1; k <= 7; k++) want(i + (dir < 0 ? 1 : 0) + k * dir);
    for (const [f, bmp] of bitmaps) if (bmp && Math.abs(f - i) > 12) { bmp.close(); bitmaps.delete(f); }
    if ((bitmaps.get(i) || pool.some(t => t.frame === i)) && (bitmaps.get(i + 1) || pool.some(t => t.frame === i + 1))) pos = to;
  }

  // ---- the shape of her mouth at any moment of the speech: [opening, width], always gliding ----
  function aim(track, t) {
    let wj = 0.02, wl = 0.02, jaw = 0, wide = 0, shut = 0;
    for (const e of track) {
      const x = e.t - t; if (x < -0.25) continue; if (x > 0.25) break;
      const a = e.l * Math.exp(-((x / 0.06) ** 2)), b = e.l * Math.exp(-((x / 0.075) ** 2));
      wj += a; jaw += a * e.jaw; wl += b; wide += b * e.wide;
      if (e.press) shut = Math.max(shut, Math.exp(-((x / Math.max(0.04, e.l * 0.6)) ** 2)));
    }
    return [Math.max(0, jaw / wj * (1 - shut)), 60 + 9 * wide / wl];
  }
  const near = D.mouths.map(m => [3.2 * Math.sqrt(m[0]), 0.4 * m[1]]);
  function parts(o, w) {                      // the filmed mouths nearest to this shape, and how much of each
    const x = 3.2 * Math.sqrt(o), y = 0.4 * w;
    const d = near.map((m, k) => [(m[0] - x) ** 2 + (m[1] - y) ** 2, k]).sort((a, b) => a[0] - b[0]).slice(0, 5);
    const g = d.map(([q]) => Math.exp((d[0][0] - q) / 1.6)), s = g.slice(0, 4).reduce((a, v) => a + v - g[4], 0) || 1;
    return d.slice(0, 4).map(([, k], n) => [k, s === 1 && g[0] === g[4] ? 0.25 : (g[n] - g[4]) / s]);
  }
  // ---- blinks: shut quickly, open more slowly, at uneven times, now and then twice ----
  let blinkFrom = 0, nextBlink = performance.now() + 1500, depth = 1;
  function lid(now, talking) {                // 0 open, 1 shut
    if (now > nextBlink) {
      blinkFrom = now; depth = 0.88 + 0.12 * Math.random();
      nextBlink = now + (Math.random() < 0.13 ? 330 : talking ? 1900 + 3000 * Math.random() : 2600 + 3800 * Math.random());
    }
    const t = now - blinkFrom, soft = x => x * x * (3 - 2 * x);
    return depth * (t < 85 ? soft(t / 85) : t < 125 ? 1 : t < 300 ? 1 - soft((t - 125) / 175) : 0);
  }

  // ---- her head while she talks: it settles into a new position, stays there a moment, and shifts again ----
  const head = { x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0, to: [0, 0, 0], at: 0 };
  function pose(now, dt, talking) {
    if (!talking) { head.to = [0, 0, 0]; head.at = 0; }
    else if (now > head.at) {
      head.at = now + 3200 + 3500 * Math.random();
      const side = (Math.random() * 2 - 1) * 4;
      head.to = [side, (Math.random() * 2 - 1) * 1.8, side * 0.0022 + (Math.random() * 2 - 1) * 0.008];
    }
    ["x", "y", "r"].forEach((k, n) => {
      const v = "v" + k, q = 3;
      head[v] += ((head.to[n] - head[k]) * q * q - 2 * q * head[v]) * dt; head[k] += head[v] * dt;
      if (!talking && Math.abs(head[k]) < (n < 2 ? 0.03 : 0.0001) && Math.abs(head[v]) < (n < 2 ? 0.1 : 0.0004)) head[k] = head[v] = 0;
    });
  }
  const corners = new Float32Array(V * 14);

  const invert = ([a, b, c, d, e, f]) => { const q = a * e - b * d; return [e / q, -b / q, (b * f - c * e) / q, -d / q, a / q, (c * d - a * f) / q]; };
  // where her head is shown: its average place in the film
  const usual = D.face.slice(D.moods.talk[0] - D.first, REST).map(invert), home = usual[0].map((_, n) => usual.reduce((s, m) => s + m[n], 0) / usual.length);
  const LOW = { sorry: 1, worry: 1, think: 1, earnest: 1 };
  let shown = 0, o = 0, w = 60;
  box.prepend(cv);
  Object.assign(cv.style, { left: 0, top: 0, width: "100%", height: "100%" });
  const tile = k => [k % D.cols * TW, Math.floor(k / D.cols) * TH];

  return {
    mouth: () => [o, w, shown, pos + D.first, head.x, head.y, head.r],      // for testing
    /** talk: the line being said ({track}) or null; t: seconds into it; mid, ground: where she sits in the window */
    draw(now, dt, { talk, t, feel, mid, ground, still: frozen }) {
      if (lost) return;
      walk(talk ? (LOW[feel] ? "low" : "talk") : null, frozen ? 0 : dt, now);
      const ease = (v, to, rate) => v + (to - v) * (1 - Math.exp(-dt * rate));
      if (talk) {
        const [o1, w1] = aim(talk.track, t + 0.035);
        if (!shown) { o = 0; w = 62; }
        o = ease(o, o1, 38); w = ease(w, w1, 26);
      } else o = ease(o, 0, 12);
      shown = talk ? Math.min(1, shown + dt * 5) : Math.max(0, shown - dt * 3);
      pose(now, dt, !!talk && !frozen);

      // on an upright phone she sits further back, and the picture fades out above her
      const tall = ground / H > innerWidth / 470, k = tall ? innerWidth / 470 : Math.max(ground / H, innerWidth / 1900), px = Math.min(devicePixelRatio || 1, 1.35 / k);
      const cw = Math.round(innerWidth * px), h = Math.round(innerHeight * px);
      if (cv.width !== cw || cv.height !== h) { cv.width = cw; cv.height = h; gl.viewport(0, 0, cw, h); }
      const i = Math.floor(pos), x = pos - i, A = frameTexture(i), B = frameTexture(i + 1);
      if (!A || !B) return;
      [A, B, stillTex, atlasTex, lidTex].forEach((tex, n) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, tex); });
      const a = D.face[i], b = D.face[i + 1], F = a.map((v, n) => v + (b[n] - v) * x);
      const light = m => D.mouths[m].slice(2, 5).map((v, n) => Math.max(0.8, Math.min(1.25, F[6 + n] / v)));
      gl.uniform4f(U("uView"), h, k * px, (mid - D.centre[0] * k) * px, ground * px);
      gl.uniform1f(U("uMix"), x); gl.uniform1f(U("uTall"), tall ? 1 : 0); gl.uniform1f(U("uTalk"), 0);
      // while she talks her head lives with her voice; while she waits it rests
      const P = [...home], r = head.r, cx = home[2], cy = home[5];
      P[0] = home[0] - r * home[3]; P[1] = home[1] - r * home[4]; P[3] = home[3] + r * home[0]; P[4] = home[4] + r * home[1];
      P[2] = cx + head.x; P[5] = cy + head.y;
      const show = invert(P), inA = invert(a), inB = invert(b);
      gl.uniform3f(U("uFaceX"), ...show.slice(0, 3)); gl.uniform3f(U("uFaceY"), ...show.slice(3));
      gl.uniform3f(U("uAX"), ...inA.slice(0, 3)); gl.uniform3f(U("uAY"), ...inA.slice(3)); gl.uniform3f(U("uBX"), ...inB.slice(0, 3)); gl.uniform3f(U("uBY"), ...inB.slice(3));
      const shut = lid(now, !!talk) * (D.lids - 1), at0 = Math.min(D.lids - 2, Math.floor(shut));
      gl.uniform3f(U("uLid"), at0, shut - at0, Math.min(1, shut * 2.5));
      gl.uniform4f(U("uEyes"), ...D.eyes[i].map((v, n) => v + (D.eyes[i + 1][n] - v) * x));
      gl.uniform3f(U("uLidLight"), ...D.face[D.open].slice(6).map((v, n) => Math.max(0.85, Math.min(1.18, F[6 + n] / v))));
      gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.vertexAttribPointer(slot[0], 2, gl.FLOAT, false, 0, 0);
      for (const n of [1, 2, 3]) { gl.disableVertexAttribArray(slot[n]); gl.vertexAttrib4f(slot[n], 0, 0, 0, 0); }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!shown) return;

      // her lower face, bent to the sound she is making
      const amount = shown * shown * (3 - 2 * shown), use = parts(o, w), kp = k * px, left = (mid - D.centre[0] * k) * px, low = ground * px;
      const turn = [0, 1].map(n => D.turn[i][n] + (D.turn[i + 1][n] - D.turn[i][n]) * x), by = [1, o, w - 60, o * o / 10, turn[0], turn[1]], S = V * 2;
      for (let v = 0; v < V; v++) {
        const at = [0, 0], n = v * 14;
        for (const c of [0, 1]) {
          const e = v * 2 + c, fa = FILM[i * S + e] / 64, fb = FILM[(i + 1) * S + e] / 64, film = fa + (fb - fa) * x;
          let m = 0; for (let q = 0; q < 6; q++) m += by[q] * MOVE[q * S + e];
          if (c === 0) at[2] = FILM[i * S + e + 1] / 64;
          const y = Math.max(0, Math.min(1, (at[2] + 112) / 50)), l = film + (m - film) * amount * y * y * (3 - 2 * y);
          at[c] = l; corners[n + 2 + c] = fa - l; corners[n + 4 + c] = fb - l;
          use.forEach(([j], q) => { corners[n + 6 + q * 2 + c] = MOUTH[j * S + e] / 64; });
        }
        const X = (P[0] * at[0] + P[1] * at[1] + P[2]) * kp + left, Y = (P[3] * at[0] + P[4] * at[1] + P[5] - H) * kp + low;
        corners[n] = X / cw * 2 - 1; corners[n + 1] = 1 - Y / h * 2;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh); gl.bufferData(gl.ARRAY_BUFFER, corners, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(slot[0], 2, gl.FLOAT, false, 56, 0);
      [1, 2, 3].forEach(n => { gl.enableVertexAttribArray(slot[n]); gl.vertexAttribPointer(slot[n], 4, gl.FLOAT, false, 56, 16 * n - 8); });
      gl.uniform1f(U("uTalk"), amount); gl.uniform4f(U("uPart"), ...use.map(u => u[1]));
      gl.uniform2fv(U("uTile[0]"), use.flatMap(u => tile(u[0]))); gl.uniform3fv(U("uLight[0]"), use.flatMap(u => light(u[0])));
      gl.drawElements(gl.TRIANGLES, TRI.length, gl.UNSIGNED_SHORT, 0);
    },
  };
};
