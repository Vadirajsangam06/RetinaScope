(() => {
'use strict';

const STORAGE_KEY = 'retinascope.bg3d';
const FPS_CAP = 30;
const FRAME_MS = 1000 / FPS_CAP;
const DPR_CAP = 1.5;
const MAX_TILT_RAD = (4 * Math.PI) / 180;
const PARTICLE_COUNT = 100;
const FOV = 3.2;

function parseColor(raw, fallback) {
  const s = (raw || '').trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return fallback;
}

function rgba(rgb, alpha) {
  return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(3) + ')';
}

function readPref() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch (e) {
    return true;
  }
}

function writePref(on) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch (e) {
    /* ignore storage failures */
  }
}

function createCanvas() {
  const canvas = document.createElement('canvas');
  canvas.id = 'bg3d';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  return canvas;
}

function createToggle(initialOn, onToggle) {
  const bar = document.querySelector('.top .bar');
  if (!bar) return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'bg3d-toggle';
  btn.className = 'bg3d-toggle';
  btn.textContent = 'Background';
  btn.setAttribute('aria-pressed', String(initialOn));
  btn.addEventListener('click', onToggle);
  bar.append(btn);
  return btn;
}

function buildSphereEdges() {
  const edges = [];
  const lats = [-60, -40, -20, 0, 20, 40, 60];
  const latSteps = 36;
  for (let i = 0; i < lats.length; i++) {
    const phi = (lats[i] * Math.PI) / 180;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    for (let j = 0; j < latSteps; j++) {
      const t0 = (j / latSteps) * Math.PI * 2;
      const t1 = ((j + 1) / latSteps) * Math.PI * 2;
      edges.push([
        cp * Math.cos(t0), sp, cp * Math.sin(t0),
        cp * Math.cos(t1), sp, cp * Math.sin(t1),
        0
      ]);
    }
  }
  const lonCount = 12;
  const lonSteps = 28;
  for (let i = 0; i < lonCount; i++) {
    const theta = (i / lonCount) * Math.PI * 2;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    for (let j = 0; j < lonSteps; j++) {
      const p0 = -Math.PI / 2 + (j / lonSteps) * Math.PI;
      const p1 = -Math.PI / 2 + ((j + 1) / lonSteps) * Math.PI;
      edges.push([
        Math.cos(p0) * ct, Math.sin(p0), Math.cos(p0) * st,
        Math.cos(p1) * ct, Math.sin(p1), Math.cos(p1) * st,
        0
      ]);
    }
  }
  const ringSteps = 64;
  const ringR = 1.32;
  const ringTilt = (22 * Math.PI) / 180;
  const crt = Math.cos(ringTilt);
  const srt = Math.sin(ringTilt);
  for (let j = 0; j < ringSteps; j++) {
    const t0 = (j / ringSteps) * Math.PI * 2;
    const t1 = ((j + 1) / ringSteps) * Math.PI * 2;
    const x0 = ringR * Math.cos(t0);
    const z0 = ringR * Math.sin(t0);
    const x1 = ringR * Math.cos(t1);
    const z1 = ringR * Math.sin(t1);
    edges.push([
      x0, -z0 * srt, z0 * crt,
      x1, -z1 * srt, z1 * crt,
      1
    ]);
  }
  return edges;
}

function buildParticles(count) {
  const list = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const y = 1 - 2 * t;
    const radAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = golden * i;
    const shell = 1.08 + ((i * 37) % 47) / 100;
    const driftTheta = 0.00018 + ((i % 7) * 0.00003);
    const driftPhi = (((i % 5) - 2) * 0.00006);
    list.push({
      theta: phi,
      phi: Math.asin(y),
      r: shell,
      dTheta: driftTheta,
      dPhi: driftPhi,
      useNavy: i % 3 === 0,
      baseY: radAtY
    });
  }
  return list;
}

