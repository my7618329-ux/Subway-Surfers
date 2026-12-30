// Neon Metro Runner — an original 3D endless runner.
// All art is procedural (canvas textures + geometry). No copied assets.
import * as THREE from 'three';

/* ---------------- persistence (Poki-safe: incognito may block storage) ---------------- */
const SAVE_KEY = 'neon-metro-runner-v1';
const defaultSave = () => ({
  best: 0, bank: 0, outfit: 'classic', owned: ['classic'],
  settings: { music: 0.55, sfx: 0.8, quality: 'auto', shake: true },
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
  t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace;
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
  TEX.ballast = makeTex(256, 256, (g, w, h) => {
    g.fillStyle = '#3a3f4a'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 1100, ['#565d6b', '#2c3038', '#6b7280', '#454b57', '#7a7f8a'], 3, 11);
    speckle(g, w, h, 300, ['rgba(0,0,0,.35)'], 6, 18);
  }, 6, 10);
  TEX.concrete = makeTex(256, 256, (g, w, h) => {
    g.fillStyle = '#8d929c'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 700, ['#7c818b', '#9aa0aa', '#6f747f', '#a8adb6'], 1, 4);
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
  TEX.building = makeTex(256, 512, (g, w, h) => {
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
renderer.shadowMap.type = THREE.PCFShadowMap;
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
  new THREE.SphereGeometry(320, 18, 10),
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
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -20; sun.shadow.camera.right = 20;
sun.shadow.camera.top = 28; sun.shadow.camera.bottom = -12;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 75;
sun.shadow.bias = -0.0006;
scene.add(sun); scene.add(sun.target);
// One pooled headlight spotlight for the nearest train (beams/glow do the rest — cheaper).
const headSpots = [0].map(() => {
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
const geoCache = new Map();
function cachedGeo(key, make) { let v = geoCache.get(key); if (!v) { v = make(); geoCache.set(key, v); } return v; }
function box(w, h, d, mat, x, y, z, shadow) {
  const m = new THREE.Mesh(cachedGeo('b' + w + ',' + h + ',' + d, () => new THREE.BoxGeometry(w, h, d)), mat);
  m.position.set(x || 0, y || 0, z || 0);
  m.receiveShadow = true; if (shadow === true) m.castShadow = true;
  return m;
}
function cyl(rt, rb, h, mat, x, y, z, seg) {
  const s = seg || 10;
  const m = new THREE.Mesh(cachedGeo('c' + rt + ',' + rb + ',' + h + ',' + s, () => new THREE.CylinderGeometry(rt, rb, h, s)), mat);
  m.position.set(x || 0, y || 0, z || 0); m.receiveShadow = true;
  return m;
}
function glowSprite(color, scale, opacity) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color, transparent: true, opacity: opacity ?? 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.set(scale, scale, 1);
  return s;
}

/* ---------------- environment segments (recycled) ---------------- */
const LANES = [-2.3, 0, 2.3];
const SEG_LEN = 40, SEG_COUNT = 7;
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
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), MAT.lampOn);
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
      const p = new THREE.Mesh(new THREE.CircleGeometry(rand(0.7, 1.5), 12), MAT.puddle);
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
// Original hero "Chhotu Veer": teal kurta-style top, maroon bottom, headband + side tuft.
const OUTFITS = [
  { id: 'classic', name: 'Veer Teal', price: 0, jacket: 0x0d9488, cap: 0xdc2626, shoes: 0x92400e, pants: 0x7f1d2d },
  { id: 'sunset', name: 'Cricket Blue', price: 150, jacket: 0x2563eb, cap: 0xfacc15, shoes: 0x78350f, pants: 0x1e3a5f },
  { id: 'violet', name: 'Violet Volt', price: 300, jacket: 0x7c3aed, cap: 0x22d3ee, shoes: 0x92400e, pants: 0x312e81 },
  { id: 'gold', name: 'Festival Green', price: 600, jacket: 0x16a34a, cap: 0xf59e0b, shoes: 0x78350f, pants: 0x713f12 },
  { id: 'mint', name: 'Mint Fresh', price: 450, jacket: 0x10b981, cap: 0xf8fafc, shoes: 0x065f46, pants: 0x134e4a },
];
const runner = { group: new THREE.Group(), parts: {}, mats: {} };
const officer = { group: new THREE.Group(), parts: {} };
function limb(matTop, matBot, matEnd, upperLen, lowerLen, r) {
  const joint = new THREE.Group();
  joint.add(cyl(r, r * 0.85, upperLen, matTop, 0, -upperLen / 2, 0));
  const mid = new THREE.Group(); mid.position.y = -upperLen; joint.add(mid);
  mid.add(cyl(r * 0.8, r * 0.68, lowerLen, matBot, 0, -lowerLen / 2, 0));
  return { joint, mid };
}
function buildRunner() {
  // Chhotu Veer — original small, strong, cheerful desi kid hero.
  const g = runner.group;
  const skin = new THREE.MeshStandardMaterial({ color: 0xc97e4e, roughness: 0.62 });
  runner.mats.jacket = new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.6 });   // teal kurta top
  runner.mats.cap = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 });     // headband
  runner.mats.shoes = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.7 });    // sandals
  runner.mats.pants = new THREE.MeshStandardMaterial({ color: 0x7f1d2d, roughness: 0.75 });   // maroon bottom
  const hair = new THREE.MeshStandardMaterial({ color: 0x1c1410, roughness: 0.85 });
  const hips = new THREE.Group(); hips.position.y = 0.86; g.add(hips); runner.parts.hips = hips;
  // maroon dhoti-style bottom (flared cone-ish cylinder)
  const bottom = cyl(0.30, 0.42, 0.42, runner.mats.pants, 0, -0.12, 0, 12); hips.add(bottom);
  const torso = new THREE.Group(); torso.position.y = 0.10; hips.add(torso); runner.parts.torso = torso;
  const chest = cyl(0.30, 0.36, 0.58, runner.mats.jacket, 0, 0.30, 0, 12); chest.scale.z = 0.78; torso.add(chest); // round belly
  torso.add(box(0.09, 0.44, 0.03, MAT.coneWhite, 0, 0.32, 0.26, false)); // kurta placket
  torso.add(cyl(0.37, 0.37, 0.09, runner.mats.cap, 0, 0.03, 0, 12));     // waist sash
  const headG = new THREE.Group(); headG.position.y = 0.72; torso.add(headG); runner.parts.head = headG;
  const head = new THREE.Mesh(cachedGeo('head', () => new THREE.SphereGeometry(0.27, 16, 12)), skin);
  head.position.y = 0.15; head.scale.set(1, 0.96, 0.94); headG.add(head);
  // hair cap + side tuft (distinct from any existing character)
  const hairCap = new THREE.Mesh(cachedGeo('haircap', () => new THREE.SphereGeometry(0.285, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48)), hair);
  hairCap.position.y = 0.20; hairCap.rotation.x = -0.18; headG.add(hairCap);
  const tuft = new THREE.Mesh(cachedGeo('tuft', () => new THREE.ConeGeometry(0.09, 0.30, 8)), hair);
  tuft.position.set(0.20, 0.48, 0.02); tuft.rotation.z = -0.55; headG.add(tuft);
  // red headband with knot
  const band = cyl(0.285, 0.285, 0.11, runner.mats.cap, 0, 0.30, 0, 16); band.scale.z = 0.94; headG.add(band);
  headG.add(box(0.10, 0.20, 0.04, runner.mats.cap, -0.29, 0.18, -0.05));
  // big expressive eyes + brows + smile + cheeks
  const eyeW = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 });
  const eyeB = new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.25 });
  [-1, 1].forEach((s) => {
    const ew = new THREE.Mesh(cachedGeo('eye', () => new THREE.SphereGeometry(0.062, 10, 8)), eyeW);
    ew.position.set(s * 0.105, 0.17, 0.235); ew.scale.z = 0.55; headG.add(ew);
    const eb = new THREE.Mesh(cachedGeo('pupil', () => new THREE.SphereGeometry(0.032, 8, 6)), eyeB);
    eb.position.set(s * 0.105, 0.17, 0.285); headG.add(eb);
    const brow = box(0.11, 0.025, 0.02, hair, s * 0.105, 0.27, 0.26, false); brow.rotation.z = s * -0.18; headG.add(brow);
    const cheek = new THREE.Mesh(cachedGeo('cheek', () => new THREE.CircleGeometry(0.045, 10)),
      new THREE.MeshBasicMaterial({ color: 0xf08a6b, transparent: true, opacity: 0.75 }));
    cheek.position.set(s * 0.17, 0.05, 0.235); headG.add(cheek);
  });
  const smile = new THREE.Mesh(cachedGeo('smile', () => new THREE.TorusGeometry(0.075, 0.016, 6, 12, Math.PI)), eyeB);
  smile.position.set(0, 0.045, 0.25); smile.rotation.z = Math.PI; headG.add(smile);
  const mkArm = (side) => {
    const a = limb(runner.mats.jacket, skin, skin, 0.30, 0.28, 0.095);
    a.joint.position.set(side * 0.34, 0.52, 0); torso.add(a.joint);
    const hand = new THREE.Mesh(cachedGeo('hand', () => new THREE.SphereGeometry(0.085, 10, 8)), skin);
    hand.position.y = -0.32; a.mid.add(hand);
    return { sh: a.joint, el: a.mid };
  };
  const mkLeg = (side) => {
    const l = limb(skin, skin, skin, 0.36, 0.34, 0.115);
    l.joint.position.set(side * 0.16, -0.22, 0); hips.add(l.joint);
    const sandal = box(0.17, 0.06, 0.34, runner.mats.shoes, 0, -0.37, 0.07); l.mid.add(sandal);
    l.mid.add(box(0.17, 0.035, 0.07, runner.mats.cap, 0, -0.33, 0.10, false));
    return { hip: l.joint, knee: l.mid };
  };
  runner.parts.armL = mkArm(-1); runner.parts.armR = mkArm(1);
  runner.parts.legL = mkLeg(-1); runner.parts.legR = mkLeg(1);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  const shadowBlob = new THREE.Mesh(cachedGeo('blob', () => new THREE.CircleGeometry(0.42, 14)),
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
function buildOfficer() {
  // Generic original police officer: khaki shirt, navy trousers, cap, moustache, belt. No insignia.
  const g = officer.group;
  const skin = new THREE.MeshStandardMaterial({ color: 0xa86a3f, roughness: 0.65 });
  const khaki = new THREE.MeshStandardMaterial({ color: 0xb8a06a, roughness: 0.75 });
  const navy = new THREE.MeshStandardMaterial({ color: 0x1e2a4a, roughness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1410, roughness: 0.85 });
  const hips = new THREE.Group(); hips.position.y = 1.02; g.add(hips); officer.parts.hips = hips;
  const torso = new THREE.Group(); torso.position.y = 0.06; hips.add(torso); officer.parts.torso = torso;
  const chest = cyl(0.27, 0.33, 0.66, khaki, 0, 0.36, 0, 12); chest.scale.z = 0.75; torso.add(chest);
  torso.add(cyl(0.34, 0.34, 0.11, dark, 0, 0.02, 0, 12));                       // belt
  torso.add(box(0.13, 0.09, 0.03, MAT.barrier, 0, 0.02, 0.26, false));           // buckle
  torso.add(box(0.07, 0.5, 0.02, navy, 0, 0.38, 0.24, false));                   // placket
  [-1, 1].forEach((s) => torso.add(box(0.16, 0.05, 0.24, khaki, s * 0.30, 0.66, 0))); // epaulettes
  const badge = cyl(0.055, 0.055, 0.02, MAT.barrier, -0.15, 0.52, 0.24, 10); badge.rotation.x = Math.PI / 2; torso.add(badge);
  const headG = new THREE.Group(); headG.position.y = 0.82; torso.add(headG); officer.parts.head = headG;
  const head = new THREE.Mesh(cachedGeo('ohead', () => new THREE.SphereGeometry(0.235, 16, 12)), skin);
  head.position.y = 0.14; headG.add(head);
  const capTop = cyl(0.20, 0.25, 0.17, navy, 0, 0.36, 0, 14); headG.add(capTop);
  headG.add(box(0.34, 0.04, 0.30, navy, 0, 0.28, 0.28));                          // cap brim
  headG.add(cyl(0.255, 0.255, 0.06, MAT.redLamp, 0, 0.29, 0, 14));                // cap band
  const eyeB = new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.3 });
  [-1, 1].forEach((s) => {
    const eb = new THREE.Mesh(cachedGeo('oeye', () => new THREE.SphereGeometry(0.028, 8, 6)), eyeB);
    eb.position.set(s * 0.085, 0.17, 0.215); headG.add(eb);
    const brow = box(0.10, 0.028, 0.02, dark, s * 0.085, 0.235, 0.22, false); brow.rotation.z = s * 0.25; headG.add(brow);
  });
  const mo = new THREE.Mesh(cachedGeo('mo', () => new THREE.TorusGeometry(0.085, 0.032, 6, 12, Math.PI)), dark);
  mo.position.set(0, 0.055, 0.205); mo.rotation.z = Math.PI; mo.scale.y = 0.75; headG.add(mo); // moustache
  const mkArm = (side) => {
    const a = limb(khaki, skin, skin, 0.36, 0.34, 0.09);
    a.joint.position.set(side * 0.33, 0.62, 0); torso.add(a.joint);
    const hand = new THREE.Mesh(cachedGeo('hand', () => new THREE.SphereGeometry(0.085, 10, 8)), skin);
    hand.position.y = -0.38; a.mid.add(hand);
    return { sh: a.joint, el: a.mid };
  };
  const mkLeg = (side) => {
    const l = limb(navy, navy, navy, 0.48, 0.46, 0.115);
    l.joint.position.set(side * 0.16, -0.04, 0); hips.add(l.joint);
    l.mid.add(box(0.17, 0.09, 0.36, dark, 0, -0.50, 0.07));
    return { hip: l.joint, knee: l.mid };
  };
  officer.parts.armL = mkArm(-1); officer.parts.armR = mkArm(1);
  officer.parts.legL = mkLeg(-1); officer.parts.legR = mkLeg(1);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  const blob = new THREE.Mesh(cachedGeo('blob', () => new THREE.CircleGeometry(0.42, 14)),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.30, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02;
  officer.blob = blob; scene.add(blob);
  scene.add(g);
}
function poseIdle(parts, t, isOfficer) {
  const br = Math.sin(t * 2.2) * 0.03;
  parts.hips.position.y = (isOfficer ? 1.02 : 0.86) + br;
  parts.torso.rotation.x = 0.03;
  if (isOfficer) {
    // impatient: foot tapping, one hand on hip, other pointing/wagging
    parts.legR.hip.rotation.x = -0.12 + Math.max(0, Math.sin(t * 7)) * 0.22;
    parts.legR.knee.rotation.x = Math.max(0, Math.sin(t * 7 + 0.6)) * 0.5;
    parts.legL.hip.rotation.x = 0.06; parts.legL.knee.rotation.x = 0.05;
    parts.armL.sh.rotation.z = 0.85; parts.armL.sh.rotation.x = 0.15; parts.armL.el.rotation.x = -1.9;
    parts.armR.sh.rotation.z = -0.25; parts.armR.sh.rotation.x = -1.15 + Math.sin(t * 3.4) * 0.14; parts.armR.el.rotation.x = -0.25;
    parts.head.rotation.y = Math.sin(t * 0.9) * 0.16;
  } else {
    // cheerful bounce + wave
    parts.hips.position.y += Math.abs(Math.sin(t * 3.6)) * 0.07;
    parts.legL.hip.rotation.x = Math.sin(t * 3.6) * 0.18; parts.legR.hip.rotation.x = -Math.sin(t * 3.6) * 0.18;
    parts.legL.knee.rotation.x = 0.18; parts.legR.knee.rotation.x = 0.18;
    parts.armR.sh.rotation.z = -2.5 + Math.sin(t * 7) * 0.35; parts.armR.sh.rotation.x = 0; parts.armR.el.rotation.x = -0.3;
    parts.armL.sh.rotation.z = 0.35; parts.armL.sh.rotation.x = Math.sin(t * 3.6) * 0.3; parts.armL.el.rotation.x = -0.6;
    parts.head.rotation.z = Math.sin(t * 1.8) * 0.08;
  }
}
function poseRun(parts, phase, amp, hipsY) {
  const s = Math.sin(phase);
  parts.legL.hip.rotation.x = s * amp; parts.legR.hip.rotation.x = -s * amp;
  parts.legL.knee.rotation.x = Math.max(0, -s) * amp * 1.45 + 0.12;
  parts.legR.knee.rotation.x = Math.max(0, s) * amp * 1.45 + 0.12;
  parts.armL.sh.rotation.x = -s * amp * 0.95; parts.armR.sh.rotation.x = s * amp * 0.95;
  parts.armL.sh.rotation.z = 0.12; parts.armR.sh.rotation.z = -0.12;
  parts.armL.el.rotation.x = -1.05; parts.armR.el.rotation.x = -1.05;
  parts.hips.position.y = hipsY + Math.abs(Math.cos(phase)) * 0.1;
  parts.torso.rotation.x = 0.17;
  parts.head.rotation.z = 0; parts.head.rotation.y = 0;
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
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.55, 15, 12, 1, true), MAT.beam);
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
const P_COUNT = 380;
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
const R_COUNT = 850;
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
  if (Math.abs((updateTheme._lamp ?? -1) - themeTarget.lamp) > 0.02) { updateTheme._lamp = themeTarget.lamp; lampGlows.forEach((gl) => { gl.material.opacity = 0.5 * themeTarget.lamp; }); }
  MAT.beam.opacity = 0.07 + themeTarget.lamp * 0.11;
}

