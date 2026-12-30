// Neon Metro Runner — an original 3D endless runner.
// All art is procedural (canvas textures + geometry). No copied assets.
import * as THREE from 'three';

/* ---------------- persistence (Poki-safe: incognito may block storage) ---------------- */
const SAVE_KEY = 'neon-metro-runner-v1';
const defaultSave = () => ({
  best: 0, bank: 0, outfit: 'classic', owned: ['classic'],
  settings: { music: 0.55, sfx: 0.8, quality: 'high', shake: true },
  missionsClaimed: [], achievements: [], lastDaily: '',
  stats: { coins: 0, distance: 0, jumps: 0, nearMiss: 0, powerups: 0, runs: 0, slides: 0 },
  tutorialDone: false,
});
let save = defaultSave();
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) save = Object.assign(defaultSave(), JSON.parse(raw));
  save.settings = Object.assign(defaultSave().settings, save.settings || {});
  save.stats = Object.assign(defaultSave().stats, save.stats || {});
} catch (e) { /* storage unavailable — play session-only */ }
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }

/* ---------------- DOM helpers ---------------- */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
let toastTimer = 0;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

/* ---------------- Poki SDK hooks (guarded; game runs standalone) ---------------- */
const Poki = {
  sdk: () => (typeof window !== 'undefined' && window.PokiSDK) ? window.PokiSDK : null,
  init() { try { const s = this.sdk(); if (s) s.init().catch(() => {}); } catch (e) {} },
  loadingFinished() { try { const s = this.sdk(); if (s && s.gameLoadingFinished) s.gameLoadingFinished(); } catch (e) {} },
  gameplayStart() { try { const s = this.sdk(); if (s) s.gameplayStart(); } catch (e) {} },
  gameplayStop() { try { const s = this.sdk(); if (s) s.gameplayStop(); } catch (e) {} },
  commercialBreak() { try { const s = this.sdk(); if (s) return s.commercialBreak(); } catch (e) {} return Promise.resolve(); },
  rewardedBreak() { try { const s = this.sdk(); if (s) return s.rewardedBreak(); } catch (e) {} return null; },
};
Poki.init();

/* ---------------- audio: synthesized music + SFX ---------------- */
const AudioSys = {
  ctx: null, master: null, musicGain: null, sfxGain: null, musicTimer: null, step: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain(); this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain(); this.sfxGain.connect(this.master);
    this.applyVolumes(); this.startMusic();
  },
  applyVolumes() {
    if (!this.ctx) return;
    this.musicGain.gain.value = save.settings.music * 0.5;
    this.sfxGain.gain.value = save.settings.sfx;
  },
  tone(freq, dur, type, vol, slideTo, dest) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.2, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.sfxGain); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, filterFreq) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq || 1200;
    const g = this.ctx.createGain(); g.gain.value = vol || 0.25;
    src.connect(f); f.connect(g); g.connect(this.sfxGain); src.start(t);
  },
  click() { this.tone(700, 0.07, 'triangle', 0.15, 500); },
  coin() { this.tone(1320, 0.09, 'sine', 0.16); setTimeout(() => this.tone(1760, 0.14, 'sine', 0.14), 45); },
  jump() { this.tone(320, 0.22, 'sine', 0.18, 720); },
  slide() { this.noise(0.28, 0.16, 700); },
  lane() { this.noise(0.12, 0.07, 2400); },
  power() { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.tone(f, 0.16, 'triangle', 0.16), i * 70)); },
  crash() { this.noise(0.5, 0.5, 500); this.tone(120, 0.5, 'sawtooth', 0.3, 40); },
  horn() { this.tone(370, 0.55, 'sawtooth', 0.10); this.tone(466, 0.55, 'sawtooth', 0.08); },
  breakCrate() { this.noise(0.2, 0.3, 900); },
  fanfare() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => setTimeout(() => this.tone(f, 0.22, 'triangle', 0.18), i * 110)); },
  startMusic() {
    if (this.musicTimer) return;
    // Upbeat synth loop: bass line + arpeggio in A minor, scheduled per 8th note.
    const bass = [110, 110, 131, 110, 98, 98, 147, 131];
    const arp = [440, 523, 659, 880, 659, 523, 587, 784];
    this.musicTimer = setInterval(() => {
      if (!this.ctx || save.settings.music <= 0.01) return;
      const s = this.step++;
      if (s % 2 === 0) this.tone(bass[(s / 2) % 8], 0.24, 'triangle', 0.20, null, this.musicGain);
      this.tone(arp[s % 8], 0.16, 'square', 0.045, null, this.musicGain);
      if (s % 4 === 2) this.noise(0.04, 0.03, 6000);
    }, 215);
  },
};

/* ---------------- procedural textures ---------------- */
function makeTex(w, h, draw, rx, ry) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx || 1, ry || 1);
  t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function speckle(g, w, h, n, colors, sMin, sMax) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = pick(colors);
    const s = rand(sMin, sMax);
    g.beginPath(); g.ellipse(rand(0, w), rand(0, h), s, s * rand(0.5, 1), rand(0, 3), 0, 7); g.fill();
  }
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

const TEX = {};
function buildTextures() {
  TEX.ballast = makeTex(512, 512, (g, w, h) => {
    g.fillStyle = '#3a3f4a'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 2600, ['#565d6b', '#2c3038', '#6b7280', '#454b57', '#7a7f8a'], 3, 11);
    speckle(g, w, h, 300, ['rgba(0,0,0,.35)'], 6, 18);
  }, 6, 10);
  TEX.concrete = makeTex(512, 512, (g, w, h) => {
    g.fillStyle = '#8d929c'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 1600, ['#7c818b', '#9aa0aa', '#6f747f', '#a8adb6'], 1, 4);
    g.strokeStyle = 'rgba(40,44,54,.55)'; g.lineWidth = 4;
    for (let i = 0; i <= 2; i++) { g.beginPath(); g.moveTo(i * w / 2, 0); g.lineTo(i * w / 2, h); g.stroke(); g.beginPath(); g.moveTo(0, i * h / 2); g.lineTo(w, i * h / 2); g.stroke(); }
    g.strokeStyle = 'rgba(50,54,64,.35)'; g.lineWidth = 1.5;
    for (let i = 0; i < 9; i++) { g.beginPath(); let x = rand(0, w), y = rand(0, h); g.moveTo(x, y); for (let j = 0; j < 5; j++) { x += rand(-46, 46); y += rand(-46, 46); g.lineTo(x, y); } g.stroke(); }
  }, 2, 8);
  TEX.wall = makeTex(1024, 512, (g, w, h) => {
    g.fillStyle = '#cfd6dd'; g.fillRect(0, 0, w, h);
    const tw = 64, th = 32;
    for (let y = 0; y < h / th; y++) for (let x = 0; x < w / tw; x++) {
      const shade = 198 + Math.floor(rand(-16, 16));
      g.fillStyle = (y > 11) ? `rgb(${shade - 60},${shade - 48},${shade - 30})` : `rgb(${shade},${shade + 7},${shade + 14})`;
      g.fillRect(x * tw + 2, y * th + 2, tw - 4, th - 4);
      g.fillStyle = 'rgba(255,255,255,.20)'; g.fillRect(x * tw + 2, y * th + 2, tw - 4, 5);
    }
    g.fillStyle = '#0e7490'; g.fillRect(0, 96, w, 44);
    g.fillStyle = '#fff'; g.font = '900 30px Arial'; g.textAlign = 'center';
    g.fillText('NEON CITY  •  METROLINE  •  NEON CITY  •  METROLINE', w / 2, 128);
    // posters (original art)
    const posters = [['#f472b6', '#7c3aed', 'RIDE'], ['#f59e0b', '#dc2626', 'ZOOM'], ['#06b6d4', '#1d4ed8', 'CITY']];
    posters.forEach((p, i) => {
      const x = 70 + i * 330, y = 190;
      const grad = g.createLinearGradient(x, y, x, y + 210); grad.addColorStop(0, p[0]); grad.addColorStop(1, p[1]);
      g.fillStyle = '#f8fafc'; g.fillRect(x - 7, y - 7, 214, 224);
      g.fillStyle = grad; g.fillRect(x, y, 200, 210);
      g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(x + 100, y + 78, 44, 0, 7); g.fill();
      g.fillStyle = p[1]; g.beginPath(); g.arc(x + 100, y + 78, 30, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = '900 42px Arial'; g.fillText(p[2], x + 100, y + 185);
    });
    const grime = g.createLinearGradient(0, h - 120, 0, h);
    grime.addColorStop(0, 'rgba(30,32,40,0)'); grime.addColorStop(1, 'rgba(30,32,40,.55)');
    g.fillStyle = grime; g.fillRect(0, h - 120, w, 120);
  }, 3, 1);
  TEX.trainSide = makeTex(1024, 320, (g, w, h) => {
    const body = g.createLinearGradient(0, 0, 0, h);
    body.addColorStop(0, '#e8edf2'); body.addColorStop(0.45, '#c3ccd6'); body.addColorStop(0.8, '#98a4b3'); body.addColorStop(1, '#6e7a89');
    g.fillStyle = body; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(0, 0, w, 16);
    // livery stripe
    g.fillStyle = '#0891b2'; g.fillRect(0, 196, w, 40);
    g.fillStyle = '#f472b6'; g.fillRect(0, 236, w, 12);
    // windows
    for (let i = 0; i < 6; i++) {
      const x = 42 + i * 164;
      if (i === 2 || i === 5) continue; // door bays
      const wg = g.createLinearGradient(x, 52, x + 118, 168);
      wg.addColorStop(0, '#bfe9ff'); wg.addColorStop(0.35, '#2c4a63'); wg.addColorStop(0.6, '#101d2b'); wg.addColorStop(1, '#3d6a8a');
      g.fillStyle = '#20262f'; rr(g, x - 5, 47, 128, 126, 16); g.fill();
      g.fillStyle = wg; rr(g, x, 52, 118, 116, 13); g.fill();
      g.fillStyle = 'rgba(255,255,255,.35)';
      g.beginPath(); g.moveTo(x + 12, 168); g.lineTo(x + 58, 52); g.lineTo(x + 86, 52); g.lineTo(x + 40, 168); g.fill();
    }
    // doors
    [370, 862].forEach((x) => {
      g.fillStyle = '#aeb9c6'; rr(g, x, 42, 128, 252, 10); g.fill();
      g.strokeStyle = 'rgba(30,38,50,.7)'; g.lineWidth = 4; rr(g, x, 42, 128, 252, 10); g.stroke();
      g.beginPath(); g.moveTo(x + 64, 42); g.lineTo(x + 64, 294); g.stroke();
      [x + 14, x + 72].forEach((wx) => {
        const wg = g.createLinearGradient(wx, 62, wx + 42, 168);
        wg.addColorStop(0, '#a8dcf5'); wg.addColorStop(1, '#14222f');
        g.fillStyle = wg; rr(g, wx, 62, 42, 106, 9); g.fill();
      });
      g.fillStyle = '#fbbf24'; g.fillRect(x + 56, 196, 16, 44);
    });
    g.fillStyle = '#164e63'; g.font = '900 34px Arial'; g.textAlign = 'left';
    g.fillText('METROLINE', 44, 34);
    g.fillStyle = '#334155'; g.font = '700 24px Arial'; g.fillText('2047', 920, 34);
    // panel seams + grime
    g.strokeStyle = 'rgba(60,72,88,.4)'; g.lineWidth = 2;
    for (let x = 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    const grime = g.createLinearGradient(0, h - 70, 0, h);
    grime.addColorStop(0, 'rgba(25,28,36,0)'); grime.addColorStop(1, 'rgba(25,28,36,.65)');
    g.fillStyle = grime; g.fillRect(0, h - 70, w, 70);
    speckle(g, w, h, 500, ['rgba(40,46,58,.18)'], 1, 4);
  }, 1, 1);
  TEX.trainFront = makeTex(512, 512, (g, w, h) => {
    const body = g.createLinearGradient(0, 0, 0, h);
    body.addColorStop(0, '#eef2f6'); body.addColorStop(0.6, '#b7c2cf'); body.addColorStop(1, '#778494');
    g.fillStyle = body; g.fillRect(0, 0, w, h);
    g.fillStyle = '#111827'; rr(g, 86, 26, 340, 52, 10); g.fill();
    g.fillStyle = '#fbbf24'; g.font = '900 34px Arial'; g.textAlign = 'center';
    g.fillText('NEON CITY', w / 2, 63);
    const wg = g.createLinearGradient(60, 100, 452, 268);
    wg.addColorStop(0, '#cdefff'); wg.addColorStop(0.4, '#24435c'); wg.addColorStop(1, '#0d1826');
    g.fillStyle = '#1c232e'; rr(g, 52, 94, 408, 182, 26); g.fill();
    g.fillStyle = wg; rr(g, 62, 104, 388, 162, 22); g.fill();
    g.fillStyle = 'rgba(255,255,255,.30)';
    g.beginPath(); g.moveTo(120, 266); g.lineTo(230, 104); g.lineTo(300, 104); g.lineTo(190, 266); g.fill();
    g.fillStyle = '#0891b2'; g.fillRect(0, 316, w, 58);
    g.fillStyle = '#f472b6'; g.fillRect(0, 374, w, 16);
    // headlight housings (emissive lamps are geometry on top)
    [104, 408].forEach((x) => {
      g.fillStyle = '#141a23'; g.beginPath(); g.arc(x, 438, 46, 0, 7); g.fill();
      g.strokeStyle = '#5b6b7d'; g.lineWidth = 6; g.beginPath(); g.arc(x, 438, 46, 0, 7); g.stroke();
    });
    g.fillStyle = '#dc2626'; g.beginPath(); g.arc(w / 2, 438, 17, 0, 7); g.fill();
    const grime = g.createLinearGradient(0, h - 60, 0, h);
    grime.addColorStop(0, 'rgba(25,28,36,0)'); grime.addColorStop(1, 'rgba(25,28,36,.6)');
    g.fillStyle = grime; g.fillRect(0, h - 60, w, 60);
  });
  TEX.building = makeTex(512, 1024, (g, w, h) => {
    g.fillStyle = '#2a3040'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 900, ['#232936', '#333b4d', '#1d222e'], 2, 7);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 7; x++) {
      const lit = Math.random() < 0.46;
      g.fillStyle = lit ? pick(['#ffd98a', '#fff3c4', '#bfe9ff', '#ffc4dd']) : '#121826';
      g.fillRect(28 + x * 66, 30 + y * 60, 42, 36);
      g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(28 + x * 66, 30 + y * 60, 42, 6);
    }
  });
  TEX.roof = makeTex(512, 512, (g, w, h) => {
    g.fillStyle = '#7d8794'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 1200, ['#6d7784', '#8d97a3', '#5d6672'], 1, 5);
    g.strokeStyle = 'rgba(40,48,60,.5)'; g.lineWidth = 3;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * w / 4, 0); g.lineTo(i * w / 4, h); g.stroke(); }
  }, 1, 4);
  TEX.crate = makeTex(256, 256, (g, w, h) => {
    g.fillStyle = '#9a6b3f'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5; i++) { g.fillStyle = i % 2 ? '#8a5f36' : '#a57647'; g.fillRect(0, i * h / 5, w, h / 5 - 3); }
    speckle(g, w, h, 350, ['rgba(70,45,20,.35)', 'rgba(255,220,170,.18)'], 1, 4);
    g.strokeStyle = '#5f3f22'; g.lineWidth = 22; g.strokeRect(11, 11, w - 22, h - 22);
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.lineWidth = 15; g.stroke();
  });
  TEX.glow = makeTex(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,240,200,.55)'); grad.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  });
  TEX.coinFace = makeTex(128, 128, (g) => {
    g.fillStyle = '#f59e0b'; g.beginPath(); g.arc(64, 64, 60, 0, 7); g.fill();
    g.fillStyle = '#fbbf24'; g.beginPath(); g.arc(64, 64, 50, 0, 7); g.fill();
    g.fillStyle = '#b45309'; g.font = '900 58px Arial'; g.textAlign = 'center'; g.fillText('N', 64, 84);
  });
}
function iconSprite(letter, color) {
  const tex = makeTex(128, 128, (g) => {
    g.fillStyle = color; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 52, 0, 7); g.stroke();
    g.fillStyle = '#fff'; g.font = '900 52px Arial'; g.textAlign = 'center'; g.fillText(letter, 64, 82);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(1.05, 1.05, 1);
  return s;
}

/* ---------------- renderer / scene ---------------- */
const canvas = $('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x8fb4d9, 45, 165);
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 400);

// Environment reflections (tiny procedural env scene -> PMREM)
{
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x33415e);
  const add = (c, x, y, z, s) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial({ color: c }));
    m.position.set(x, y, z); envScene.add(m);
  };
  add(0xfff2cc, 0, 18, 0, 14); add(0x22d3ee, -18, 6, -8, 8); add(0xf472b6, 18, 5, 6, 8); add(0xbfd9ff, 0, 8, -20, 10);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
}

