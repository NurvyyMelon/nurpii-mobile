/**
 * Nurpii Living Core Orb — Pure Canvas 2D Renderer
 *
 * Implements the `createNurpiiOrb(canvas)` contract from `contracts.js`:
 *   setState(state) | setAudioLevel(level) | resize() | start() | stop() | destroy()
 *
 * Aesthetic: precision-instrument plasma core with orbiting tick marks,
 * segmented telemetry arcs and harmonic wave layers that react to the
 * active OrbState and live audio level. Transitions between states are
 * spring-interpolated (color, energy, radius, spin, wave amplitude).
 * Respects `prefers-reduced-motion` by rendering a static, loop-free frame.
 */

import { ORB_STATES, THEME_TOKENS } from './contracts.js';

const TAU = Math.PI * 2;

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const lerp = (a, b, t) => a + (b - a) * t;

/* ------------------------------------------------------------------ */
/* Color helpers                                                       */
/* ------------------------------------------------------------------ */

function hexToRgb(hex) {
  const clean = String(hex || '').trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 34, g: 211, b: 238 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function mixRgb(a, b, t) {
  return { r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t) };
}

function rgba(c, alpha) {
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };
const CYAN = hexToRgb(THEME_TOKENS.cyan);
const AMBER = hexToRgb(THEME_TOKENS.amber);
const EMERALD = hexToRgb(THEME_TOKENS.emerald);
const CORAL = hexToRgb(THEME_TOKENS.coral);

/* ------------------------------------------------------------------ */
/* State presets (strictly from ORB_STATES + THEME_TOKENS)             */
/* ------------------------------------------------------------------ */

const PRESETS = Object.freeze({
  [ORB_STATES.IDLE]: {
    color: CYAN, energy: 0.24, scale: 0.93, spin: 0.16, amp: 0.045,
    pulse: 0, cadence: 0, jitter: 0, accentMix: 0.28
  },
  [ORB_STATES.LISTENING]: {
    color: CYAN, energy: 0.58, scale: 1.0, spin: 0.55, amp: 0.065,
    pulse: 1, cadence: 0, jitter: 0, accentMix: 0.28
  },
  [ORB_STATES.THINKING]: {
    color: AMBER, energy: 0.7, scale: 0.96, spin: 1.5, amp: 0.07,
    pulse: 0.12, cadence: 2.6, jitter: 0, accentMix: 0.72
  },
  [ORB_STATES.SPEAKING]: {
    color: CYAN, energy: 0.82, scale: 1.02, spin: 0.78, amp: 0.13,
    pulse: 0.22, cadence: 3.1, jitter: 0, accentMix: 0.3
  },
  [ORB_STATES.EXECUTING]: {
    color: EMERALD, energy: 0.76, scale: 0.98, spin: 1.05, amp: 0.08,
    pulse: 0.3, cadence: 1.5, jitter: 0, accentMix: 0.22
  },
  [ORB_STATES.ERROR]: {
    color: CORAL, energy: 0.64, scale: 0.95, spin: 0.28, amp: 0.12,
    pulse: 0.35, cadence: 0, jitter: 1, accentMix: 0.22
  }
});

const SPRING_KEYS = ['energy', 'scale', 'spin', 'amp', 'pulse', 'cadence', 'jitter', 'accentMix'];

/* ------------------------------------------------------------------ */
/* Spring helpers                                                      */
/* ------------------------------------------------------------------ */

function makeSpring(value) {
  return { value, velocity: 0, target: value };
}

function stepSpring(spring, stiffness, damping, dt) {
  const steps = Math.max(1, Math.min(12, Math.ceil(dt / 0.008)));
  const h = dt / steps;
  const decay = Math.exp(-damping * h);
  for (let i = 0; i < steps; i++) {
    const accel = (spring.target - spring.value) * stiffness;
    spring.velocity = (spring.velocity + accel * h) * decay;
    spring.value += spring.velocity * h;
  }
}

function snapSpring(spring) {
  spring.value = spring.target;
  spring.velocity = 0;
}

/* ------------------------------------------------------------------ */
/* Orb factory                                                         */
/* ------------------------------------------------------------------ */