/* ---------------- game state ---------------- */
const G = {
  state: 'loading', // menu | playing | caught | paused | gameover | districtclear | ad
  lane: 1, x: 0, y: 0, vy: 0, z: 0, speed: 0, baseSpeed: 11,
  sliding: 0, grounded: true, runPhase: 0, squash: 0, lean: 0,
  score: 0, coins: 0, distance: 0, district: 0, districtStart: 0,
  magnet: 0, shield: 0, double: 0, sneakers: 0, invuln: 0,
  revived: false, shake: 0, slowmo: 0, menuAngle: 0, intro: 0, chase: 0, catchT: 0, officerPhase: 0, buffered: null, bufferedAt: 0,
  nearMissChain: 0, hintStep: 0, runTime: 0,
};
let obstacles = [], coinsArr = [], powers = [], debris = [];
let nextSpawnZ = 55, nextPowerZ = 150;
const coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.09, 16);

let renderScale = 1; // auto-scaler multiplier (drops if FPS is low)
function qualityFactor() { const q = save.settings.quality; return q === 'low' ? 0.35 : q === 'high' ? 1 : 0.65; }
function applyQuality() {
  const q = save.settings.quality; // 'auto' starts at medium and scales down if needed
  const dpr = window.devicePixelRatio || 1;
  const cap = q === 'low' ? 1 : q === 'high' ? 1.75 : 1.3;
  renderer.setPixelRatio(Math.max(0.55, Math.min(dpr, cap) * renderScale));
  const shadows = q !== 'low' && renderScale > 0.62;
  if (renderer.shadowMap.enabled !== shadows) {
    renderer.shadowMap.enabled = shadows;
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }
  sun.castShadow = shadows;
  const sm = q === 'high' ? 1536 : 1024;
  if (sun.shadow.mapSize.x !== sm) {
    sun.shadow.mapSize.set(sm, sm);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  onResize();
}
let fpsAcc = 0, fpsFrames = 0, fpsTimer = 0;
function autoScale(dt) {
  if (save.settings.quality === 'low') return;
  fpsAcc += dt; fpsFrames++; fpsTimer += dt;
  if (fpsTimer < 2) return;
  const fps = fpsFrames / Math.max(0.001, fpsAcc);
  fpsAcc = 0; fpsFrames = 0; fpsTimer = 0;
  if (fps < 45 && renderScale > 0.55) { renderScale = Math.max(0.55, renderScale - 0.15); applyQuality(); }
  else if (fps > 58 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.1); applyQuality(); }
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
  const c1 = box(1.05, 1.05, 1.05, MAT.crate, -0.28, 0.53, 0, true); c1.rotation.y = 0.12; g.add(c1);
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
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 10),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(type.color), emissive: new THREE.Color(type.color), emissiveIntensity: 0.9, roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.92 }));
  orb.castShadow = true; g.add(orb);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.05, 8, 18),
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
  while (nextSpawnZ < G.z + 155) nextSpawnZ += spawnPattern(nextSpawnZ);
  while (nextPowerZ < G.z + 155) { spawnPower(Math.floor(rand(0, 3)), nextPowerZ); nextPowerZ += rand(150, 230); }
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
      <option value="auto" ${s.quality === 'auto' ? 'selected' : ''}>Auto (smooth)</option>
      <option value="low" ${s.quality === 'low' ? 'selected' : ''}>Low (fastest)</option>
      <option value="medium" ${s.quality === 'medium' ? 'selected' : ''}>Medium</option>
      <option value="high" ${s.quality === 'high' ? 'selected' : ''}>High (best)</option>
    </select></div>
  <div class="setting-row"><label>📷 Camera shake</label><button class="toggle" id="set-shake">${s.shake ? 'ON' : 'OFF'}</button></div>
  <p class="muted">Auto quality keeps the game smooth by lowering resolution if your phone slows down.</p>`;
}
function howtoHTML() {
  return `<div class="keys">
    <span>👆 Tap</span><span>Tap anywhere to play — Chhotu Veer runs, the officer chases!</span>
    <span>👉 Swipe ◀ ▶</span><span>Swipe left / right on the screen to switch lane</span>
    <span>👆 Swipe ▲</span><span>Swipe up to jump over barriers &amp; cones</span>
    <span>👇 Swipe ▼</span><span>Swipe down to slide under signs</span>
    <span><kbd>◀</kbd><kbd>▶</kbd><kbd>▲</kbd><kbd>▼</kbd></span><span>Desktop: arrow keys / WASD / mouse drag also work</span>
    <span>👮</span><span>Crash and the officer will catch Veer — revive to escape!</span>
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
    bankedCoins: 0, bankedDistance: 0, chase: 0, catchT: 0, buffered: null,
  });
  runner.group.rotation.set(0, 0, 0);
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
  show('hud');
  // Tap-to-play: Veer sprints immediately, officer chases then falls behind.
  G.state = 'playing'; G.chase = 2.6; G.intro = 0; G.turnT = 0.38;
  officer.group.position.set(0.45, 0, G.z - 2.3); officer.group.rotation.set(0, Math.PI - 0.22, 0);
  officer.group.visible = true; officer.blob.visible = true;
  save.stats.runs++; persist();
  Poki.gameplayStart(); showHint();
  camera.position.set(0, 4.4, G.z - 9.7);
  banner('🏃 Bhaago, Veer!', 1100);
}
function showHint() {
  if (save.tutorialDone) return;
  const hints = ['👉 Swipe left / right to switch lane', '👆 Swipe up to jump!', '👇 Swipe down to slide!'];
  const h = $('hint');
  h.textContent = hints[Math.min(G.hintStep, hints.length - 1)];
  h.classList.remove('hidden');
}
function banner(text, ms) {
  const b = $('banner'); b.textContent = text; b.classList.remove('hidden');
  setTimeout(() => b.classList.add('hidden'), ms || 1800);
}
function pauseGame() {
  if (G.state !== 'playing') return;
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
  hide('hud'); hide('pause'); hide('gameover'); hide('district-clear'); hide('panel-wrap'); hide('hint');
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
  show('gameover');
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
  officer.group.visible = false; officer.blob.visible = false; show('district-clear');
  burst(G.x, 2.2, G.z + 2, 90, 0xfbbf24, 3.4, 5);
}
function revive() {
  hide('gameover');
  officer.group.visible = false; officer.blob.visible = false; // Veer escapes!
  runner.group.rotation.set(0, 0, 0);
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
  burst(G.x, 1.1, G.z, 60, 0xff8866, 3.6, 4.5);
  const f = $('flash'); f.style.opacity = 0.55;
  setTimeout(() => { f.style.opacity = 0; }, 90);
  AudioSys.crash();
  if (navigator.vibrate) navigator.vibrate(160);
  // Officer rushes in and catches Veer, then the game-over panel appears.
  G.state = 'caught'; G.catchT = 0; Poki.gameplayStop();
  officer.group.visible = true; officer.blob.visible = true;
  officer.group.position.set(G.x + 0.4, 0, G.z - 4.2);
  officer.group.rotation.set(0, 0, 0);
}