// Sky dome with vertical gradient (recoloured per district)
const skyUniforms = { top: { value: new THREE.Color(0x2b4a8f) }, horizon: { value: new THREE.Color(0xf6a56b) } };
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(320, 24, 14),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying vec3 vP; void main(){ float t = clamp(normalize(vP).y * 1.6 + 0.25, 0.0, 1.0); gl_FragColor = vec4(mix(horizon, top, pow(t, 0.75)), 1.0); }',
  })
);
scene.add(sky);

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x4a4238, 0.85); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe3b3, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -26; sun.shadow.camera.right = 26;
sun.shadow.camera.top = 34; sun.shadow.camera.bottom = -14;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 110;
sun.shadow.bias = -0.0006;
scene.add(sun); scene.add(sun.target);
// Two pooled headlight spotlights, assigned to the nearest oncoming trains.
const headSpots = [0, 1].map(() => {
  const s = new THREE.SpotLight(0xfff1c4, 0, 60, 0.42, 0.55, 1.1);
  scene.add(s); scene.add(s.target); return s;
});

let MAT = {};
function buildMaterials() {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  MAT = {
    ballast: std({ map: TEX.ballast, bumpMap: TEX.ballast, bumpScale: 0.6, roughness: 0.96, metalness: 0.02 }),
    concrete: std({ map: TEX.concrete, bumpMap: TEX.concrete, bumpScale: 0.25, roughness: 0.55, metalness: 0.05, envMapIntensity: 0.7 }),
    wall: std({ map: TEX.wall, bumpMap: TEX.wall, bumpScale: 0.15, roughness: 0.38, metalness: 0.04, envMapIntensity: 0.9 }),
    rail: std({ color: 0xb9c4cf, roughness: 0.22, metalness: 0.95, envMapIntensity: 1.6 }),
    sleeper: std({ color: 0x4c3a2a, roughness: 0.95 }),
    steel: std({ color: 0x5b6675, roughness: 0.42, metalness: 0.85, envMapIntensity: 1.1 }),
    darkSteel: std({ color: 0x232830, roughness: 0.6, metalness: 0.7 }),
    building: std({ map: TEX.building, roughness: 0.85, metalness: 0.05, emissive: 0xffffff, emissiveMap: TEX.building, emissiveIntensity: 0.28 }),
    trainSide: std({ map: TEX.trainSide, bumpMap: TEX.trainSide, bumpScale: 0.12, roughness: 0.28, metalness: 0.55, envMapIntensity: 1.5 }),
    trainFront: std({ map: TEX.trainFront, roughness: 0.3, metalness: 0.5, envMapIntensity: 1.4 }),
    trainRoof: std({ map: TEX.roof, bumpMap: TEX.roof, bumpScale: 0.2, roughness: 0.55, metalness: 0.6, envMapIntensity: 1.0 }),
    glass: std({ color: 0x9fd8f2, roughness: 0.06, metalness: 0.9, envMapIntensity: 2.2 }),
    lampOn: std({ color: 0xfff6d8, emissive: 0xffedb5, emissiveIntensity: 3.4, roughness: 0.3 }),
    redLamp: std({ color: 0xffdddd, emissive: 0xff2233, emissiveIntensity: 2.4 }),
    coin: std({ map: TEX.coinFace, color: 0xffd34d, emissive: 0xcc8800, emissiveIntensity: 0.45, roughness: 0.25, metalness: 0.9, envMapIntensity: 1.8 }),
    crate: std({ map: TEX.crate, bumpMap: TEX.crate, bumpScale: 0.3, roughness: 0.9 }),
    cone: std({ color: 0xf97316, roughness: 0.55 }),
    coneWhite: std({ color: 0xf8fafc, roughness: 0.4 }),
    barrier: std({ color: 0xfacc15, roughness: 0.5, metalness: 0.25 }),
    barrierDark: std({ color: 0x1f2937, roughness: 0.6 }),
    puddle: std({ color: 0x9fc8e8, roughness: 0.03, metalness: 0.9, envMapIntensity: 2.6, transparent: true, opacity: 0.82 }),
    beam: new THREE.MeshBasicMaterial({ color: 0xffeeb8, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  };
}
function box(w, h, d, mat, x, y, z, shadow) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x || 0, y || 0, z || 0);
  if (shadow !== false) { m.castShadow = true; m.receiveShadow = true; }
  return m;
}
function cyl(rt, rb, h, mat, x, y, z, seg) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 14), mat);
  m.position.set(x || 0, y || 0, z || 0); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function glowSprite(color, scale, opacity) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color, transparent: true, opacity: opacity ?? 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.set(scale, scale, 1);
  return s;
}

