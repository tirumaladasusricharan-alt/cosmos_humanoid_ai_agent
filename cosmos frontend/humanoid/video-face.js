/* COSMOS on video: one real picture of her, bent by a mesh of tracked points that learned from her own film how lips, cheeks
   and jaw move together. Nothing is ever faded over anything else: her lips are always her own resting lips, bent open. Behind
   them is one set of teeth, the upper row fixed to her skull and the lower row riding on the jaw. Her irises move inside the
   open eyes, each eyebrow lifts by itself, and blinks are only her eyelids. The data comes from build_video_face.py.
   Until it has loaded, or if it cannot, the animated portrait in human-face.js is shown. */
window.__cosmos_video = async box => {
  const res = await fetch("humanoid/video-face.bin");
  if (!res.ok) throw new Error("no video face");
  const buf = await res.arrayBuffer(), size = new DataView(buf).getUint32(0, true);
  const D = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)));
  const at = []; D.lens.reduce((a, l, i) => (at[i] = a, a + l), 4 + size);
  const open = i => createImageBitmap(new Blob([new Uint8Array(buf, at[i], D.lens[i])], { type: "image/webp" }));
  const [W, H] = D.size, [X0, X1] = D.x, N = D.face.length, [TW, TH] = D.teeth;
  const REST = D.idle - D.first;
  const [still, teeth, lids, openEyes, her] = await Promise.all([open(0), open(1), open(3), open(4), open(5 + REST)]);

  // the mesh
  const V = D.points, net = buf.slice(at[2], at[2] + D.lens[2]);
  const TRI = new Uint16Array(net, 0, D.triangles * 3), FILM = new Int16Array(net, TRI.byteLength, N * V * 2);
  const MOVE = new Float32Array(net, Math.ceil((TRI.byteLength + FILM.byteLength) / 4) * 4, 6 * V * 2);

  const cv = document.createElement("canvas");
  const gl = cv.getContext("webgl", { alpha: false, antialias: false });
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < W) throw new Error("no graphics for the video face");
  const FRAG = `precision highp float;
  uniform sampler2D uHer, uStill, uTeeth, uLids, uOpen;
  uniform vec4 uEyes; uniform vec3 uLid, uLidLight;      // where her eyes are; lid step, blend to the next, strength
  uniform vec4 uView;          // canvas height, pixels per picture pixel, left, bottom
  uniform float uTall, uJaw;   // uJaw: how far the lower teeth are above their place in the picture of them
  uniform vec3 uFaceX, uFaceY; // picture -> face space, where her head is shown
  uniform vec3 uAX, uAY;       // face space -> picture, where her head is in the film
  uniform vec2 uUp[11], uDown[11]; uniform vec3 uLamp; uniform float uTalk;    // the inner edges of her lips
  uniform vec3 uBrow; uniform vec2 uGaze, uTurn;                  // left brow, right brow, both inner ends; where she looks
  varying vec2 vFilm;          // how far each point was moved from its place in the film
  const vec2 SIZE = vec2(${W}.0, ${H}.0);
  vec3 row(vec2 f, float n) { vec2 q = clamp(f, vec2(1.0), vec2(${TW - 1}.0, ${TH - 1}.0)); return texture2D(uTeeth, vec2(q.x + n * ${TW}.0, q.y) / vec2(${TW * 3}.0, ${TH}.0)).rgb; }
  vec3 mouth(vec3 her, vec2 f) {                             // what is seen between her lips
    if (f.x <= uUp[0].x || f.x >= uUp[10].x) return her;
    float up = 0.0, down = 0.0;
    for (int i = 0; i < 10; i++) {
      if (f.x >= uUp[i].x && f.x < uUp[i + 1].x) up = mix(uUp[i].y, uUp[i + 1].y, (f.x - uUp[i].x) / (uUp[i + 1].x - uUp[i].x));
      if (f.x >= uDown[i].x && f.x < uDown[i + 1].x) down = mix(uDown[i].y, uDown[i + 1].y, (f.x - uDown[i].x) / (uDown[i + 1].x - uDown[i].x));
    }
    float gap = down - up, side = abs(f.x - (uUp[0].x + uUp[10].x) * 0.5) / ((uUp[10].x - uUp[0].x) * 0.5);
    float m = uTalk * smoothstep(0.0, 2.6, f.y - up) * smoothstep(0.0, 2.2, down - f.y) * (1.0 - smoothstep(0.74, 1.0, side));
    if (m <= 0.0) return her;
    vec2 q = f - vec2(${D.corner.map(v => v.toFixed(2))}), l = q + vec2(0.0, uJaw);
    vec3 c = vec3(${D.dark});
    c = mix(c, row(l, 1.0), row(l, 2.0).g);
    c = mix(c, row(q, 0.0), row(q, 2.0).r);
    c *= (1.0 - 0.5 * exp(-max(0.0, f.y - up) / 3.0)) * (1.0 - 0.25 * exp(-max(0.0, down - f.y) / 2.5)) * (1.0 - 0.5 * smoothstep(0.5, 0.98, side)) * (0.86 + 0.2 * smoothstep(2.0, 12.0, gap));
    return mix(her, c * uLamp, m);
  }
  float look(vec2 d, float side, float iris) {               // how much of the iris' movement this place follows
    vec2 q = d + vec2(${D.eye[0] / 2}.0, ${D.eye[1] / 2}.0);
    if (q.x < 1.0 || q.y < 1.0 || q.x > ${D.eye[0] - 1}.0 || q.y > ${D.eye[1] - 1}.0) return 0.0;
    return texture2D(uOpen, vec2(q.x + side * ${D.eye[0]}.0, q.y) / vec2(${D.eye[0] * 2}.0, ${D.eye[1]}.0)).r * (1.0 - smoothstep(13.0, 31.0, abs(d.x - iris - uGaze.x)));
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
      f -= uTurn * exp(-pow(f.x / 120.0, 2.0) - pow((f.y + 62.0) / 140.0, 2.0));
      float head = 1.0 - smoothstep(1.0, 2.0, length((f - vec2(0.0, -70.0)) / vec2(185.0, 215.0)));      // the room and the shoulders stay
      float brow = exp(-pow((f.y - (uEyes.y + uEyes.w) * 0.5 + 44.0) / 24.0, 2.0)) * (1.0 - smoothstep(95.0, 150.0, abs(f.x)));
      f.y += (mix(uBrow.x, uBrow.y, smoothstep(-28.0, 28.0, f.x)) + uBrow.z * exp(-f.x * f.x / 2600.0)) * brow;
      vec2 g = f - uGaze * (look(f - uEyes.xy, 0.0, ${D.iris[0][0].toFixed(1)}) + look(f - uEyes.zw, 1.0, ${D.iris[1][0].toFixed(1)}));
      vec3 fa = vec3(g + vFilm, 1.0);
      vec2 a = mix(p, vec2(dot(uAX, fa), dot(uAY, fa)), head);
      vec3 her = texture2D(uHer, (a - vec2(${X0}.0, 0.0)) / vec2(${X1 - X0}.0, SIZE.y)).rgb;
      if (uTalk > 0.0) her = mouth(her, f);
      if (uLid.z > 0.0) her = eyelid(eyelid(her, f - uEyes.xy, 0.0), f - uEyes.zw, 1.0);
      c = mix(c, her, live);
    }
    c = mix(vec3(0.085, 0.060, 0.048), c, mix(1.0, smoothstep(0.0, 130.0, p.y), uTall));
    gl_FragColor = vec4(c * (1.0 - 0.6 * under), 1.0);
  }`;
  let U, skins, quad, mesh, index, slot;
  const VERT = "attribute vec2 a, film; varying vec2 vFilm; void main(){ vFilm = film; gl_Position = vec4(a, 0.0, 1.0); }";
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
    slot = ["a", "film"].map(n => gl.getAttribLocation(prog, n));
    gl.enableVertexAttribArray(slot[0]);
    U = n => U[n] || (U[n] = gl.getUniformLocation(prog, n));
    ["uHer", "uStill", "uTeeth", "uLids", "uOpen"].forEach((n, i) => gl.uniform1i(U(n), i));
    skins = [her, still, teeth, lids, openEyes].map(texture);
  }
  setup();
  let lost = false;
  cv.addEventListener("webglcontextlost", e => { e.preventDefault(); lost = true; });
  cv.addEventListener("webglcontextrestored", () => { setup(); lost = false; });

  // ---- the shape of her mouth at any moment of the speech: [opening, width], always gliding ----
  function aim(track, t) {
    let wj = 0.02, wl = 0.02, jaw = 0, wide = 0, shut = 0;
    for (const e of track) {
      const x = e.t - t; if (x < -0.25) continue; if (x > 0.25) break;
      const a = e.l * Math.exp(-((x / 0.075) ** 2)), b = e.l * Math.exp(-((x / 0.11) ** 2));
      wj += a; jaw += a * e.jaw; wl += b; wide += b * e.wide;
      if (e.press) shut = Math.max(shut, Math.exp(-((x / Math.max(0.04, e.l * 0.6)) ** 2)));
    }
    return [Math.max(0, (0.95 * jaw / wj + 2.6 * wj / (wj + 0.03) - 1) * (1 - shut)), 61 + 7 * wide / wl, shut];
  }
  // The whole sentence is planned at once as one smooth curve: as near to every sound as a real jaw, which has weight, can
  // get. Closed lips count most, so the mouth glides into them in time and never snaps shut.
  const RATE = 60;
  function smooth(y, weight, stiff) {           // the curve x that keeps weight*(x-y)^2 + stiff*(bend of x)^2 smallest
    const n = y.length, d = new Float64Array(n), e = new Float64Array(n), f = new Float64Array(n), z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i > 1 ? 1 : 0) + (i > 0 && i < n - 1 ? 4 : 0) + (i < n - 2 ? 1 : 0), b = i < n - 1 ? -2 * ((i > 0 ? 1 : 0) + (i < n - 2 ? 1 : 0)) : 0;
      const e1 = i > 0 ? e[i - 1] : 0, d1 = i > 0 ? d[i - 1] : 0, f2 = i > 1 ? f[i - 2] : 0, d2 = i > 1 ? d[i - 2] : 0;
      d[i] = weight[i] + stiff * a - e1 * e1 * d1 - f2 * f2 * d2;
      e[i] = (stiff * b - (i > 0 ? e1 * d1 * f[i - 1] : 0)) / d[i];
      f[i] = (i < n - 2 ? stiff : 0) / d[i];
      z[i] = weight[i] * y[i] - e1 * (i > 0 ? z[i - 1] : 0) - f2 * (i > 1 ? z[i - 2] : 0);
    }
    const x = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) x[i] = z[i] / d[i] - (i < n - 1 ? e[i] * x[i + 1] : 0) - (i < n - 2 ? f[i] * x[i + 2] : 0);
    return x;
  }
  let path = null;
  function plan(talk) {
    const track = talk.track, n = Math.ceil(((track.length ? track[track.length - 1].t : 0) + 0.6) * RATE), O = [], Q = [], S = [];
    for (let i = 0; i < n; i++) { const [a, b, shut] = aim(track, i / RATE); O.push(a); Q.push(b); S.push(1 + 5 * shut * shut); }
    const beats = [];                        // the loudest, most open syllables, some time apart: there her brows lift
    for (const e of [...track].sort((a, b) => b.jaw * b.l - a.jaw * a.l)) if (beats.every(b => Math.abs(b.t - e.t) > 1.9) && beats.length < n / RATE / 2)
      beats.push({ t: e.t - 0.28, high: 2 + 3.5 * Math.random(), lean: (Math.random() - 0.5) * 1.1, long: 0.9 + 0.5 * Math.random() });
    path = { of: talk, beats, o: smooth(O, S, 45), w: smooth(Q, S.map(() => 1), 160) };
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

  // ---- her eyes and eyebrows ----
  const swift = x => x * x * (3 - 2 * x), face = { gx: 0, gy: 0, tx: 0, ty: 0, at: 0, away: false, l: 0, r: 0, inner: 0, flash: -1e9, next: 0, lean: 0 };
  const BROWS = { wow: [4.5, 0], happy: [2.5, 0], ask: [3.5, 1], sorry: [-0.5, 4.5], worry: [-1.5, 4], think: [1, 2], explain: [2.5, 0] };
  function live(now, dt, talk, t, feel, hearing) {
    if (now > face.at) {                     // eyes jump, then stay: mostly on him, with tiny shifts; now and then a short look away
      face.away = !face.away && Math.random() < (talk ? 0.24 : hearing ? 0.05 : 0.14);
      face.tx = face.away ? (Math.random() < 0.5 ? -1 : 1) * (4 + 2.5 * Math.random()) : (Math.random() * 2 - 1) * 1.3;
      face.ty = face.away ? (Math.random() * 2 - 1.2) * 1.4 : (Math.random() * 2 - 1) * 0.5;
      if (face.away && Math.random() < 0.35) nextBlink = now;                 // people often blink as they look away
      face.at = now + (face.away ? 450 + 700 * Math.random() : 700 + 2200 * Math.random());
    }
    const jump = 1 - Math.exp(-dt * 45); face.gx += (face.tx - face.gx) * jump; face.gy += (face.ty - face.gy) * jump;
    let [up, inner] = (talk && BROWS[feel]) || [hearing ? 1.8 : 0, 0], left = 0, right = 0;
    if (talk && path && path.of === talk) for (const b of path.beats) {
      const x = (t - b.t) / b.long; if (x <= 0 || x >= 1) continue;
      const k = b.high * (x < 0.3 ? swift(x / 0.3) : x < 0.5 ? 1 : 1 - swift((x - 0.5) / 0.5));
      left += k * (1 + b.lean); right += k * (1 - b.lean);
    } else {
      if (now > face.next) { face.flash = face.next ? now : -1e9; face.next = now + 3500 + 5000 * Math.random(); face.lean = (Math.random() - 0.5) * 1.2; }
      const x = (now - face.flash) / 900, k = x > 0 && x < 1 ? (hearing ? 4 : 2) * Math.sin(Math.PI * x) ** 2 : 0;
      left = k * (1 + face.lean); right = k * (1 - face.lean);
    }
    const ease = 1 - Math.exp(-dt * 14);
    face.l += (up + left - face.l) * ease; face.r += (up + right - face.r) * ease; face.inner += (inner - face.inner) * (1 - Math.exp(-dt * 5));
  }
  // Her head moves as human-face.js says: it drifts, dips on stressed words and tilts with the feeling. A part of the
  // movement shifts the whole head, the rest only what is nearer to us, the middle of the face, and so it seems to turn.
  const near = (x, y) => Math.exp(-((x / 120) ** 2) - ((y + 62) / 140) ** 2);
  const corners = new Float32Array(V * 4), ring = { up: new Float32Array(22), down: new Float32Array(22) };

  const invert = ([a, b, c, d, e, f]) => { const q = a * e - b * d; return [e / q, -b / q, (b * f - c * e) / q, -d / q, a / q, (c * d - a * f) / q]; };
  // where her head is shown: its average place in the film
  const usual = D.face.slice(D.moods.talk[0] - D.first, REST).map(invert), home = usual[0].map((_, n) => usual.reduce((s, m) => s + m[n], 0) / usual.length);
  const GLAD = { wow: 4, happy: 4, sorry: -3, worry: -3 };       // a feeling widens or narrows her mouth
  let shown = 0, o = 0, w = 60, seen = [0, 0, 0];
  box.prepend(cv);
  Object.assign(cv.style, { left: 0, top: 0, width: "100%", height: "100%" });

  return {
    mouth: () => [o, w, shown, D.idle, ...seen, face.gx, face.gy, face.l, face.r],      // for testing
    /** talk: the line being said ({track}) or null; t: seconds into it; mid, ground: where she sits in the window */
    draw(now, dt, { talk, t, feel, hearing, mid, ground, still: frozen, move }) {
      if (lost) return;
      const ease = (v, to, rate) => v + (to - v) * (1 - Math.exp(-dt * rate));
      if (talk) {
        if (!path || path.of !== talk) plan(talk);
        const q = Math.max(0, Math.min(path.o.length - 1.001, (t + 0.03) * RATE)), q0 = Math.floor(q), along = c => c[q0] + (c[q0 + 1] - c[q0]) * (q - q0);
        const o1 = Math.max(0, along(path.o)), w1 = along(path.w);
        if (!shown) { o = 0; w = 62; }
        o = ease(o, o1, 55); w = ease(w, w1 + (GLAD[feel] || 0), 18);
      } else o = ease(o, 0, 12);
      shown = talk ? Math.min(1, shown + dt * 5) : Math.max(0, shown - dt * 3);
      const turnX = 0.6 * move.yaw, turnY = 0.6 * move.pitch; seen = [0.4 * move.yaw, 0.4 * move.pitch, move.roll];
      if (!frozen) live(now, dt, talk, t, feel, hearing);

      // on an upright phone she sits further back, and the picture fades out above her
      const tall = ground / H > innerWidth / 470, k = (tall ? innerWidth / 470 : Math.max(ground / H, innerWidth / 1900)) * (1 + move.breath), px = Math.min(devicePixelRatio || 1, 1.35 / k);
      const cw = Math.round(innerWidth * px), h = Math.round(innerHeight * px);
      if (cv.width !== cw || cv.height !== h) { cv.width = cw; cv.height = h; gl.viewport(0, 0, cw, h); }
      const i = REST, F = D.face[i];
      skins.forEach((tex, n) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, tex); });
      gl.uniform4f(U("uView"), h, k * px, (mid - D.centre[0] * k) * px, ground * px);
      gl.uniform1f(U("uTall"), tall ? 1 : 0); gl.uniform1f(U("uTalk"), 0);
      // while she talks her head lives with her voice; while she waits it rests
      const P = [...home], r = move.roll, cx = home[2], cy = home[5];
      P[0] = home[0] - r * home[3]; P[1] = home[1] - r * home[4]; P[3] = home[3] + r * home[0]; P[4] = home[4] + r * home[1];
      P[2] = cx + seen[0]; P[5] = cy + seen[1];
      const show = invert(P), inA = invert(F);
      gl.uniform3f(U("uFaceX"), ...show.slice(0, 3)); gl.uniform3f(U("uFaceY"), ...show.slice(3));
      gl.uniform3f(U("uAX"), ...inA.slice(0, 3)); gl.uniform3f(U("uAY"), ...inA.slice(3));
      gl.uniform3f(U("uBrow"), face.l, face.r, face.inner); gl.uniform2f(U("uGaze"), face.gx, face.gy); gl.uniform2f(U("uTurn"), turnX, turnY);
      const shut = lid(now, !!talk) * (D.lids - 1), at0 = Math.min(D.lids - 2, Math.floor(shut));
      gl.uniform3f(U("uLid"), at0, shut - at0, Math.min(1, shut * 2.5));
      gl.uniform4f(U("uEyes"), ...D.eyes[i]);
      gl.uniform3f(U("uLidLight"), ...D.face[D.open].slice(6).map((v, n) => Math.max(0.85, Math.min(1.18, F[6 + n] / v))));
      gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.vertexAttribPointer(slot[0], 2, gl.FLOAT, false, 0, 0);
      gl.disableVertexAttribArray(slot[1]); gl.vertexAttrib2f(slot[1], 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!shown) return;

      // her lower face, bent to the sound she is making
      const amount = shown * shown * (3 - 2 * shown), kp = k * px, left = (mid - D.centre[0] * k) * px, low = ground * px, S = V * 2;
      const by = [1, o, w - 60, o * o / 10, ...D.turn[i]], spot = new Float32Array(S);
      for (let v = 0; v < V; v++) {
        const n = v * 4, y = Math.max(0, Math.min(1, (FILM[i * S + v * 2 + 1] / 64 + 112) / 50)), part = amount * y * y * (3 - 2 * y);
        for (const c of [0, 1]) {
          const e = v * 2 + c, film = FILM[i * S + e] / 64;
          let m = 0; for (let q = 0; q < 6; q++) m += by[q] * MOVE[q * S + e];
          spot[e] = film + (m - film) * part; corners[n + 2 + c] = film - spot[e];
        }
        const fx = spot[v * 2], fy = spot[v * 2 + 1], d = near(fx, fy), sx = fx + turnX * d, sy = fy + turnY * d;
        const X = (P[0] * sx + P[1] * sy + P[2]) * kp + left, Y = (P[3] * sx + P[4] * sy + P[5] - H) * kp + low;
        corners[n] = X / cw * 2 - 1; corners[n + 1] = 1 - Y / h * 2;
      }
      for (const side of ["up", "down"]) D[side].forEach((v, n) => { ring[side][n * 2] = spot[v * 2]; ring[side][n * 2 + 1] = spot[v * 2 + 1]; });
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh); gl.bufferData(gl.ARRAY_BUFFER, corners, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(slot[1]); gl.vertexAttribPointer(slot[0], 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(slot[1], 2, gl.FLOAT, false, 16, 8);
      gl.uniform1f(U("uTalk"), amount); gl.uniform1f(U("uJaw"), D.jaw - ring.down[11]);
      gl.uniform2fv(U("uUp[0]"), ring.up); gl.uniform2fv(U("uDown[0]"), ring.down);
      gl.uniform3f(U("uLamp"), ...D.lamp.map((v, n) => Math.max(0.8, Math.min(1.25, F[6 + n] / v))));
      gl.drawElements(gl.TRIANGLES, TRI.length, gl.UNSIGNED_SHORT, 0);
    },
  };
};