/* ---------------- input: screen swipe only (+ keyboard/mouse on desktop) ---------------- */
function queueAction(fn) { G.buffered = fn; G.bufferedAt = performance.now(); }
function moveLane(dir) {
  if (G.state !== 'playing') return;
  const nl = clamp(G.lane + dir, 0, 2);
  if (nl !== G.lane) { G.lane = nl; AudioSys.lane(); if (G.hintStep === 0) { G.hintStep = 1; showHint(); } }
}
function doJump() {
  G.vy = G.sneakers > 0 ? 12.6 : 9.6;
  G.grounded = false; G.sliding = 0;
  save.stats.jumps++; AudioSys.jump();
  burst(G.x, G.y + 0.1, G.z, 8, 0xcfd8e3, 1.1, 1.2);
  if (G.hintStep === 1) { G.hintStep = 2; showHint(); }
}
function jump() {
  if (G.state !== 'playing') return;
  if (G.grounded) doJump(); else queueAction(doJump); // buffered: fires on landing
}
function slide() {
  if (G.state !== 'playing') return;
  if (!G.grounded) G.vy = Math.min(G.vy, -16);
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
// Swipe anywhere on the screen; triggers the moment the threshold is crossed,
// and re-arms so one long drag can chain multiple moves. No on-screen buttons.
let swipeStart = null;
document.addEventListener('pointerdown', (e) => {
  AudioSys.init();
  if (e.target.closest('button, .panel, select, input')) { swipeStart = null; return; }
  swipeStart = { x: e.clientX, y: e.clientY };
});
document.addEventListener('pointermove', (e) => {
  if (!swipeStart || G.state !== 'playing') return;
  const dx = e.clientX - swipeStart.x, dy = e.clientY - swipeStart.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
  if (Math.abs(dx) > Math.abs(dy)) moveLane(dx > 0 ? 1 : -1);
  else if (dy < 0) jump(); else slide();
  swipeStart = { x: e.clientX, y: e.clientY };
});
document.addEventListener('pointerup', () => { swipeStart = null; });
document.addEventListener('pointercancel', () => { swipeStart = null; });
// Tap anywhere on the menu (except buttons) to play.
$('menu').addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (G.state === 'menu') startRun();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && G.state === 'playing') pauseGame(); });