/* ---------------- environment segments (recycled) ---------------- */
const LANES = [-2.3, 0, 2.3];
const SEG_LEN = 40, SEG_COUNT = 8;
const segments = [];
const lampGlows = [];
const signalMats = [];
function buildSegment(index) {
  const g = new THREE.Group();
  // track bed + platforms
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(11.5, SEG_LEN), MAT.ballast);
  bed.rotation.x = -Math.PI / 2; bed.position.y = -0.06; bed.receiveShadow = true; g.add(bed);
  [-1, 1].forEach((side) => {
    const plat = box(2.6, 0.55, SEG_LEN, MAT.concrete, side * 5.6, 0.22, 0);
    g.add(plat);
    const edge = box(0.34, 0.06, SEG_LEN, MAT.barrier, side * 4.45, 0.53, 0, false);
    g.add(edge);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(SEG_LEN, 6.4), MAT.wall);
    wall.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    wall.position.set(side * 7.1, 3.2, 0); wall.receiveShadow = true; g.add(wall);
    const coping = box(0.5, 0.35, SEG_LEN, MAT.steel, side * 7.1, 6.55, 0);
    g.add(coping);
    // pillars + lamps
    [-14, 6].forEach((z) => {
      g.add(box(0.55, 6.4, 0.55, MAT.concrete, side * 6.75, 3.2, z));
    });
    const lampZ = index % 2 ? -6 : 14;
    const pole = cyl(0.06, 0.08, 4.6, MAT.darkSteel, side * 4.9, 2.8, lampZ);
    g.add(pole);
    const arm = box(1.1, 0.09, 0.09, MAT.darkSteel, side * 4.45, 5.05, lampZ);
    g.add(arm);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), MAT.lampOn);
    bulb.position.set(side * 3.95, 4.95, lampZ); g.add(bulb);
    const glow = glowSprite(0xffe6b0, 3.2, 0.5);
    glow.position.copy(bulb.position); g.add(glow); lampGlows.push(glow);
    // buildings behind the wall
    for (let i = 0; i < 2; i++) {
      const bh = rand(11, 24);
      const b = box(rand(6, 9), bh, rand(6, 9), MAT.building, side * rand(12.5, 16), bh / 2, -14 + i * 24 + rand(-4, 4), false);
      b.material = MAT.building; g.add(b);
    }
    // puddles (wet reflections)
    for (let i = 0; i < 2; i++) {
      const p = new THREE.Mesh(new THREE.CircleGeometry(rand(0.7, 1.5), 18), MAT.puddle);
      p.rotation.x = -Math.PI / 2;
      p.position.set(side * rand(3.4, 5.2), 0.015, rand(-18, 18));
      p.scale.y = rand(1.4, 2.4); p.receiveShadow = true; g.add(p);
    }
  });
  // rails + sleepers for 3 tracks
  const sleeperGeo = new THREE.BoxGeometry(2.1, 0.11, 0.42);
  const sleepers = new THREE.InstancedMesh(sleeperGeo, MAT.sleeper, 3 * 26);
  const dummy = new THREE.Object3D(); let si = 0;
  LANES.forEach((lx) => {
    [-0.72, 0.72].forEach((off) => {
      const rail = box(0.11, 0.17, SEG_LEN, MAT.rail, lx + off, 0.13, 0, false);
      rail.receiveShadow = true; g.add(rail);
    });
    for (let i = 0; i < 26; i++) {
      dummy.position.set(lx, 0.03, -SEG_LEN / 2 + 0.8 + i * (SEG_LEN / 26));
      dummy.rotation.set(0, rand(-0.012, 0.012), 0); dummy.updateMatrix();
      sleepers.setMatrixAt(si++, dummy.matrix);
    }
  });
  sleepers.receiveShadow = true; g.add(sleepers);
  // overhead gantry + wires + signal
  if (index % 2 === 0) {
    const gz = 10;
    [-6.4, 6.4].forEach((x) => g.add(cyl(0.14, 0.18, 7.4, MAT.steel, x, 3.7, gz)));
    g.add(box(13.4, 0.32, 0.32, MAT.steel, 0, 7.25, gz));
    LANES.forEach((lx) => {
      g.add(box(0.05, 0.9, 0.05, MAT.darkSteel, lx, 6.7, gz, false));
      const wire = box(0.035, 0.035, SEG_LEN, MAT.darkSteel, lx, 6.22, 0, false);
      g.add(wire);
    });
    const sigMat = new THREE.MeshStandardMaterial({ color: 0x331111, emissive: 0xff2233, emissiveIntensity: 0.4 });
    signalMats.push(sigMat);
    g.add(box(0.42, 1.05, 0.3, MAT.darkSteel, 3.85, 3.1, gz - 2));
    const sig = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), sigMat);
    sig.position.set(3.85, 3.38, gz - 2.18); g.add(sig);
    const sig2Mat = new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x22ff66, emissiveIntensity: 1.6 });
    signalMats.push(sig2Mat);
    const sig2 = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), sig2Mat);
    sig2.position.set(3.85, 2.86, gz - 2.18); g.add(sig2);
  }
  g.position.z = index * SEG_LEN;
  scene.add(g);
  return g;
}

/* ---------------- runner character ---------------- */
const OUTFITS = [
  { id: 'classic', name: 'Classic Cyan', price: 0, jacket: 0x0891b2, cap: 0xf472b6, shoes: 0xf8fafc, pants: 0x1e3a5f },
  { id: 'sunset', name: 'Sunset Rush', price: 150, jacket: 0xea580c, cap: 0xfacc15, shoes: 0x111827, pants: 0x374151 },
  { id: 'violet', name: 'Violet Volt', price: 300, jacket: 0x7c3aed, cap: 0x22d3ee, shoes: 0xf472b6, pants: 0x1f2937 },
  { id: 'gold', name: 'Gold Champion', price: 600, jacket: 0xd97706, cap: 0x111827, shoes: 0xfbbf24, pants: 0x78350f },
  { id: 'mint', name: 'Mint Fresh', price: 450, jacket: 0x10b981, cap: 0xf8fafc, shoes: 0x065f46, pants: 0x134e4a },
];
const runner = { group: new THREE.Group(), parts: {}, mats: {} };
function buildRunner() {
  const g = runner.group;
  const skin = new THREE.MeshStandardMaterial({ color: 0xe8b08a, roughness: 0.65 });
  runner.mats.jacket = new THREE.MeshStandardMaterial({ color: 0x0891b2, roughness: 0.55 });
  runner.mats.cap = new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.5 });
  runner.mats.shoes = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  runner.mats.pants = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.75 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.85 });
  const hips = new THREE.Group(); hips.position.y = 0.98; g.add(hips); runner.parts.hips = hips;
  const torso = new THREE.Group(); torso.position.y = 0.08; hips.add(torso); runner.parts.torso = torso;
  const chest = box(0.52, 0.62, 0.32, runner.mats.jacket, 0, 0.34, 0); torso.add(chest);
  torso.add(box(0.54, 0.14, 0.34, runner.mats.cap, 0, 0.06, 0)); // waist band
  torso.add(box(0.1, 0.5, 0.02, MAT.coneWhite, 0, 0.36, 0.17, false)); // zip stripe (front +z)
  const pack = box(0.42, 0.52, 0.2, new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 }), 0, 0.36, -0.27);
  torso.add(pack);
  torso.add(box(0.3, 0.2, 0.06, runner.mats.cap, 0, 0.3, -0.39));
  const headG = new THREE.Group(); headG.position.y = 0.78; torso.add(headG); runner.parts.head = headG;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.235, 20, 16), skin);
  head.position.y = 0.14; head.castShadow = true; headG.add(head);
  const capTop = new THREE.Mesh(new THREE.SphereGeometry(0.25, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), runner.mats.cap);
  capTop.position.y = 0.185; capTop.castShadow = true; headG.add(capTop);
  const brim = box(0.34, 0.045, 0.3, runner.mats.cap, 0, 0.24, 0.3); headG.add(brim);
  headG.add(box(0.3, 0.16, 0.08, hair, 0, 0.12, -0.19));
  const mkArm = (side) => {
    const sh = new THREE.Group(); sh.position.set(side * 0.33, 0.58, 0); torso.add(sh);
    sh.add(cyl(0.085, 0.075, 0.34, runner.mats.jacket, 0, -0.16, 0));
    const el = new THREE.Group(); el.position.y = -0.33; sh.add(el);
    el.add(cyl(0.065, 0.055, 0.3, skin, 0, -0.14, 0));
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), skin);
    hand.position.y = -0.32; hand.castShadow = true; el.add(hand);
    return { sh, el };
  };
  const mkLeg = (side) => {
    const hip = new THREE.Group(); hip.position.set(side * 0.15, -0.02, 0); hips.add(hip);
    hip.add(cyl(0.11, 0.09, 0.44, runner.mats.pants, 0, -0.22, 0));
    const knee = new THREE.Group(); knee.position.y = -0.45; hip.add(knee);
    knee.add(cyl(0.08, 0.065, 0.4, skin, 0, -0.2, 0));
    const shoe = box(0.16, 0.11, 0.34, runner.mats.shoes, 0, -0.44, 0.07); knee.add(shoe);
    knee.add(box(0.17, 0.05, 0.36, runner.mats.cap, 0, -0.5, 0.07));
    return { hip, knee };
  };
  runner.parts.armL = mkArm(-1); runner.parts.armR = mkArm(1);
  runner.parts.legL = mkLeg(-1); runner.parts.legR = mkLeg(1);
  const shadowBlob = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false }));
  shadowBlob.rotation.x = -Math.PI / 2; shadowBlob.position.y = 0.02;
  runner.blob = shadowBlob; scene.add(shadowBlob);
  scene.add(g);
  applyOutfit();
}
function applyOutfit() {
  const o = OUTFITS.find((x) => x.id === save.outfit) || OUTFITS[0];
  if (!runner.mats.jacket) return;
  runner.mats.jacket.color.setHex(o.jacket);
  runner.mats.cap.color.setHex(o.cap);
  runner.mats.shoes.color.setHex(o.shoes);
  runner.mats.pants.color.setHex(o.pants);
}

/* ---------------- trains ---------------- */
function buildTrain(length, livery) {
  const g = new THREE.Group();
  const W = 2.05, H = 3.05, baseY = 0.42;
  const sideMat = MAT.trainSide.clone();
  sideMat.map = TEX.trainSide.clone(); sideMat.map.needsUpdate = true;
  sideMat.map.repeat.set(Math.max(1, Math.round(length / 11)), 1);
  if (livery) sideMat.color.setHex(livery);
  const bodyMats = [sideMat, sideMat, MAT.trainRoof, MAT.darkSteel, MAT.trainFront, MAT.trainFront];
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, length), bodyMats);
  body.position.y = baseY + H / 2; body.castShadow = true; body.receiveShadow = true; g.add(body);
  // beveled nose layers (front faces -z toward the runner)
  const nose = box(W * 0.92, H * 0.9, 0.55, MAT.trainFront, 0, baseY + H * 0.48, -length / 2 - 0.22);
  nose.rotation.x = 0.1; g.add(nose);
  g.add(box(W * 0.96, 0.3, length * 0.98, MAT.darkSteel, 0, baseY - 0.08, 0)); // skirt
  // roof units + pantograph
  for (let z = -length / 2 + 2.2; z < length / 2 - 1; z += 4.4) {
    g.add(box(1.25, 0.3, 2.1, MAT.steel, 0, baseY + H + 0.16, z));
  }
  const panZ = length / 2 - 3;
  [[-0.5, 0.55], [0.5, -0.55]].forEach(([x, rz]) => {
    const arm = cyl(0.035, 0.035, 1.5, MAT.darkSteel, x * 0.6, baseY + H + 0.72, panZ, 8);
    arm.rotation.z = rz; g.add(arm);
  });
  g.add(box(1.5, 0.07, 0.34, MAT.darkSteel, 0, baseY + H + 1.42, panZ));
  // bogies + wheels
  [-length / 2 + 2, 0, length / 2 - 2].forEach((z) => {
    g.add(box(1.7, 0.42, 2.6, MAT.darkSteel, 0, 0.32, z));
    [-0.95, 0.95].forEach((dz) => [-0.72, 0.72].forEach((x) => {
      const wheel = cyl(0.34, 0.34, 0.14, MAT.steel, x, 0.34, z + dz, 18);
      wheel.rotation.z = Math.PI / 2; g.add(wheel);
    }));
  });
  // headlights: emissive lamps + glow + volumetric beams
  const beams = [];
  [-0.62, 0.62].forEach((x) => {
    const lamp = cyl(0.17, 0.2, 0.14, MAT.lampOn, x, 1.05, -length / 2 - 0.52, 16);
    lamp.rotation.x = Math.PI / 2; g.add(lamp);
    const glow = glowSprite(0xfff0bd, 2.6, 0.95);
    glow.position.set(x, 1.05, -length / 2 - 0.75); g.add(glow);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.55, 15, 20, 1, true), MAT.beam);
    cone.rotation.x = Math.PI / 2; // apex at lamp (+z side), opening widening toward -z
    cone.position.set(x, 0.95, -length / 2 - 0.6 - 7.5);
    g.add(cone); beams.push(cone);
  });
  const tail = glowSprite(0xff4455, 1.1, 0.8);
  tail.position.set(0, 1.05, length / 2 + 0.3); g.add(tail);
  g.userData = { length, topY: baseY + H + 0.05, beams };
  return g;
}