export function createNurpiiOrb(canvas) {
  const doc = typeof document !== 'undefined' ? document : null;
  const win = typeof window !== 'undefined' ? window : null;

  let ctx = null;
  if (canvas && typeof canvas.getContext === 'function') {
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
  }

  const mediaQuery =
    win && typeof win.matchMedia === 'function'
      ? win.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  let reducedMotion = Boolean(mediaQuery && mediaQuery.matches);

  const size = { w: 0, h: 0, dpr: 0 };

  let stateKey = ORB_STATES.IDLE;
  let wantRun = false;
  let destroyed = false;
  let rafId = null;
  let lastTime = 0;
  let time = 0; // animation clock (frozen when reduced motion)
  let rotation = 0;
  let audioTarget = 0;
  let audioSmooth = 0;

  const springs = {};
  for (const key of SPRING_KEYS) {
    springs[key] = makeSpring(PRESETS[stateKey][key]);
  }

  const rgb = { r: CYAN.r, g: CYAN.g, b: CYAN.b };
  const rgbTarget = { ...rgb };
  const rgbVelocity = { r: 0, g: 0, b: 0 };
  const accent = { ...rgb };
  const accentTarget = { ...rgb };
  const accentVelocity = { r: 0, g: 0, b: 0 };

  function computeTargets() {
    const preset = PRESETS[stateKey] || PRESETS[ORB_STATES.IDLE];
    for (const key of SPRING_KEYS) {
      springs[key].target = preset[key];
    }
    rgbTarget.r = preset.color.r;
    rgbTarget.g = preset.color.g;
    rgbTarget.b = preset.color.b;
    const mixed = mixRgb(preset.color, AMBER, preset.accentMix);
    accentTarget.r = mixed.r;
    accentTarget.g = mixed.g;
    accentTarget.b = mixed.b;
  }

  function snapAll() {
    computeTargets();
    for (const key of SPRING_KEYS) snapSpring(springs[key]);
    rgb.r = rgbTarget.r;
    rgb.g = rgbTarget.g;
    rgb.b = rgbTarget.b;
    rgbVelocity.r = 0;
    rgbVelocity.g = 0;
    rgbVelocity.b = 0;
    accent.r = accentTarget.r;
    accent.g = accentTarget.g;
    accent.b = accentTarget.b;
    accentVelocity.r = 0;
    accentVelocity.g = 0;
    accentVelocity.b = 0;
    audioSmooth = audioTarget;
  }

  /* ---------------------------- sizing ---------------------------- */

  function resize() {
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    let cssW = rect.width || canvas.clientWidth || 0;
    let cssH = rect.height || canvas.clientHeight || 0;
    if ((cssW < 2 || cssH < 2) && canvas.parentElement) {
      const pr = canvas.parentElement.getBoundingClientRect();
      if (pr.width >= 2 && pr.height >= 2) {
        cssW = pr.width;
        cssH = pr.height;
      }
    }
    if (cssW < 2 || cssH < 2) return;

    const dpr = clamp((win && win.devicePixelRatio) || 1, 1, 2);
    const pxW = Math.max(2, Math.round(cssW * dpr));
    const pxH = Math.max(2, Math.round(cssH * dpr));

    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }
    size.w = cssW;
    size.h = cssH;
    size.dpr = dpr;

    ctx.setTransform(pxW / cssW, 0, 0, pxH / cssH, 0, 0);
  }

  function ensureSize() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (
      rect.width >= 2 &&
      rect.height >= 2 &&
      (Math.abs(rect.width - size.w) > 0.5 || Math.abs(rect.height - size.h) > 0.5)
    ) {
      resize();
    }
  }

  /* ---------------------------- stepping ---------------------------- */

  function step(dt) {
    time += dt;
    const spin = Math.max(0, springs.spin.value);
    rotation += dt * (0.22 + spin * 0.95);

    for (const key of SPRING_KEYS) {
      stepSpring(springs[key], 110, 16, dt);
    }

    const colorStiffness = 70;
    const colorDamping = 14;
    for (const channel of ['r', 'g', 'b']) {
      const node = { value: rgb[channel], velocity: rgbVelocity[channel], target: rgbTarget[channel] };
      stepSpring(node, colorStiffness, colorDamping, dt);
      rgb[channel] = node.value;
      rgbVelocity[channel] = node.velocity;

      const anode = {
        value: accent[channel],
        velocity: accentVelocity[channel],
        target: accentTarget[channel]
      };
      stepSpring(anode, colorStiffness, colorDamping, dt);
      accent[channel] = anode.value;
      accentVelocity[channel] = anode.velocity;
    }

    const rate = audioTarget > audioSmooth ? 14 : 6;
    audioSmooth += (audioTarget - audioSmooth) * (1 - Math.exp(-dt * rate));
    audioSmooth = clamp(audioSmooth, 0, 1);
  }

  /* ----------------------------- drawing ----------------------------- */

  function drawSegmentedRing(radius, segments, spanFraction, offset, lineWidth, color, alpha, glow) {
    const stepAngle = TAU / segments;
    const span = stepAngle * spanFraction;
    ctx.lineCap = 'round';
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = rgba(color, alpha);
    ctx.shadowBlur = glow;
    ctx.shadowColor = rgba(color, Math.min(1, alpha + 0.15));
    for (let i = 0; i < segments; i++) {
      const start = offset + i * stepAngle;
      ctx.beginPath();
      ctx.arc(0, 0, radius, start, start + span);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }

  function draw() {
    if (!ctx || !canvas || destroyed) return;
    ensureSize();
    if (size.w < 2 || size.h < 2) return;

    const w = size.w;
    const h = size.h;
    const t = time;
    const R = Math.min(w, h) * 0.5;

    const energy = clamp(springs.energy.value, 0, 1.25);
    const scale = clamp(springs.scale.value, 0.5, 1.3);
    const amp = Math.max(0, springs.amp.value);
    const pulse = clamp(springs.pulse.value, 0, 1);
    const cadence = Math.max(0, springs.cadence.value);
    const jitter = clamp(springs.jitter.value, 0, 1);
    const audio = clamp(audioSmooth, 0, 1);
    const col = rgb;
    const acc = accent;

    const cadenceBeat = cadence > 0 ? Math.sin(t * cadence * TAU) : 0;
    const breath = 1 + Math.sin(t * 1.45) * 0.03;
    const coreR =
      R * 0.335 * scale * breath * (1 + audio * 0.17 + (cadence > 0 ? cadenceBeat * 0.035 : 0));

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    if (jitter > 0.001) {
      ctx.translate(Math.sin(t * 43) * 2.4 * jitter, Math.cos(t * 37) * 1.8 * jitter);
    }

    // 1. Ambient halo
    const haloR = R * (0.98 + energy * 0.04);
    const halo = ctx.createRadialGradient(0, 0, coreR * 0.2, 0, 0, haloR);
    halo.addColorStop(0, rgba(col, 0.16 * (0.5 + energy) + audio * 0.08));
    halo.addColorStop(0.5, rgba(col, 0.06 * energy + audio * 0.025));
    halo.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, haloR, 0, TAU);
    ctx.fill();

    // 2. Outer precision hairline rings
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(col, 0.1);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.945, 0, TAU);
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([1.5, 6]);
    ctx.lineDashOffset = -rotation * 8;
    ctx.strokeStyle = rgba(col, 0.18);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.915, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // 3. Orbital tick marks
    const tickCount = 72;
    const tickBase = R * 0.865;
    ctx.save();
    ctx.rotate(-rotation * 0.35);
    ctx.lineCap = 'round';
    for (let i = 0; i < tickCount; i++) {
      const a = (i / tickCount) * TAU;
      const major = i % 6 === 0;
      const len = major ? R * 0.046 : R * 0.02;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.strokeStyle = major
        ? rgba(acc, 0.5 + energy * 0.3)
        : rgba(col, 0.16 + energy * 0.12);
      ctx.lineWidth = major ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(ca * tickBase, sa * tickBase);
      ctx.lineTo(ca * (tickBase + len), sa * (tickBase + len));
      ctx.stroke();
    }
    ctx.restore();

    // 4. Segmented telemetry arcs
    const thinking = stateKey === ORB_STATES.THINKING;
    const outerSegments = thinking ? 5 : stateKey === ORB_STATES.ERROR ? 2 : 4;
    drawSegmentedRing(
      R * 0.775, outerSegments, 0.6, rotation * 1.05,
      2.1, col, 0.42 + energy * 0.32, 10
    );
    drawSegmentedRing(
      R * 0.695, thinking ? 4 : 3, 0.42, -rotation * 0.72 + 0.4,
      1.3, acc, 0.38 + energy * 0.28, 6
    );

    // 5. Pulse rings (listening / executing / speaking / error)
    if (pulse > 0.02) {
      for (let i = 0; i < 2; i++) {
        const p = (t * 0.6 + i / 2) % 1;
        const rr = lerp(coreR * 1.3, R * 0.86, p);
        const a = Math.sin(Math.PI * p) * (1 - p * 0.55) * pulse * 0.6;
        if (a > 0.012) {
          ctx.strokeStyle = rgba(col, a);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, 0, rr, 0, TAU);
          ctx.stroke();
        }
      }
    }

    // 6. Core bloom
    const bloom = ctx.createRadialGradient(0, 0, coreR * 0.3, 0, 0, coreR * 2.6);
    bloom.addColorStop(0, rgba(col, 0.4 + audio * 0.22));
    bloom.addColorStop(0.4, rgba(col, 0.15 + audio * 0.08));
    bloom.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 2.6, 0, TAU);
    ctx.fill();

    // 7. Audio-reactive radial spikes + rhythmic cadence
    const spikeCount = 56;
    const spikeBase = coreR * 1.34;
    ctx.save();
    ctx.rotate(rotation * 0.22);
    ctx.lineCap = 'round';
    for (let i = 0; i < spikeCount; i++) {
      const a = (i / spikeCount) * TAU;
      const shape = 0.5 + 0.28 * Math.sin(a * 5 + t * 6.1) + 0.22 * Math.sin(a * 11 - t * 8.3);
      const react = audio * clamp(shape, 0.15, 1);
      const cadWave =
        cadence > 0
          ? Math.pow(0.5 + 0.5 * Math.sin(t * cadence * TAU + i * 0.55), 3) *
            Math.min(1, cadence / 2.2)
          : 0;
      const len = R * (0.008 + react * 0.17 + cadWave * 0.052);
      const alpha = clamp(0.07 + energy * 0.08 + react * 0.78 + cadWave * 0.32, 0, 0.92);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.strokeStyle = rgba(mixRgb(col, acc, 0.35), alpha);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ca * spikeBase, sa * spikeBase);
      ctx.lineTo(ca * (spikeBase + len), sa * (spikeBase + len));
      ctx.stroke();
    }
    ctx.restore();

    // 8. Harmonic plasma blobs
    const drawBlob = (radius, fillAlpha, strokeAlpha, ampMul, phase, brightness) => {
      const points = 72;
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const th = (i / points) * TAU;
        const wob =
          Math.sin(th * 3 + t * 1.6 + phase) * 0.55 +
          Math.sin(th * 5 - t * 2.1 + phase * 1.7) * 0.3 +
          Math.sin(th * 2 + t * 1.1 + phase * 0.6) * 0.25;
        const r =
          radius * (1 + ampMul * wob + audio * 0.1 * Math.sin(th * 4 + t * 5.2 + phase));
        const x = Math.cos(th) * r;
        const y = Math.sin(th) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createRadialGradient(
        -radius * 0.2, -radius * 0.24, radius * 0.06, 0, 0, radius * 1.16
      );
      grad.addColorStop(0, rgba(mixRgb(col, WHITE, 0.55 + brightness), fillAlpha));
      grad.addColorStop(0.55, rgba(mixRgb(col, acc, 0.25), fillAlpha * 0.5));
      grad.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = rgba(mixRgb(col, WHITE, 0.28), strokeAlpha);
      ctx.lineWidth = 1.15;
      ctx.stroke();
    };
    const waveAmp = amp + audio * 0.1;
    drawBlob(coreR * 1.07, 0.36 + audio * 0.14, 0.34, waveAmp, 0, 0);
    drawBlob(coreR * 0.84, 0.5 + audio * 0.12, 0.3, waveAmp * 1.35, 2.1, 0.25);

    // 9. Luminous nucleus
    const sphere = ctx.createRadialGradient(
      -coreR * 0.22, -coreR * 0.28, coreR * 0.04, 0, 0, coreR * 0.88
    );
    sphere.addColorStop(0, 'rgba(255, 255, 255, 0.97)');
    sphere.addColorStop(0.22, rgba(mixRgb(col, WHITE, 0.62), 0.96));
    sphere.addColorStop(0.6, rgba(col, 0.8));
    sphere.addColorStop(0.9, rgba(mixRgb(col, BLACK, 0.3), 0.36));
    sphere.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = sphere;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 0.88, 0, TAU);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.beginPath();
    ctx.ellipse(-coreR * 0.26, -coreR * 0.3, coreR * 0.19, coreR * 0.09, -0.6, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = rgba(WHITE, 0.22);
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 0.9, -2.5, -1.15);
    ctx.stroke();

    // 10. Orbiting telemetry satellites
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const a = rotation * (1.15 + i * 0.12) + (i * TAU) / 3 + 0.6;
      const orbit = R * (0.775 + (i % 2) * 0.07);
      const x = Math.cos(a) * orbit;
      const y = Math.sin(a) * orbit;
      const dotR = 1.9 + energy * 1.2;
      ctx.shadowBlur = 12;
      ctx.shadowColor = rgba(col, 0.95);
      ctx.fillStyle = rgba(mixRgb(col, WHITE, 0.7), 0.95);
      ctx.beginPath();
      ctx.arc(x, y, dotR, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    ctx.restore();
  }

  /* ---------------------------- lifecycle ---------------------------- */

  function cancelLoop() {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
  }

  function canAnimate() {
    return (
      wantRun &&
      !destroyed &&
      !reducedMotion &&
      typeof requestAnimationFrame === 'function' &&
      !(doc && doc.hidden === true)
    );
  }

  function frame(now) {
    rafId = null;
    if (!canAnimate()) return;
    const dt = clamp((now - lastTime) / 1000, 0, 0.05);
    lastTime = now;
    step(dt);
    draw();
    if (canAnimate()) rafId = requestAnimationFrame(frame);
  }

  function resumeLoop() {
    if (rafId !== null || !canAnimate()) return;
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function start() {
    if (destroyed) return;
    wantRun = true;
    resize();
    if (reducedMotion) {
      snapAll();
      draw();
      return;
    }
    resumeLoop();
  }

  function stop() {
    wantRun = false;
    cancelLoop();
  }

  function setState(nextState) {
    if (destroyed) return;
    if (!Object.prototype.hasOwnProperty.call(PRESETS, nextState)) return;
    stateKey = nextState;
    computeTargets();
    if (reducedMotion || !wantRun) {
      snapAll();
      draw();
    }
  }

  function setAudioLevel(level) {
    if (destroyed) return;
    const numeric = typeof level === 'number' ? level : Number(level);
    audioTarget = Number.isFinite(numeric) ? clamp(numeric, 0, 1) : 0;
    if (reducedMotion || !wantRun) {
      audioSmooth = audioTarget;
      draw();
    }
  }

  function handleResize() {
    resize();
    if (reducedMotion || !wantRun) draw();
  }

  function handleMotionChange(event) {
    reducedMotion = Boolean(event && event.matches);
    if (reducedMotion) {
      cancelLoop();
      snapAll();
      draw();
    } else if (wantRun) {
      resumeLoop();
    }
  }

  function handleVisibility() {
    if (doc && doc.hidden) {
      cancelLoop();
    } else {
      resumeLoop();
    }
  }

  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('resize', handleResize);
  }
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', handleVisibility);
  }
  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMotionChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMotionChange);
    }
  }

  let observer = null;
  if (typeof ResizeObserver !== 'undefined' && canvas) {
    observer = new ResizeObserver(() => handleResize());
    observer.observe(canvas);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
  }

  function destroy() {
    if (destroyed) return;
    wantRun = false;
    cancelLoop();
    destroyed = true;
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('resize', handleResize);
    }
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibility);
    }
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMotionChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMotionChange);
      }
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (ctx && size.w >= 2 && size.h >= 2) {
      ctx.clearRect(0, 0, size.w, size.h);
    }
  }

  // Initial static paint so the core is visible even before start() is called.
  computeTargets();
  snapAll();
  resize();
  draw();

  return {
    setState,
    setAudioLevel,
    resize: handleResize,
    start,
    stop,
    destroy
  };
}