function init() {
  if (!document.body || typeof window.matchMedia !== 'function') return;

  const canvas = createCanvas();
  if (!canvas || typeof canvas.getContext !== 'function') return;
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch (e) {
    ctx = null;
  }
  if (!ctx) return;

  const rootStyle = getComputedStyle(document.documentElement);
  const tealRgb = parseColor(rootStyle.getPropertyValue('--color-teal'), [87, 166, 161]);
  const navyRgb = parseColor(rootStyle.getPropertyValue('--color-navy'), [23, 43, 64]);

  // Maximum 12% opacity for lines, 20% for particles across 4 depth bands.
  const LINE_STYLES_TEAL = [rgba(tealRgb, 0.03), rgba(tealRgb, 0.06), rgba(tealRgb, 0.09), rgba(tealRgb, 0.12)];
  const LINE_STYLES_NAVY = [rgba(navyRgb, 0.025), rgba(navyRgb, 0.05), rgba(navyRgb, 0.075), rgba(navyRgb, 0.10)];
  const PARTICLE_STYLES_TEAL = [rgba(tealRgb, 0.06), rgba(tealRgb, 0.10), rgba(tealRgb, 0.15), rgba(tealRgb, 0.20)];
  const PARTICLE_STYLES_NAVY = [rgba(navyRgb, 0.05), rgba(navyRgb, 0.09), rgba(navyRgb, 0.13), rgba(navyRgb, 0.18)];

  const edges = buildSphereEdges();
  const particles = buildParticles(PARTICLE_COUNT);

  const lineBucketsTeal = [[], [], [], []];
  const lineBucketsNavy = [[], [], [], []];
  const ptBucketsTeal = [[], [], [], []];
  const ptBucketsNavy = [[], [], [], []];

  const mqNarrow = window.matchMedia('(max-width: 560px)');
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mqForced = window.matchMedia('(forced-colors: active)');

  let enabled = readPref();
  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let resizeTimer = 0;
  let lastDraw = 0;
  let angleY = 0.35;
  let angleX = 0.28;
  let tiltX = 0;
  let tiltY = 0;
  let targetTiltX = 0;
  let targetTiltY = 0;

  const toggleBtn = createToggle(enabled, () => {
    enabled = !enabled;
    writePref(enabled);
    toggleBtn.setAttribute('aria-pressed', String(enabled));
    syncLifecycle();
  });

  function isActive() {
    return enabled && !mqNarrow.matches && !mqForced.matches;
  }

  function resizeCanvas() {
    width = window.innerWidth || document.documentElement.clientWidth || 0;
    height = window.innerHeight || document.documentElement.clientHeight || 0;
    dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function clearCanvas() {
    ctx.clearRect(0, 0, width, height);
  }

  function project(x, y, z, rx, ry, rz, cx, cy, radius) {
    const cyA = Math.cos(ry);
    const syA = Math.sin(ry);
    const x1 = x * cyA + z * syA;
    const z1 = -x * syA + z * cyA;

    const cxA = Math.cos(rx);
    const sxA = Math.sin(rx);
    const y2 = y * cxA - z1 * sxA;
    const z2 = y * sxA + z1 * cxA;

    const czA = Math.cos(rz);
    const szA = Math.sin(rz);
    const x3 = x1 * czA - y2 * szA;
    const y3 = x1 * szA + y2 * czA;

    const scale = FOV / (FOV - z2);
    return [cx + x3 * radius * scale, cy + y3 * radius * scale, z2, scale];
  }

  function drawFrame(stepParticles) {
    if (!width || !height) return;
    clearCanvas();

    const cx = width * 0.87;
    const cy = height * 0.44;
    const radius = Math.min(width, height) * 0.34;
    const rx = angleX + tiltX;
    const ry = angleY + tiltY;
    const rz = -0.14;

    for (let b = 0; b < 4; b++) {
      lineBucketsTeal[b].length = 0;
      lineBucketsNavy[b].length = 0;
      ptBucketsTeal[b].length = 0;
      ptBucketsNavy[b].length = 0;
    }

    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const p0 = project(e[0], e[1], e[2], rx, ry, rz, cx, cy, radius);
      const p1 = project(e[3], e[4], e[5], rx, ry, rz, cx, cy, radius);
      const zMid = (p0[2] + p1[2]) * 0.5;
      const depth = Math.min(1, Math.max(0, (zMid + 1.35) / 2.7));
      const band = Math.min(3, Math.floor(depth * 4));
      const target = e[6] === 1 ? lineBucketsNavy[band] : lineBucketsTeal[band];
      target.push(p0[0], p0[1], p1[0], p1[1]);
    }

    ctx.lineWidth = 1;
    for (let b = 0; b < 4; b++) {
      const tPts = lineBucketsTeal[b];
      if (tPts.length) {
        ctx.strokeStyle = LINE_STYLES_TEAL[b];
        ctx.beginPath();
        for (let i = 0; i < tPts.length; i += 4) {
          ctx.moveTo(tPts[i], tPts[i + 1]);
          ctx.lineTo(tPts[i + 2], tPts[i + 3]);
        }
        ctx.stroke();
      }
      const nPts = lineBucketsNavy[b];
      if (nPts.length) {
        ctx.strokeStyle = LINE_STYLES_NAVY[b];
        ctx.beginPath();
        for (let i = 0; i < nPts.length; i += 4) {
          ctx.moveTo(nPts[i], nPts[i + 1]);
          ctx.lineTo(nPts[i + 2], nPts[i + 3]);
        }
        ctx.stroke();
      }
    }

    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      if (stepParticles) {
        pt.theta += pt.dTheta;
        pt.phi += pt.dPhi;
        if (pt.phi > 1.35 || pt.phi < -1.35) pt.dPhi = -pt.dPhi;
      }
      const cp = Math.cos(pt.phi);
      const px = pt.r * cp * Math.cos(pt.theta);
      const py = pt.r * Math.sin(pt.phi);
      const pz = pt.r * cp * Math.sin(pt.theta);
      const pr = project(px, py, pz, rx, ry, rz, cx, cy, radius);
      const depth = Math.min(1, Math.max(0, (pr[2] + 1.55) / 3.1));
      const band = Math.min(3, Math.floor(depth * 4));
      const dotR = 1.0 + depth * 1.35;
      const bucket = pt.useNavy ? ptBucketsNavy[band] : ptBucketsTeal[band];
      bucket.push(pr[0], pr[1], dotR);
    }

    for (let b = 0; b < 4; b++) {
      const tDots = ptBucketsTeal[b];
      if (tDots.length) {
        ctx.fillStyle = PARTICLE_STYLES_TEAL[b];
        ctx.beginPath();
        for (let i = 0; i < tDots.length; i += 3) {
          const x = tDots[i], y = tDots[i + 1], r = tDots[i + 2];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      const nDots = ptBucketsNavy[b];
      if (nDots.length) {
        ctx.fillStyle = PARTICLE_STYLES_NAVY[b];
        ctx.beginPath();
        for (let i = 0; i < nDots.length; i += 3) {
          const x = nDots[i], y = nDots[i + 1], r = nDots[i + 2];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (!isActive() || document.hidden || mqReduced.matches) {
      stopLoop();
      return;
    }
    if (now - lastDraw < FRAME_MS - 1) return;
    const dt = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : (1 / FPS_CAP);
    lastDraw = now;

    angleY += 0.09 * dt;
    tiltX += (targetTiltX - tiltX) * 0.08;
    tiltY += (targetTiltY - tiltY) * 0.08;
    drawFrame(true);
  }

  function syncLifecycle() {
    stopLoop();
    if (!isActive()) {
      clearCanvas();
      return;
    }
    if (mqReduced.matches) {
      tiltX = 0;
      tiltY = 0;
      drawFrame(false);
      return;
    }
    if (document.hidden) return;
    lastDraw = 0;
    drawFrame(false);
    rafId = requestAnimationFrame(tick);
  }

  window.addEventListener('pointermove', ev => {
    if (!isActive() || mqReduced.matches || !width || !height) return;
    const nx = (ev.clientX / width - 0.5) * 2;
    const ny = (ev.clientY / height - 0.5) * 2;
    targetTiltY = Math.max(-1, Math.min(1, nx)) * MAX_TILT_RAD;
    targetTiltX = -Math.max(-1, Math.min(1, ny)) * MAX_TILT_RAD;
  }, { passive: true });

  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeCanvas();
      syncLifecycle();
    }, 150);
  });

  document.addEventListener('visibilitychange', syncLifecycle);

  [mqNarrow, mqReduced, mqForced].forEach(mq => {
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', syncLifecycle);
    else if (typeof mq.addListener === 'function') mq.addListener(syncLifecycle);
  });

  resizeCanvas();
  syncLifecycle();
}

init();
})();