/* ---------------- particles + rain ---------------- */
const P_COUNT = 700;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(P_COUNT * 3), pVel = new Float32Array(P_COUNT * 3), pLife = new Float32Array(P_COUNT);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xffe9a8, size: 0.14, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
particles.frustumCulled = false; scene.add(particles);
let pCursor = 0;
function burst(x, y, z, n, color, spread, up) {
  particles.material.color.setHex(color);
  const count = Math.round(n * qualityFactor());
  for (let i = 0; i < count; i++) {
    const k = pCursor; pCursor = (pCursor + 1) % P_COUNT;
    pPos.set([x, y, z], k * 3);
    pVel.set([rand(-spread, spread), rand(0.5, up || 3), rand(-spread, spread)], k * 3);
    pLife[k] = rand(0.35, 0.8);
  }
}
function updateParticles(dt) {
  for (let k = 0; k < P_COUNT; k++) {
    if (pLife[k] <= 0) { pPos[k * 3 + 1] = -50; continue; }
    pLife[k] -= dt;
    pVel[k * 3 + 1] -= 6.5 * dt;
    pPos[k * 3] += pVel[k * 3] * dt; pPos[k * 3 + 1] += pVel[k * 3 + 1] * dt; pPos[k * 3 + 2] += pVel[k * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
}
const R_COUNT = 1600;
const rGeo = new THREE.BufferGeometry();
const rPos = new Float32Array(R_COUNT * 3);
for (let i = 0; i < R_COUNT; i++) rPos.set([rand(-22, 22), rand(0, 26), rand(-15, 70)], i * 3);
rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
const rain = new THREE.Points(rGeo, new THREE.PointsMaterial({ color: 0xaed6f5, size: 0.09, transparent: true, opacity: 0.65, depthWrite: false }));
rain.frustumCulled = false; rain.visible = false; scene.add(rain);
let rainAmount = 0;
function updateRain(dt, centerZ) {
  rain.visible = rainAmount > 0.03;
  if (!rain.visible) return;
  rain.material.opacity = 0.65 * rainAmount;
  const n = Math.floor(R_COUNT * rainAmount * qualityFactor());
  rGeo.setDrawRange(0, n);
  for (let i = 0; i < n; i++) {
    rPos[i * 3 + 1] -= 26 * dt; rPos[i * 3] += 3.5 * dt;
    if (rPos[i * 3 + 1] < 0) { rPos[i * 3 + 1] = 26; rPos[i * 3] = rand(-22, 22); rPos[i * 3 + 2] = centerZ + rand(-15, 70); }
  }
  rGeo.attributes.position.needsUpdate = true;
}

/* ---------------- districts / day-night / weather ---------------- */
const DISTRICTS = [
  { name: 'Dawn Depot', goal: 500, sky: 0x2b4a8f, horizon: 0xf6a56b, fog: 0xd9a37e, sun: 0xffd9a0, sunI: 2.0, hemi: 0.8, lamp: 0.45, rain: 0, fogNear: 45, fogFar: 165 },
  { name: 'Midday Market', goal: 650, sky: 0x2f7fd0, horizon: 0xbfe3ff, fog: 0xa8cdea, sun: 0xfff4e0, sunI: 2.7, hemi: 1.05, lamp: 0.12, rain: 0, fogNear: 55, fogFar: 190 },
  { name: 'Rainy Rush', goal: 750, sky: 0x3d4c63, horizon: 0x8fa5ba, fog: 0x7e93a8, sun: 0xcfe0f2, sunI: 1.15, hemi: 0.75, lamp: 0.8, rain: 1, fogNear: 30, fogFar: 120 },
  { name: 'Dusk District', goal: 850, sky: 0x2a2358, horizon: 0xff7e5f, fog: 0x8a5f7d, sun: 0xffb37a, sunI: 1.5, hemi: 0.6, lamp: 0.9, rain: 0, fogNear: 40, fogFar: 150 },
  { name: 'Neon Night', goal: 1000, sky: 0x050818, horizon: 0x1d2a5e, fog: 0x141c3d, sun: 0x9db8ff, sunI: 0.55, hemi: 0.42, lamp: 1.25, rain: 0.35, fogNear: 34, fogFar: 135 },
];
const themeTarget = { sky: new THREE.Color(), horizon: new THREE.Color(), fog: new THREE.Color(), sun: new THREE.Color(), sunI: 2, hemi: 0.85, lamp: 0.5, rain: 0 };
function applyDistrictTheme(idx) {
  const d = DISTRICTS[idx % DISTRICTS.length];
  themeTarget.sky.setHex(d.sky); themeTarget.horizon.setHex(d.horizon);
  themeTarget.fog.setHex(d.fog); themeTarget.sun.setHex(d.sun);
  themeTarget.sunI = d.sunI; themeTarget.hemi = d.hemi; themeTarget.lamp = d.lamp; themeTarget.rain = d.rain;
  scene.fog.near = d.fogNear; scene.fog.far = d.fogFar;
}
function updateTheme(dt) {
  const t = clamp(dt * 0.55, 0, 1);
  skyUniforms.top.value.lerp(themeTarget.sky, t);
  skyUniforms.horizon.value.lerp(themeTarget.horizon, t);
  scene.fog.color.lerp(themeTarget.fog, t);
  sun.color.lerp(themeTarget.sun, t);
  sun.intensity = lerp(sun.intensity, themeTarget.sunI, t);
  hemi.intensity = lerp(hemi.intensity, themeTarget.hemi, t);
  rainAmount = lerp(rainAmount, themeTarget.rain, t);
  MAT.puddle.opacity = 0.35 + rainAmount * 0.55;
  lampGlows.forEach((gl) => { gl.material.opacity = 0.5 * themeTarget.lamp; });
  MAT.beam.opacity = 0.07 + themeTarget.lamp * 0.11;
}

/* ---------------- game state ---------------- */
const G = {
  state: 'loading', // menu | countdown | playing | paused | gameover | districtclear | ad
  lane: 1, x: 0, y: 0, vy: 0, z: 0, speed: 0, baseSpeed: 11,
  sliding: 0, grounded: true, runPhase: 0, squash: 0, lean: 0,
  score: 0, coins: 0, distance: 0, district: 0, districtStart: 0,
  magnet: 0, shield: 0, double: 0, sneakers: 0, invuln: 0,
  revived: false, shake: 0, slowmo: 0, menuAngle: 0, intro: 0,
  nearMissChain: 0, hintStep: 0, runTime: 0,
};
let obstacles = [], coinsArr = [], powers = [], debris = [];
let nextSpawnZ = 55, nextPowerZ = 150;
const coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.09, 22);

function qualityFactor() { return save.settings.quality === 'low' ? 0.35 : save.settings.quality === 'medium' ? 0.65 : 1; }
function applyQuality() {
  const q = save.settings.quality;
  const dpr = window.devicePixelRatio || 1;
  renderer.setPixelRatio(q === 'low' ? Math.min(dpr, 1) : q === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 2));
  renderer.shadowMap.enabled = q !== 'low';
  sun.castShadow = q !== 'low';
  sun.shadow.mapSize.set(q === 'high' ? 2048 : 1024, q === 'high' ? 2048 : 1024);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  onResize();
}

/* ---------------- obstacle / pickup builders ---------------- */
function addObstacle(o) { scene.add(o.group); obstacles.push(o); return o; }
function makeBarrier(lane, z) {
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++) g.add(box(0.36, 0.72, 0.1, i % 2 ? MAT.barrierDark : MAT.barrier, -0.72 + i * 0.36, 0.62, 0));
  [-0.85, 0.85].forEach((x) => g.add(box(0.1, 1.0, 0.1, MAT.steel, x, 0.5, 0)));
  g.add(box(1.9, 0.12, 0.14, MAT.steel, 0, 1.02, 0));
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), MAT.redLamp);
  lamp.position.set(0, 1.2, 0); g.add(lamp);
  g.position.set(LANES[lane], 0, z);
  return addObstacle({ group: g, type: 'barrier', lane, z0: z - 0.35, z1: z + 0.35, y0: 0, y1: 1.0, passed: false });
}
function makeSign(lane, z) {
  const g = new THREE.Group();
  [-0.95, 0.95].forEach((x) => g.add(cyl(0.06, 0.06, 3.1, MAT.steel, x, 1.55, 0)));
  const board = box(2.0, 1.15, 0.12, MAT.darkSteel, 0, 2.15, 0); g.add(board);
  const faceTex = makeTex(256, 144, (c) => {
    c.fillStyle = '#0e7490'; c.fillRect(0, 0, 256, 144);
    c.fillStyle = '#fff'; c.font = '900 44px Arial'; c.textAlign = 'center';
    c.fillText(pick(['METRO', 'CITY →', 'LINE 7', 'EXIT']), 128, 66);
    c.fillStyle = '#fbbf24'; c.font = '900 30px Arial'; c.fillText('▼ DUCK ▼', 128, 116);
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.05), new THREE.MeshStandardMaterial({ map: faceTex, emissive: 0xffffff, emissiveMap: faceTex, emissiveIntensity: 0.5, roughness: 0.4 }));
  face.position.set(0, 2.15, -0.075); face.rotation.y = Math.PI; g.add(face);
  g.position.set(LANES[lane], 0, z);
  return addObstacle({ group: g, type: 'sign', lane, z0: z - 0.3, z1: z + 0.3, y0: 1.25, y1: 2.75, passed: false });
}
function makeCones(lane, z) {
  const g = new THREE.Group();
  [-0.55, 0, 0.55].forEach((x) => {
    const cone = cyl(0.05, 0.24, 0.72, MAT.cone, x, 0.36, rand(-0.15, 0.15), 14); g.add(cone);
    g.add(cyl(0.145, 0.185, 0.18, MAT.coneWhite, x, 0.42, cone.position.z, 14));
    g.add(box(0.5, 0.06, 0.5, MAT.cone, x, 0.03, cone.position.z));
  });
  g.position.set(LANES[lane], 0, z);
  return addObstacle({ group: g, type: 'cones', lane, z0: z - 0.4, z1: z + 0.4, y0: 0, y1: 0.72, passed: false });
}
function makeCrates(lane, z) {
  const g = new THREE.Group();
  const c1 = box(1.05, 1.05, 1.05, MAT.crate, -0.28, 0.53, 0); c1.rotation.y = 0.12; g.add(c1);
  const c2 = box(0.85, 0.85, 0.85, MAT.crate, 0.52, 0.43, 0.25); c2.rotation.y = -0.2; g.add(c2);
  const c3 = box(0.8, 0.8, 0.8, MAT.crate, 0.05, 1.42, -0.05); c3.rotation.y = 0.3; g.add(c3);
  g.position.set(LANES[lane], 0, z);
  return addObstacle({ group: g, type: 'crates', lane, z0: z - 0.65, z1: z + 0.65, y0: 0, y1: 1.85, passed: false, breakable: true });
}
function makeRamp(lane, z, topY) {
  const len = 5.5;
  const geo = new THREE.BoxGeometry(1.9, 0.18, len + 0.6);
  const ramp = new THREE.Mesh(geo, MAT.steel);
  ramp.castShadow = true; ramp.receiveShadow = true;
  const angle = Math.atan2(topY, len);
  ramp.rotation.x = -angle; // rises toward +z (the train)
  ramp.position.set(LANES[lane], topY / 2, z + len / 2);
  const g = new THREE.Group(); g.add(ramp);
  [-0.8, 0.8].forEach((x) => {
    const rail = box(0.08, 0.08, len, MAT.barrier, LANES[lane] + x, topY / 2 + 0.45, z + len / 2);
    rail.rotation.x = -angle; g.add(rail);
  });
  scene.add(g);
  return { group: g, type: 'ramp', lane, z0: z, z1: z + len, topY, passed: true, decorative: true };
}
function makeParkedTrain(lane, z, withRamp) {
  const len = rand(24, 34);
  const train = buildTrain(len, pick([0xffffff, 0xdbeafe, 0xffe4e6, 0xd1fae5]));
  train.position.set(LANES[lane], 0, z + len / 2);
  const o = addObstacle({ group: train, type: 'train', lane, z0: z, z1: z + len, y0: 0, y1: train.userData.topY, topY: train.userData.topY, passed: false });
  if (withRamp) obstacles.push(makeRamp(lane, z - 5.5, train.userData.topY));
  return o;
}
function makeOncomingTrain(lane, z) {
  const len = 30;
  const train = buildTrain(len, 0xffffff);
  train.position.set(LANES[lane], 0, z + len / 2);
  const o = addObstacle({ group: train, type: 'oncoming', lane, z0: z, z1: z + len, y0: 0, y1: train.userData.topY, topY: train.userData.topY, passed: false, vel: -13, warned: false });
  return o;
}
function spawnCoins(lane, z, n, y, arc) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(coinGeo, MAT.coin);
    m.rotation.x = Math.PI / 2; m.castShadow = false;
    const yy = (y || 0.85) + (arc ? Math.sin((i / Math.max(1, n - 1)) * Math.PI) * 1.15 : 0);
    m.position.set(LANES[lane], yy, z + i * 1.7);
    scene.add(m);
    coinsArr.push({ mesh: m, lane, z: m.position.z, y: yy, taken: false, vx: 0, vy: 0, vz: 0 });
  }
}
const POWER_TYPES = [
  { id: 'magnet', letter: 'M', color: '#db2777', name: 'Coin Magnet' },
  { id: 'shield', letter: 'S', color: '#0284c7', name: 'Shield' },
  { id: 'double', letter: '2×', color: '#d97706', name: '2× Score' },
  { id: 'sneakers', letter: 'J', color: '#059669', name: 'Super Sneakers' },
];
function spawnPower(lane, z) {
  const type = pick(POWER_TYPES);
  const g = new THREE.Group();
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(type.color), emissive: new THREE.Color(type.color), emissiveIntensity: 0.9, roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.92 }));
  orb.castShadow = true; g.add(orb);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.05, 10, 28),
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xcc8800, emissiveIntensity: 0.7, metalness: 0.9, roughness: 0.25 }));
  g.add(ring);
  g.add(iconSprite(type.letter, type.color));
  g.add(glowSprite(new THREE.Color(type.color).getHex(), 2.4, 0.7));
  g.position.set(LANES[lane], 1.15, z);
  scene.add(g);
  powers.push({ group: g, ring, type, lane, z, taken: false });
}