/* ---------------- HUD ---------------- */
let hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
function updateHUD() {
  setText('hud-score', Math.floor(G.score).toLocaleString());
  setText('hud-mult', 'x' + (G.double > 0 ? 2 : 1) + (G.nearMissChain > 1 ? '  🔥 near-miss x' + G.nearMissChain : ''));
  setText('hud-coins', String(G.coins));
  setText('hud-distance', String(Math.floor(G.distance)));
  const d = DISTRICTS[G.district % DISTRICTS.length];
  setText('hud-district', 'District ' + (G.district + 1) + ' · ' + d.name);
  $('district-fill').style.width = clamp(((G.distance - G.districtStart) / d.goal) * 100, 0, 100) + '%';
  const chips = [];
  if (G.magnet > 0) chips.push('🧲 ' + Math.ceil(G.magnet) + 's');
  if (G.shield > 0) chips.push('🛡 Shield');
  if (G.double > 0) chips.push('⚡ 2× ' + Math.ceil(G.double) + 's');
  if (G.sneakers > 0) chips.push('👟 ' + Math.ceil(G.sneakers) + 's');
  if (G.invuln > 0) chips.push('✨ ' + Math.ceil(G.invuln) + 's');
  const chipsHtml = chips.map((c) => `<div class="power-chip">${c}</div>`).join('');
  if (hudCache.chips !== chipsHtml) { hudCache.chips = chipsHtml; $('power-timers').innerHTML = chipsHtml; }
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
  const sigPhase = Math.floor(t * 1.4);
  if (sigPhase !== update._sig) { update._sig = sigPhase; signalMats.forEach((m, i) => { m.emissiveIntensity = (sigPhase + i) % 2 ? 2.0 : 0.25; }); }
  autoScale(dtRaw);

  if (G.state === 'playing') {
    G.runTime += dt;
    G.speed = Math.min(27, G.baseSpeed + G.distance * 0.0062 + G.district * 0.7);
    const dz = G.speed * dt;
    G.z += dz; G.distance += dz;
    G.score += dz * 2.2 * (G.double > 0 ? 2 : 1);
    if (G.magnet > 0) G.magnet -= dt; if (G.double > 0) G.double -= dt;
    if (G.sneakers > 0) G.sneakers -= dt; if (G.invuln > 0) G.invuln -= dt;
    if (G.sliding > 0) G.sliding -= dt;
    // lane + vertical physics
    const targetX = LANES[G.lane];
    const prevX = G.x;
    const step = 17 * dt; // snappy ~0.14s lane switch, frame-rate independent
    G.x += clamp(targetX - G.x, -step, step);
    G.lean = clamp((G.x - prevX) * -2.4, -0.55, 0.55);
    if (G.buffered && performance.now() - G.bufferedAt < 180 && G.grounded) { const fn = G.buffered; G.buffered = null; fn(); }
    else if (G.buffered && performance.now() - G.bufferedAt >= 180) G.buffered = null;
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
    ensureSpawns();
    G._clean = (G._clean || 0) - dt; if (G._clean <= 0) { G._clean = 0.5; cleanupEntities(); }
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
      if (c.taken || c.mesh.position.z > G.z + 55 || c.mesh.position.z < G.z - 8) continue;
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
      if (p.taken || p.z > G.z + 55 || p.z < G.z - 8) continue;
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
    if (G.grounded && dustTimer <= 0) { dustTimer = 0.14; burst(G.x, G.y + 0.06, G.z - 0.3, 2, 0xb8c4d4, 0.5, 0.7); }
    hudTimer -= dtRaw;
    if (hudTimer <= 0) { hudTimer = 0.12; updateHUD(); }
  }
  // debris physics
  if (debris.length) debris = debris.filter((d) => {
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
  let nearest = null;
  for (const o of obstacles) {
    if ((o.type === 'oncoming' || o.type === 'train') && o.z0 > G.z - 6 && o.z0 < G.z + 85 && (!nearest || o.z0 < nearest.z0)) nearest = o;
  }
  const spot = headSpots[0];
  if (!nearest) spot.intensity = 0;
  else {
    spot.position.set(LANES[nearest.lane], 1.15, nearest.z0 - 0.6);
    spot.target.position.set(LANES[nearest.lane], 0.3, nearest.z0 - 34);
    spot.intensity = 260 + themeTarget.lamp * 320;
  }
  if (G.state === 'caught') {
    G.catchT += dtRaw;
    G.speed = Math.max(0, G.speed - 26 * dtRaw);
    G.z += G.speed * dtRaw;
    const op = officer.group.position;
    const tx = G.x + 0.62, tz = G.z - 0.55;
    op.x = lerp(op.x, tx, clamp(dtRaw * 7, 0, 1));
    op.z = lerp(op.z, tz, clamp(dtRaw * 7, 0, 1));
    officer.group.rotation.y = lerp(officer.group.rotation.y, -0.35, clamp(dtRaw * 6, 0, 1));
    G.officerPhase += dtRaw * 13;
    if (G.catchT < 0.55) poseRun(officer.parts, G.officerPhase, 1.0, 1.02);
    else {
      // grab: arm reaches onto Veer's shoulder, Veer stumbles
      poseRun(officer.parts, G.officerPhase, 0.25, 1.02);
      officer.parts.armR.sh.rotation.x = -1.25; officer.parts.armR.el.rotation.x = -0.35;
      officer.parts.armL.sh.rotation.x = -0.9;
      if (!G._caughtBanner) { G._caughtBanner = true; banner('👮 Pakda Gaya!', 1000); AudioSys.tone(392, 0.25, 'square', 0.16, 262); }
    }
    officer.blob.position.set(op.x, 0.03, op.z);
    if (G.catchT >= 1.2) { G._caughtBanner = false; endRun(); }
  }
  if (G.state === 'playing' && G.chase > 0) {
    G.chase -= dtRaw;
    const k = clamp(1 - G.chase / 2.6, 0, 1);          // 0 -> 1 over the chase
    const back = 2.3 + k * k * 9;                      // officer falls behind
    const op = officer.group.position;
    op.x = lerp(op.x, G.x + 0.35, clamp(dtRaw * 4, 0, 1));
    op.z = G.z - back; op.y = 0;
    officer.group.rotation.y = lerp(officer.group.rotation.y, 0, clamp(dtRaw * 8, 0, 1));
    G.officerPhase += dtRaw * (13 - k * 3);
    poseRun(officer.parts, G.officerPhase, 1.05, 1.02);
    officer.blob.position.set(op.x, 0.03, op.z);
    if (G.chase <= 0) { officer.group.visible = false; officer.blob.visible = false; }
  }
  animateRunner(dtRaw, t);
  updateCamera(dtRaw, t);
  const sl = G.state === 'playing' ? Math.round(clamp((G.speed - 17) / 16, 0, 0.85) * 20) / 20 : 0;
  if (update._sl !== sl) { update._sl = sl; $('speed-lines').style.opacity = sl; }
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
    // Tap-to-play scene: Veer + officer standing side by side, facing the camera.
    runner.group.position.set(-0.85, 0, G.z + 0.6);
    runner.group.rotation.set(0, Math.PI + 0.18, 0);
    runner.blob.position.set(-0.85, 0.03, G.z + 0.6);
    poseIdle(p, t, false);
    officer.group.visible = true; officer.blob.visible = true;
    officer.group.position.set(0.95, 0, G.z + 0.35);
    officer.group.rotation.set(0, Math.PI - 0.22, 0);
    officer.blob.position.set(0.95, 0.03, G.z + 0.35);
    poseIdle(officer.parts, t, true);
    return;
  }
  if (G.state === 'caught' || G.state === 'gameover') {
    // Veer stumbles and stops, looking back at the officer holding his shoulder.
    runner.group.rotation.y = lerp(runner.group.rotation.y, 0.55, clamp(dt * 6, 0, 1));
    runner.group.rotation.x = lerp(runner.group.rotation.x, 0.28, clamp(dt * 8, 0, 1));
    p.hips.position.y = 0.80;
    p.torso.rotation.x = 0.42;
    p.armL.sh.rotation.x = -2.2; p.armR.sh.rotation.x = -0.6;
    p.armL.el.rotation.x = -0.5; p.armR.el.rotation.x = -1.2;
    p.legL.hip.rotation.x = 0.5; p.legR.hip.rotation.x = -0.35;
    p.legL.knee.rotation.x = 0.7; p.legR.knee.rotation.x = 0.25;
    p.head.rotation.y = 0.7;
    return;
  }
  runner.group.rotation.x = 0;
  if (G.turnT > 0) G.turnT -= dt;
  runner.group.rotation.y = G.lean * 0.7 + (G.turnT > 0 ? Math.PI * (G.turnT / 0.38) : 0);
  runner.group.rotation.z = G.lean;
  if (sliding) {
    p.hips.position.y = 0.38;
    p.torso.rotation.x = -0.95;
    p.legL.hip.rotation.x = 1.35; p.legR.hip.rotation.x = 1.15;
    p.legL.knee.rotation.x = 0.15; p.legR.knee.rotation.x = 0.35;
    p.armL.sh.rotation.x = 0.8; p.armR.sh.rotation.x = 0.8;
    p.armL.el.rotation.x = -0.3; p.armR.el.rotation.x = -0.3;
    if (Math.random() < 0.5) burst(G.x, G.y + 0.12, G.z - 0.4, 2, 0xffcc88, 1.4, 1.2);
  } else if (!G.grounded) {
    p.hips.position.y = 0.86;
    p.torso.rotation.x = G.vy > 0 ? -0.08 : 0.22;
    p.legL.hip.rotation.x = -0.85; p.legL.knee.rotation.x = 1.5;
    p.legR.hip.rotation.x = 0.55; p.legR.knee.rotation.x = 0.5;
    p.armL.sh.rotation.x = -2.5; p.armR.sh.rotation.x = -0.7;
    p.armL.el.rotation.x = -0.4; p.armR.el.rotation.x = -1.1;
  } else {
    G.runPhase += dt * (7 + G.speed * 0.62);
    poseRun(p, G.runPhase, 1.0, 0.86);
    p.torso.rotation.x = 0.17 + G.speed * 0.004;
    p.head.rotation.y = G.lean * -0.8;
  }
  if (G.state === 'playing') p.head.rotation.y = G.lean * -0.8;
  runner.group.visible = !(G.invuln > 0 && Math.floor(t * 14) % 2 === 0);
}
function updateCamera(dt, t) {
  if (G.shake > 0) G.shake -= dt * 2.2;
  const shakeAmp = save.settings.shake ? Math.max(0, G.shake) * 0.32 : 0;
  const sx = rand(-shakeAmp, shakeAmp), sy = rand(-shakeAmp, shakeAmp);
  if (G.state === 'menu') {
    // Front view of Veer + officer standing on the track.
    camera.position.set(Math.sin(t * 0.35) * 0.7, 2.15 + Math.sin(t * 0.6) * 0.12, G.z - 6.4);
    camera.lookAt(0.05, 1.15, G.z + 0.6);
    camera.fov = lerp(camera.fov, 55, dt * 3);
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
    hide('district-clear');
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
    ['Warming up Chhotu Veer…', () => { buildRunner(); buildOfficer(); }],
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