/* Spawn patterns — always leave a survivable path. */
function spawnPattern(z) {
  const lanes = [0, 1, 2];
  const free = pick(lanes);
  const others = lanes.filter((l) => l !== free);
  const roll = Math.random();
  const diff = clamp(G.distance / 2200, 0, 1);
  if (roll < 0.16 && G.distance > 160) {
    // parked train + ramp in one lane, jump/slide obstacles elsewhere
    const tl = pick(lanes);
    const o = makeParkedTrain(tl, z + 6, true);
    spawnCoins(tl, z + 9, 8, o.topY + 0.85, false);
    others.filter((l) => l !== tl).forEach((l) => { if (Math.random() < 0.8) (Math.random() < 0.5 ? makeBarrier : makeSign)(l, z + rand(2, 10)); });
    if (Math.random() < 0.7) spawnCoins(free === tl ? others[0] : free, z, 6, 0.85, false);
    return 46 + diff * 6;
  }
  if (roll < 0.30 && G.distance > 260) {
    // oncoming train — keep other lanes clear nearby, coins reward the brave lane next to it
    const tl = pick(lanes);
    makeOncomingTrain(tl, z + 95);
    const rewardLane = tl === 1 ? pick([0, 2]) : 1;
    spawnCoins(rewardLane, z + 6, 7, 0.85, false);
    return 58; // keep the track clear while the oncoming train passes
  }
  if (roll < 0.48) {
    others.forEach((l) => makeBarrier(l, z));
    spawnCoins(free, z - 3, 6, 0.85, false);
    if (Math.random() < 0.6) spawnCoins(pick(others), z - 4.2, 5, 0.8, true);
    return rand(19, 25) - diff * 3;
  }
  if (roll < 0.64) {
    others.forEach((l) => makeSign(l, z));
    spawnCoins(free, z - 3, 6, 0.85, false);
    spawnCoins(pick(others), z - 2, 4, 0.55, false);
    return rand(19, 25) - diff * 3;
  }
  if (roll < 0.80) {
    makeCrates(pick(others), z);
    makeCones(others[1], z + rand(-1, 1));
    spawnCoins(free, z - 3, 7, 0.85, false);
    return rand(18, 24) - diff * 3;
  }
  // staggered slalom
  const order = lanes.sort(() => Math.random() - 0.5);
  order.forEach((l, i) => {
    if (i === 2 && Math.random() < 0.5) return;
    pick([makeBarrier, makeCones, makeSign])(l, z + i * 8.5);
  });
  spawnCoins(order[2], z + 12, 6, 0.85, false);
  return 34 - diff * 5;
}
function ensureSpawns() {
  while (nextSpawnZ < G.z + 175) nextSpawnZ += spawnPattern(nextSpawnZ);
  while (nextPowerZ < G.z + 175) { spawnPower(Math.floor(rand(0, 3)), nextPowerZ); nextPowerZ += rand(150, 230); }
}
function cleanupEntities() {
  const behind = G.z - 26;
  obstacles = obstacles.filter((o) => {
    if (o.z1 < behind) { scene.remove(o.group); return false; }
    return true;
  });
  coinsArr = coinsArr.filter((c) => {
    if (c.taken || c.mesh.position.z < behind) { scene.remove(c.mesh); return false; }
    return true;
  });
  powers = powers.filter((p) => {
    if (p.taken || p.z < behind) { scene.remove(p.group); return false; }
    return true;
  });
}

/* ---------------- missions / achievements ---------------- */
const MISSIONS = [
  { id: 'm_coins1', name: 'Coin Collector', desc: 'Collect 250 coins total', stat: 'coins', target: 250, reward: 60 },
  { id: 'm_dist1', name: 'City Sprinter', desc: 'Run 2,000m total', stat: 'distance', target: 2000, reward: 80 },
  { id: 'm_jump', name: 'High Flyer', desc: 'Jump 60 times', stat: 'jumps', target: 60, reward: 50 },
  { id: 'm_slide', name: 'Low Rider', desc: 'Slide 40 times', stat: 'slides', target: 40, reward: 50 },
  { id: 'm_near', name: 'Daredevil', desc: '25 near misses', stat: 'nearMiss', target: 25, reward: 120 },
  { id: 'm_power', name: 'Power Hungry', desc: 'Grab 15 power-ups', stat: 'powerups', target: 15, reward: 100 },
  { id: 'm_coins2', name: 'Coin Tycoon', desc: 'Collect 1,500 coins total', stat: 'coins', target: 1500, reward: 250 },
  { id: 'm_dist2', name: 'Marathon Runner', desc: 'Run 10,000m total', stat: 'distance', target: 10000, reward: 300 },
];
const ACHIEVEMENTS = [
  { id: 'a_first', name: 'First Run', test: () => save.stats.runs >= 1 },
  { id: 'a_score', name: 'Score 10,000', test: () => save.best >= 10000 },
  { id: 'a_rich', name: '500 Coin Bank', test: () => save.bank >= 500 },
  { id: 'a_district', name: 'District Cleared', test: () => G.district >= 1 || save.stats.distance >= 500 },
  { id: 'a_near', name: '10 Near Misses', test: () => save.stats.nearMiss >= 10 },
];
function checkAchievements() {
  ACHIEVEMENTS.forEach((a) => {
    if (!save.achievements.includes(a.id) && a.test()) {
      save.achievements.push(a.id); persist();
      toast('🏅 Achievement unlocked: ' + a.name);
      AudioSys.fanfare();
    }
  });
}

/* ---------------- UI panels ---------------- */
let panelReturn = 'menu';
function show(id) { $(id).classList.remove('hidden'); }
function hide(id) { $(id).classList.add('hidden'); }
function refreshMenu() {
  $('menu-coins').textContent = save.bank;
  $('menu-best').textContent = save.best.toLocaleString();
  const today = new Date().toDateString();
  const daily = $('btn-daily');
  daily.disabled = save.lastDaily === today;
  daily.textContent = save.lastDaily === today ? '🎁 Daily Claimed ✓' : '🎁 Daily Reward +100';
  $('menu-achievements').textContent = '🏅 Achievements: ' + save.achievements.length + ' / ' + ACHIEVEMENTS.length +
    (save.achievements.length ? ' — ' + ACHIEVEMENTS.filter((a) => save.achievements.includes(a.id)).map((a) => a.name).join(' · ') : '');
}
function openPanel(title, html, from) {
  panelReturn = from || 'menu';
  $('panel-title').textContent = title;
  $('panel-body').innerHTML = html;
  hide('menu'); hide('pause'); show('panel-wrap');
}
function closePanel() {
  hide('panel-wrap');
  if (panelReturn === 'pause' && G.state === 'paused') show('pause');
  else if (G.state === 'menu') { show('menu'); refreshMenu(); }
}
function missionsHTML() {
  let html = MISSIONS.map((m) => {
    const cur = Math.min(Math.floor(save.stats[m.stat] || 0), m.target);
    const done = cur >= m.target;
    const claimed = save.missionsClaimed.includes(m.id);
    return `<div class="row-item"><div class="grow"><div class="name">🎯 ${m.name}</div>
      <div class="sub">${m.desc} — ${cur.toLocaleString()} / ${m.target.toLocaleString()}</div>
      <div class="progress"><div style="width:${(cur / m.target) * 100}%"></div></div></div>
      <button class="small-btn" data-claim="${m.id}" ${(!done || claimed) ? 'disabled' : ''}>${claimed ? 'Claimed ✓' : 'Claim 🪙' + m.reward}</button></div>`;
  }).join('');
  html += '<h3 style="margin:18px 0 6px">🏅 Achievements</h3>' + ACHIEVEMENTS.map((a) => {
    const got = save.achievements.includes(a.id);
    return `<div class="row-item"><div class="grow"><div class="name">${got ? '🏅' : '🔒'} ${a.name}</div></div><div>${got ? 'Unlocked' : 'Locked'}</div></div>`;
  }).join('');
  return html;
}
function shopHTML() {
  return `<p class="muted" style="margin-bottom:8px">Your coins: 🪙 <b>${save.bank}</b>. Outfits change your runner's look instantly.</p>` +
    OUTFITS.map((o) => {
      const owned = save.owned.includes(o.id);
      const active = save.outfit === o.id;
      const hex = '#' + o.jacket.toString(16).padStart(6, '0');
      return `<div class="row-item"><div class="swatch" style="background:linear-gradient(135deg,${hex},#${o.cap.toString(16).padStart(6, '0')})"></div>
        <div class="grow"><div class="name">${o.name}</div><div class="sub">${owned ? (active ? 'Equipped' : 'Owned') : '🪙 ' + o.price}</div></div>
        <button class="small-btn ${active ? 'blue' : ''}" data-outfit="${o.id}" ${active ? 'disabled' : ''}>${active ? 'Equipped ✓' : owned ? 'Equip' : 'Buy'}</button></div>`;
    }).join('');
}
function settingsHTML() {
  const s = save.settings;
  return `
  <div class="setting-row"><label>🎵 Music volume</label><input type="range" id="set-music" min="0" max="100" value="${Math.round(s.music * 100)}"></div>
  <div class="setting-row"><label>🔊 Sound effects</label><input type="range" id="set-sfx" min="0" max="100" value="${Math.round(s.sfx * 100)}"></div>
  <div class="setting-row"><label>🎨 Graphics quality</label>
    <select id="set-quality">
      <option value="low" ${s.quality === 'low' ? 'selected' : ''}>Low (fastest)</option>
      <option value="medium" ${s.quality === 'medium' ? 'selected' : ''}>Medium</option>
      <option value="high" ${s.quality === 'high' ? 'selected' : ''}>High (best)</option>
    </select></div>
  <div class="setting-row"><label>📷 Camera shake</label><button class="toggle" id="set-shake">${s.shake ? 'ON' : 'OFF'}</button></div>
  <p class="muted">Low quality turns off shadows and lowers resolution for smooth play on older phones.</p>`;
}
function howtoHTML() {
  return `<div class="keys">
    <span><kbd>◀</kbd> <kbd>▶</kbd> / <kbd>A</kbd> <kbd>D</kbd></span><span>Switch lane (or swipe / tap buttons)</span>
    <span><kbd>▲</kbd> / <kbd>W</kbd> / <kbd>Space</kbd></span><span>Jump over barriers &amp; cones</span>
    <span><kbd>▼</kbd> / <kbd>S</kbd></span><span>Slide under signs</span>
    <span><kbd>P</kbd> / <kbd>Esc</kbd></span><span>Pause</span>
    <span>🪙</span><span>Collect coins — magnet pulls them in</span>
    <span>🛡 ⚡ 🧲 👟</span><span>Shield, 2× score, magnet &amp; super sneakers</span>
    <span>🚆</span><span>Run up ramps onto train roofs for coin lines. Watch for oncoming headlights!</span>
    <span>🏁</span><span>Reach each district goal to clear it and change the time of day &amp; weather</span>
  </div>`;
}
function wirePanel() {
  $('panel-body').querySelectorAll('[data-claim]').forEach((b) => b.onclick = () => {
    const m = MISSIONS.find((x) => x.id === b.dataset.claim);
    if (!m || save.missionsClaimed.includes(m.id)) return;
    save.missionsClaimed.push(m.id); save.bank += m.reward; persist();
    AudioSys.coin(); toast('🎯 Mission complete: +' + m.reward + ' coins');
    openPanel('🎯 Missions', missionsHTML(), panelReturn); wirePanel();
  });
  $('panel-body').querySelectorAll('[data-outfit]').forEach((b) => b.onclick = () => {
    const o = OUTFITS.find((x) => x.id === b.dataset.outfit);
    if (!o) return;
    if (!save.owned.includes(o.id)) {
      if (save.bank < o.price) { toast('Not enough coins — need 🪙' + o.price); return; }
      save.bank -= o.price; save.owned.push(o.id); toast('👕 Unlocked ' + o.name);
    }
    save.outfit = o.id; persist(); applyOutfit(); AudioSys.power();
    openPanel('👕 Shop', shopHTML(), panelReturn); wirePanel();
  });
  const mus = $('set-music'), sfx = $('set-sfx'), qual = $('set-quality'), shake = $('set-shake');
  if (mus) mus.oninput = () => { save.settings.music = mus.value / 100; persist(); AudioSys.init(); AudioSys.applyVolumes(); };
  if (sfx) sfx.oninput = () => { save.settings.sfx = sfx.value / 100; persist(); AudioSys.init(); AudioSys.applyVolumes(); AudioSys.click(); };
  if (qual) qual.onchange = () => { save.settings.quality = qual.value; persist(); applyQuality(); toast('Graphics: ' + qual.value); };
  if (shake) shake.onclick = () => { save.settings.shake = !save.settings.shake; persist(); shake.textContent = save.settings.shake ? 'ON' : 'OFF'; AudioSys.click(); };
}

/* ---------------- run flow ---------------- */
function clearEntities() {
  obstacles.forEach((o) => scene.remove(o.group));
  coinsArr.forEach((c) => scene.remove(c.mesh));
  powers.forEach((p) => scene.remove(p.group));
  debris.forEach((d) => scene.remove(d.mesh));
  obstacles = []; coinsArr = []; powers = []; debris = [];
}
function resetRun() {
  clearEntities();
  Object.assign(G, {
    lane: 1, x: 0, y: 0, vy: 0, z: 0, speed: G.baseSpeed, sliding: 0, grounded: true,
    score: 0, coins: 0, distance: 0, district: 0, districtStart: 0,
    magnet: 0, shield: 0, double: 0, sneakers: 0, invuln: 0, revived: false,
    shake: 0, slowmo: 0, nearMissChain: 0, hintStep: 0, runTime: 0, intro: 0,
    bankedCoins: 0, bankedDistance: 0,
  });
  segments.forEach((s, i) => { s.position.z = i * SEG_LEN; });
  nextSpawnZ = 58; nextPowerZ = 165;
  spawnCoins(1, 26, 6, 0.85, false);
  applyDistrictTheme(0);
  ensureSpawns();
  updateHUD();
}
function startRun() {
  AudioSys.init(); AudioSys.click();
  hide('menu'); hide('gameover'); hide('district-clear'); hide('pause'); hide('panel-wrap');
  resetRun();
  show('hud'); show('touch');
  G.state = 'countdown';
  save.stats.runs++; persist();
  let n = 3;
  const cd = $('countdown'); cd.classList.remove('hidden'); cd.textContent = n;
  AudioSys.tone(440, 0.15, 'triangle', 0.2);
  const iv = setInterval(() => {
    n--;
    if (n > 0) { cd.textContent = n; AudioSys.tone(440, 0.15, 'triangle', 0.2); }
    else if (n === 0) { cd.textContent = 'GO!'; AudioSys.tone(880, 0.3, 'triangle', 0.25); }
    else {
      clearInterval(iv); cd.classList.add('hidden');
      if (G.state === 'countdown') { G.state = 'playing'; Poki.gameplayStart(); showHint(); }
    }
  }, 620);
}
function showHint() {
  if (save.tutorialDone) return;
  const hints = ['◀ ▶  Swipe or arrow keys to switch lane', '▲  Jump the barriers!', '▼  Slide under the signs!'];
  const h = $('hint');
  h.textContent = hints[Math.min(G.hintStep, hints.length - 1)];
  h.classList.remove('hidden');
}
function banner(text, ms) {
  const b = $('banner'); b.textContent = text; b.classList.remove('hidden');
  setTimeout(() => b.classList.add('hidden'), ms || 1800);
}
function pauseGame() {
  if (G.state !== 'playing' && G.state !== 'countdown') return;
  G.state = 'paused'; Poki.gameplayStop();
  $('pause-stats').innerHTML = `Score <b>${Math.floor(G.score).toLocaleString()}</b> · 🪙 <b>${G.coins}</b> · 📏 <b>${Math.floor(G.distance)}m</b>`;
  show('pause'); AudioSys.click();
}
function resumeGame() {
  if (G.state !== 'paused') return;
  hide('pause'); G.state = 'playing'; Poki.gameplayStart(); AudioSys.click();
}
function toMenu() {
  G.state = 'menu'; Poki.gameplayStop();
  hide('hud'); hide('touch'); hide('pause'); hide('gameover'); hide('district-clear'); hide('panel-wrap'); hide('hint');
  clearEntities(); resetRun(); G.state = 'menu';
  show('menu'); refreshMenu(); AudioSys.click();
}
function endRun() {
  G.state = 'gameover'; Poki.gameplayStop();
  const finalScore = Math.floor(G.score);
  const isBest = finalScore > save.best;
  if (isBest) save.best = finalScore;
  const newCoins = G.coins - (G.bankedCoins || 0);
  const newDist = Math.floor(G.distance) - (G.bankedDistance || 0);
  save.bank += newCoins;
  save.stats.coins += newCoins; save.stats.distance += newDist;
  G.bankedCoins = G.coins; G.bankedDistance = Math.floor(G.distance);
  persist(); checkAchievements();
  $('go-stats').innerHTML =
    `Score <b>${finalScore.toLocaleString()}</b><br>🏆 Best <b>${save.best.toLocaleString()}</b><br>` +
    `🪙 Coins <b>${G.coins}</b> &nbsp; 📏 Distance <b>${Math.floor(G.distance)}m</b><br>` +
    `🏙 District <b>${G.district + 1} · ${DISTRICTS[G.district % DISTRICTS.length].name}</b>`;
  $('go-newbest').classList.toggle('hidden', !isBest);
  $('btn-revive-coins').disabled = save.bank < 50 || G.revived;
  $('btn-revive-ad').disabled = G.revived;
  $('btn-revive-ad').textContent = G.revived ? '📺 Revive used' : '📺 Revive — Watch Ad';
  hide('touch'); show('gameover');
}
function districtClear() {
  G.state = 'districtclear'; Poki.gameplayStop();
  const reward = 40 + G.district * 20;
  save.bank += reward; persist();
  AudioSys.fanfare(); checkAchievements();
  const d = DISTRICTS[G.district % DISTRICTS.length];
  const next = DISTRICTS[(G.district + 1) % DISTRICTS.length];
  $('dc-stats').innerHTML =
    `You cleared <b>${d.name}</b>!<br>🎁 Reward <b>🪙 ${reward}</b><br>` +
    `Score <b>${Math.floor(G.score).toLocaleString()}</b> · 📏 <b>${Math.floor(G.distance)}m</b><br>` +
    `Next: <b>${next.name}</b>${next.rain > 0.5 ? ' 🌧' : ''}`;
  hide('touch'); show('district-clear');
  burst(G.x, 2.2, G.z + 2, 90, 0xfbbf24, 3.4, 5);
}
function revive() {
  hide('gameover'); show('touch');
  G.revived = true; G.state = 'playing'; G.invuln = 3; G.speed = Math.max(10, G.speed * 0.7);
  // clear danger right ahead so the revive is fair
  obstacles.forEach((o) => { if (o.z0 > G.z - 2 && o.z0 < G.z + 26 && o.type !== 'ramp') { scene.remove(o.group); o.z1 = -999; o.passed = true; } });
  Poki.gameplayStart();
  banner('✨ REVIVED!', 1200);
  AudioSys.power();
}
function crash() {
  if (G.invuln > 0) return;
  if (G.shield > 0) {
    G.shield = 0; G.invuln = 2.2; G.shake = 0.5;
    burst(G.x, 1.2, G.z, 60, 0x38bdf8, 3, 4);
    toast('🛡 Shield saved you!');
    AudioSys.power();
    obstacles.forEach((o) => { if (o.z0 > G.z - 2 && o.z0 < G.z + 14 && o.type !== 'ramp') { scene.remove(o.group); o.z1 = -999; o.passed = true; } });
    return;
  }
  G.shake = 1.1;
  burst(G.x, 1.1, G.z, 80, 0xff8866, 3.6, 4.5);
  const f = $('flash'); f.style.opacity = 0.55;
  setTimeout(() => { f.style.opacity = 0; }, 90);
  AudioSys.crash();
  if (navigator.vibrate) navigator.vibrate(160);
  endRun();
}

/* ---------------- input ---------------- */
function moveLane(dir) {
  if (G.state !== 'playing') return;
  const nl = clamp(G.lane + dir, 0, 2);
  if (nl !== G.lane) { G.lane = nl; AudioSys.lane(); if (G.hintStep === 0) { G.hintStep = 1; showHint(); } }
}
function jump() {
  if (G.state !== 'playing' || !G.grounded) return;
  G.vy = G.sneakers > 0 ? 12.6 : 9.6;
  G.grounded = false; G.sliding = 0;
  save.stats.jumps++; AudioSys.jump();
  burst(G.x, G.y + 0.1, G.z, 10, 0xcfd8e3, 1.1, 1.2);
  if (G.hintStep === 1) { G.hintStep = 2; showHint(); }
}
function slide() {
  if (G.state !== 'playing') return;
  if (!G.grounded) G.vy = Math.min(G.vy, -15);
  if (G.sliding <= 0) { save.stats.slides++; AudioSys.slide(); }
  G.sliding = 0.78;
  if (G.hintStep >= 2 && !save.tutorialDone) { save.tutorialDone = true; persist(); hide('hint'); }
}
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(k)) e.preventDefault();
  AudioSys.init();
  if (k === 'arrowleft' || k === 'a') moveLane(-1);
  else if (k === 'arrowright' || k === 'd') moveLane(1);
  else if (k === 'arrowup' || k === 'w' || k === ' ') { if (G.state === 'menu') startRun(); else jump(); }
  else if (k === 'arrowdown' || k === 's') slide();
  else if (k === 'p' || k === 'escape') { if (G.state === 'paused') resumeGame(); else pauseGame(); }
  else if (k === 'enter' && G.state === 'menu') startRun();
});
let pointerStart = null;
canvas.addEventListener('pointerdown', (e) => { pointerStart = { x: e.clientX, y: e.clientY, t: performance.now() }; AudioSys.init(); });
canvas.addEventListener('pointerup', (e) => {
  if (!pointerStart) return;
  const dx = e.clientX - pointerStart.x, dy = e.clientY - pointerStart.y;
  pointerStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  if (Math.abs(dx) > Math.abs(dy)) moveLane(dx > 0 ? 1 : -1);
  else if (dy < 0) jump(); else slide();
});
[['t-left', () => moveLane(-1)], ['t-right', () => moveLane(1)], ['t-jump', jump], ['t-slide', slide]].forEach(([id, fn]) => {
  $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); AudioSys.init(); fn(); });
});
document.addEventListener('visibilitychange', () => { if (document.hidden && G.state === 'playing') pauseGame(); });

/* ---------------- HUD ---------------- */
function updateHUD() {
  $('hud-score').textContent = Math.floor(G.score).toLocaleString();
  $('hud-mult').textContent = 'x' + (G.double > 0 ? 2 : 1) + (G.nearMissChain > 1 ? '  🔥 near-miss x' + G.nearMissChain : '');
  $('hud-coins').textContent = G.coins;
  $('hud-distance').textContent = Math.floor(G.distance);
  const d = DISTRICTS[G.district % DISTRICTS.length];
  $('hud-district').textContent = 'District ' + (G.district + 1) + ' · ' + d.name;
  $('district-fill').style.width = clamp(((G.distance - G.districtStart) / d.goal) * 100, 0, 100) + '%';
  const chips = [];
  if (G.magnet > 0) chips.push('🧲 ' + Math.ceil(G.magnet) + 's');
  if (G.shield > 0) chips.push('🛡 Shield');
  if (G.double > 0) chips.push('⚡ 2× ' + Math.ceil(G.double) + 's');
  if (G.sneakers > 0) chips.push('👟 ' + Math.ceil(G.sneakers) + 's');
  if (G.invuln > 0) chips.push('✨ ' + Math.ceil(G.invuln) + 's');
  $('power-timers').innerHTML = chips.map((c) => `<div class="power-chip">${c}</div>`).join('');
}

/* ---------------- per-frame update ---------------- */
function groundHeightAt() {
  let ground = 0;
  for (const o of obstacles) {
    if (Math.abs(G.x - LANES[o.lane]) > 1.0) continue;
    if (o.type === 'ramp' && G.z >= o.z0 - 0.4 && G.z <= o.z1) {
      ground = Math.max(ground, o.topY * clamp((G.z - o.z0) / (o.z1 - o.z0), 0, 1));
    } else if ((o.type === 'train' || o.type === 'oncoming') && G.z >= o.z0 && G.z <= o.z1 && G.y > o.topY - 0.7) {
      ground = Math.max(ground, o.topY);
    }
  }
  return ground;
}
let hudTimer = 0, dustTimer = 0;
function update(dtRaw) {
  const dt = dtRaw * (G.slowmo > 0 ? 0.45 : 1);
  if (G.slowmo > 0) G.slowmo -= dtRaw;
  updateTheme(dtRaw);
  updateParticles(dtRaw);
  updateRain(dtRaw, G.z);
  const t = performance.now() / 1000;
  signalMats.forEach((m, i) => { m.emissiveIntensity = (Math.floor(t * 1.4) + i) % 2 ? 2.0 : 0.25; });

  if (G.state === 'playing') {
    G.runTime += dt;
    G.speed = Math.min(27, G.baseSpeed + G.distance * 0.0062 + G.district * 0.7);
    const dz = G.speed * dt;
    G.z += dz; G.distance += dz;
    G.score += dz * 2.2 * (G.double > 0 ? 2 : 1);
    ['magnet', 'shield', 'double', 'sneakers', 'invuln'].forEach((k) => { if (G[k] > 0 && k !== 'shield') G[k] -= dt; });
    if (G.sliding > 0) G.sliding -= dt;
    // lane + vertical physics
    const targetX = LANES[G.lane];
    const prevX = G.x;
    G.x = lerp(G.x, targetX, clamp(dt * 11, 0, 1));
    G.lean = clamp((G.x - prevX) * -2.4, -0.55, 0.55);
    const ground = groundHeightAt();
    if (!G.grounded || G.y > ground + 0.02) {
      G.vy -= 26 * dt; G.y += G.vy * dt;
      if (G.y <= ground) {
        const hard = G.vy < -9;
        G.y = ground; G.vy = 0; G.grounded = true; G.squash = hard ? 0.32 : 0.18;
        burst(G.x, G.y + 0.08, G.z, 12, 0xcfd8e3, 1.4, 1.4);
        if (save.settings.shake && hard) G.shake = Math.max(G.shake, 0.22);
      }
    } else { G.y = ground; G.grounded = true; }
    // district goal
    const d = DISTRICTS[G.district % DISTRICTS.length];
    if (G.distance - G.districtStart >= d.goal) districtClear();
    ensureSpawns(); cleanupEntities();
    // obstacles: move oncoming, warn, collide, near-miss
    for (const o of obstacles) {
      if (o.type === 'oncoming') {
        o.group.position.z += o.vel * dt; o.z0 += o.vel * dt; o.z1 += o.vel * dt;
        if (!o.warned && o.z0 - G.z < 85 && o.z0 > G.z) { o.warned = true; AudioSys.horn(); banner('🚆 TRAIN COMING!', 1100); }
      }
      if (o.decorative || o.passed) continue;
      const inZ = G.z > o.z0 - 0.32 && G.z < o.z1 + 0.32;
      const inLane = Math.abs(G.x - LANES[o.lane]) < 0.92;
      if (inZ && inLane && G.state === 'playing') {
        if (o.type === 'barrier' || o.type === 'cones') { if (G.y < o.y1 - 0.18) crash(); }
        else if (o.type === 'sign') { const top = G.y + (G.sliding > 0 ? 0.85 : 1.78); if (top > o.y0 && G.y < o.y1) crash(); }
        else if (o.type === 'crates') {
          if (G.y < 1.45) {
            o.passed = true; scene.remove(o.group);
            for (let i = 0; i < 7; i++) {
              const piece = box(rand(0.25, 0.5), rand(0.25, 0.5), rand(0.25, 0.5), MAT.crate, G.x + rand(-0.5, 0.5), rand(0.4, 1.4), G.z + rand(0, 0.6));
              scene.add(piece);
              debris.push({ mesh: piece, vx: rand(-3.4, 3.4), vy: rand(2.5, 5.5), vz: rand(2, 6), rot: rand(-7, 7), life: 1.1 });
            }
            burst(G.x, 0.9, G.z + 0.4, 26, 0xd9a05b, 2.4, 3.4);
            AudioSys.breakCrate(); G.shake = Math.max(G.shake, 0.3);
            G.score += 15; toast('📦 Smashed! +15');
          }
        }
        else if (o.type === 'train' || o.type === 'oncoming') { if (G.y < o.topY - 0.55) crash(); }
      }
      if (!o.passed && o.z1 < G.z - 0.4) {
        o.passed = true;
        const laneDiff = Math.abs(G.lane - o.lane);
        if (laneDiff === 1 && (o.type === 'train' || o.type === 'oncoming' || o.type === 'barrier' || o.type === 'crates')) {
          G.nearMissChain++;
          const bonus = 25 * G.nearMissChain * (G.double > 0 ? 2 : 1);
          G.score += bonus; save.stats.nearMiss++;
          G.slowmo = 0.16;
          const f = $('flash'); f.style.opacity = 0.16; setTimeout(() => { f.style.opacity = 0; }, 70);
          toast('🔥 Near miss +' + bonus);
          AudioSys.tone(980, 0.14, 'triangle', 0.14, 1400);
        } else if (laneDiff > 1) G.nearMissChain = 0;
      }
    }
    // coins
    for (const c of coinsArr) {
      if (c.taken) continue;
      c.mesh.rotation.y += dt * 5;
      const dx = G.x - c.mesh.position.x, dy = (G.y + 0.95) - c.mesh.position.y, dzz = G.z - c.mesh.position.z;
      const dist2 = dx * dx + dy * dy + dzz * dzz;
      if (G.magnet > 0 && dist2 < 42) {
        c.mesh.position.x += dx * dt * 7; c.mesh.position.y += dy * dt * 7; c.mesh.position.z += dzz * dt * 7;
      }
      if (dist2 < 1.15) {
        c.taken = true; scene.remove(c.mesh);
        G.coins++; G.score += 10 * (G.double > 0 ? 2 : 1);
        burst(c.mesh.position.x, c.mesh.position.y, c.mesh.position.z, 8, 0xffd34d, 1.2, 2);
        AudioSys.coin();
      }
    }
    // power-ups
    for (const p of powers) {
      if (p.taken) continue;
      p.group.rotation.y += dt * 2.6;
      p.ring.rotation.x += dt * 3.4;
      p.group.position.y = 1.15 + Math.sin(t * 3 + p.z) * 0.16;
      if (Math.abs(p.z - G.z) < 0.95 && Math.abs(G.x - LANES[p.lane]) < 1.0 && G.y < 2.2) {
        p.taken = true; scene.remove(p.group);
        save.stats.powerups++;
        if (p.type.id === 'magnet') G.magnet = 9;
        if (p.type.id === 'shield') G.shield = 1;
        if (p.type.id === 'double') G.double = 11;
        if (p.type.id === 'sneakers') G.sneakers = 11;
        toast('✨ ' + p.type.name + '!');
        burst(G.x, G.y + 1.2, G.z, 34, 0xa5f3fc, 2, 3.4);
        AudioSys.power(); checkAchievements();
      }
    }
    dustTimer -= dt;
    if (G.grounded && dustTimer <= 0) { dustTimer = 0.09; burst(G.x, G.y + 0.06, G.z - 0.3, 2, 0xb8c4d4, 0.5, 0.7); }
    hudTimer -= dtRaw;
    if (hudTimer <= 0) { hudTimer = 0.08; updateHUD(); }
  }
  // debris physics
  debris = debris.filter((d) => {
    d.life -= dtRaw; d.vy -= 13 * dtRaw;
    d.mesh.position.x += d.vx * dtRaw; d.mesh.position.y += d.vy * dtRaw; d.mesh.position.z += d.vz * dtRaw;
    d.mesh.rotation.x += d.rot * dtRaw; d.mesh.rotation.y += d.rot * 0.7 * dtRaw;
    if (d.mesh.position.y < 0.2) { d.mesh.position.y = 0.2; d.vy *= -0.35; }
    if (d.life <= 0) { scene.remove(d.mesh); return false; }
    return true;
  });
  // recycle environment, follow with sky/sun
  segments.forEach((s) => { if (s.position.z + SEG_LEN / 2 < G.z - 34) s.position.z += SEG_LEN * SEG_COUNT; });
  sky.position.z = G.z + 40;
  sun.position.set(G.x - 18, 30, G.z - 12);
  sun.target.position.set(G.x, 0, G.z + 18);
  // headlight spotlights -> nearest train fronts ahead
  const fronts = obstacles
    .filter((o) => (o.type === 'oncoming' || o.type === 'train') && o.z0 > G.z - 6 && o.z0 < G.z + 85)
    .sort((a, b) => a.z0 - b.z0).slice(0, 2);
  headSpots.forEach((spot, i) => {
    const o = fronts[i];
    if (!o) { spot.intensity = 0; return; }
    spot.position.set(LANES[o.lane], 1.15, o.z0 - 0.6);
    spot.target.position.set(LANES[o.lane], 0.3, o.z0 - 34);
    spot.intensity = 260 + themeTarget.lamp * 320;
  });
  animateRunner(dtRaw, t);
  updateCamera(dtRaw, t);
  $('speed-lines').style.opacity = G.state === 'playing' ? clamp((G.speed - 17) / 16, 0, 0.85) : 0;
}
function animateRunner(dt, t) {
  const p = runner.parts;
  runner.group.position.set(G.x, G.y, G.z);
  runner.blob.position.set(G.x, groundHeightAt() + 0.03, G.z);
  const blobScale = clamp(1 - G.y * 0.12, 0.45, 1);
  runner.blob.scale.set(blobScale, blobScale, 1);
  runner.blob.material.opacity = 0.32 * blobScale;
  if (G.squash > 0) G.squash -= dt * 2.4;
  const sq = 1 - Math.max(0, G.squash) * 0.55;
  runner.group.scale.set(2 - sq > 1.18 ? 1.18 : 1 + (1 - sq) * 0.6, sq, 1);
  const sliding = G.sliding > 0 && G.grounded;
  if (G.state === 'menu') {
    G.runPhase += dt * 9;
    const s = Math.sin(G.runPhase);
    p.legL.hip.rotation.x = s * 0.85; p.legR.hip.rotation.x = -s * 0.85;
    p.legL.knee.rotation.x = Math.max(0, -s) * 1.25; p.legR.knee.rotation.x = Math.max(0, s) * 1.25;
    p.armL.sh.rotation.x = -s * 0.8; p.armR.sh.rotation.x = s * 0.8;
    p.armL.el.rotation.x = -0.9; p.armR.el.rotation.x = -0.9;
    p.hips.position.y = 0.98 + Math.abs(Math.cos(G.runPhase)) * 0.09;
    p.torso.rotation.x = 0.14;
    runner.group.rotation.y = 0.5;
    return;
  }
  runner.group.rotation.y = G.lean * 0.7;
  runner.group.rotation.z = G.lean;
  if (sliding) {
    p.hips.position.y = 0.42;
    p.torso.rotation.x = -0.95;
    p.legL.hip.rotation.x = 1.35; p.legR.hip.rotation.x = 1.15;
    p.legL.knee.rotation.x = 0.15; p.legR.knee.rotation.x = 0.35;
    p.armL.sh.rotation.x = 0.8; p.armR.sh.rotation.x = 0.8;
    p.armL.el.rotation.x = -0.3; p.armR.el.rotation.x = -0.3;
    if (Math.random() < 0.5) burst(G.x, G.y + 0.12, G.z - 0.4, 2, 0xffcc88, 1.4, 1.2);
  } else if (!G.grounded) {
    p.hips.position.y = 0.98;
    p.torso.rotation.x = G.vy > 0 ? -0.08 : 0.22;
    p.legL.hip.rotation.x = -0.85; p.legL.knee.rotation.x = 1.5;
    p.legR.hip.rotation.x = 0.55; p.legR.knee.rotation.x = 0.5;
    p.armL.sh.rotation.x = -2.5; p.armR.sh.rotation.x = -0.7;
    p.armL.el.rotation.x = -0.4; p.armR.el.rotation.x = -1.1;
  } else {
    G.runPhase += dt * (7 + G.speed * 0.62);
    const s = Math.sin(G.runPhase);
    p.legL.hip.rotation.x = s * 1.0; p.legR.hip.rotation.x = -s * 1.0;
    p.legL.knee.rotation.x = Math.max(0, -s) * 1.5 + 0.12; p.legR.knee.rotation.x = Math.max(0, s) * 1.5 + 0.12;
    p.armL.sh.rotation.x = -s * 0.95; p.armR.sh.rotation.x = s * 0.95;
    p.armL.el.rotation.x = -1.05; p.armR.el.rotation.x = -1.05;
    p.hips.position.y = 0.98 + Math.abs(Math.cos(G.runPhase)) * 0.1;
    p.torso.rotation.x = 0.17 + G.speed * 0.004;
    p.head.rotation.y = G.lean * -0.8;
  }
  runner.group.visible = !(G.invuln > 0 && Math.floor(t * 14) % 2 === 0);
}
function updateCamera(dt, t) {
  if (G.shake > 0) G.shake -= dt * 2.2;
  const shakeAmp = save.settings.shake ? Math.max(0, G.shake) * 0.32 : 0;
  const sx = rand(-shakeAmp, shakeAmp), sy = rand(-shakeAmp, shakeAmp);
  if (G.state === 'menu') {
    G.menuAngle += dt * 0.32;
    const r = 7.6;
    camera.position.set(Math.sin(G.menuAngle) * r, 2.7 + Math.sin(t * 0.6) * 0.35, G.z + Math.cos(G.menuAngle) * r * 0.72 - 2.5);
    camera.lookAt(0, 1.25, G.z + 1.5);
    camera.fov = lerp(camera.fov, 55, dt * 3);
  } else if (G.state === 'countdown') {
    G.intro += dt;
    const k = clamp(G.intro / 1.9, 0, 1);
    const ease = 1 - Math.pow(1 - k, 3);
    camera.position.set(lerp(6.5, G.x * 0.55, ease), lerp(1.4, 4.7, ease), G.z + lerp(7.5, -9.6, ease));
    camera.lookAt(G.x * 0.7, 1.5, G.z + 9);
    camera.fov = lerp(camera.fov, 62, dt * 3);
  } else {
    const targetFov = 62 + clamp((G.speed - 12) * 0.85, 0, 13);
    camera.fov = lerp(camera.fov, targetFov, dt * 2.4);
    camera.position.x = lerp(camera.position.x, G.x * 0.58, clamp(dt * 6, 0, 1)) + sx;
    camera.position.y = lerp(camera.position.y, 4.75 + G.y * 0.38, clamp(dt * 5, 0, 1)) + sy;
    camera.position.z = G.z - 9.7;
    camera.lookAt(G.x * 0.78, 1.45 + G.y * 0.3, G.z + 11);
  }
  camera.updateProjectionMatrix();
}

/* ---------------- buttons ---------------- */
function wireButtons() {
  const click = (id, fn) => $(id).addEventListener('click', () => { AudioSys.init(); fn(); });
  click('btn-play', startRun);
  click('btn-missions', () => { openPanel('🎯 Missions', missionsHTML(), 'menu'); wirePanel(); AudioSys.click(); });
  click('btn-shop', () => { openPanel('👕 Shop', shopHTML(), 'menu'); wirePanel(); AudioSys.click(); });
  click('btn-howto', () => { openPanel('❓ How to Play', howtoHTML(), 'menu'); AudioSys.click(); });
  click('btn-settings', () => { openPanel('⚙️ Settings', settingsHTML(), 'menu'); wirePanel(); AudioSys.click(); });
  click('panel-close', () => { closePanel(); AudioSys.click(); });
  click('btn-daily', () => {
    const today = new Date().toDateString();
    if (save.lastDaily === today) return;
    save.lastDaily = today; save.bank += 100; persist(); refreshMenu();
    toast('🎁 Daily reward: +100 coins'); AudioSys.fanfare(); checkAchievements();
  });
  click('btn-pause', pauseGame);
  click('btn-resume', resumeGame);
  click('btn-restart-pause', () => { hide('pause'); startRun(); });
  click('btn-settings-pause', () => { openPanel('⚙️ Settings', settingsHTML(), 'pause'); wirePanel(); });
  click('btn-quit-pause', toMenu);
  click('btn-restart', async () => { await Poki.commercialBreak(); startRun(); });
  click('btn-quit-go', toMenu);
  click('btn-quit-dc', toMenu);
  click('btn-next-district', () => {
    hide('district-clear'); show('touch');
    G.district++; G.districtStart = G.distance;
    applyDistrictTheme(G.district);
    const d = DISTRICTS[G.district % DISTRICTS.length];
    banner('🏙 ' + d.name + (d.rain > 0.5 ? ' 🌧' : ''), 2000);
    G.state = 'playing'; G.invuln = Math.max(G.invuln, 1.2);
    Poki.gameplayStart(); AudioSys.click();
  });
  click('btn-revive-coins', () => {
    if (save.bank < 50 || G.revived) return;
    save.bank -= 50; persist(); revive();
  });
  click('btn-revive-ad', async () => {
    if (G.revived) return;
    const rewarded = Poki.rewardedBreak();
    if (rewarded) {
      const ok = await rewarded.catch(() => false);
      if (ok) revive(); else toast('Ad not completed — no revive');
      return;
    }
    // No Poki SDK (standalone/GitHub Pages): clearly simulated in-game countdown.
    G.state = 'ad'; hide('gameover'); show('ad-modal');
    let n = 3; $('ad-count').textContent = n; $('ad-fill').style.width = '0%';
    const iv = setInterval(() => {
      n--;
      $('ad-fill').style.width = ((3 - n) / 3 * 100) + '%';
      if (n > 0) $('ad-count').textContent = n;
      else { clearInterval(iv); hide('ad-modal'); revive(); }
    }, 1000);
  });
}

/* ---------------- resize / boot ---------------- */
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 120));

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
async function boot() {
  const steps = [
    ['Painting trains & city…', () => { buildTextures(); buildMaterials(); }],
    ['Laying tracks…', () => { for (let i = 0; i < SEG_COUNT; i++) segments.push(buildSegment(i)); }],
    ['Warming up the runner…', () => { buildRunner(); }],
    ['Tuning lights…', () => { applyDistrictTheme(0); applyQuality(); onResize(); wireButtons(); resetRun(); }],
  ];
  for (let i = 0; i < steps.length; i++) {
    $('load-text').textContent = steps[i][0];
    $('load-fill').style.width = ((i + 1) / steps.length * 100) + '%';
    await nextFrame();
    steps[i][1]();
  }
  await nextFrame();
  hide('loading'); show('menu'); refreshMenu();
  G.state = 'menu';
  Poki.loadingFinished();
  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = clamp((now - last) / 1000, 0.001, 0.05);
    last = now;
    if (G.state !== 'paused' && G.state !== 'ad') update(dt);
    renderer.render(scene, camera);
  });
}
boot().catch((err) => {
  $('load-text').textContent = 'Failed to load: ' + err.message;
  console.error(err);
});
