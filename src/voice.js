/**
 * Nurpii Voice & Web Audio Engine — STT, wake word, TTS, mic levels, chimes.
 * Implements `createVoiceEngine(options)` from `contracts.js`. Pure ES module,
 * zero dependencies, Node-safe (browser APIs feature-detected). Failures go to
 * `onError`; no public method ever throws into the caller.
 */

const WAKE_VARIANTS = ['nurpii', 'nurpi', 'nurpy', 'nurphi', 'nerpi', 'norpi',
  'halo nurpii', 'halo nurpi', 'halo nurpy', 'hey nurpii', 'hey nurpi', 'hey nurpy'];
const WAKE_FILLERS = /^(?:tolong|coba|mohon|please|ya|dong|nih|sih|deh)\s+/i;
const MSG = {
  stt: 'Pengenalan suara tidak tersedia. Pakai Chrome atau Edge dan izinkan mikrofon ya Bos.',
  busy: 'Mikrofon sedang dipakai aplikasi lain. Tutup lalu coba lagi ya Bos.',
  wake: 'Mode kata kunci belum bisa aktif. Izinkan mikrofon di browser ya Bos.',
  tts: 'Suara balasan belum bisa diputar di browser ini, Bos.'
};
const STT_ERRORS = {
  'not-allowed': 'Akses mikrofon ditolak. Izinkan mikrofon di pengaturan browser, lalu coba lagi ya Bos.',
  'service-not-allowed': 'Layanan pengenalan suara diblokir. Izinkan mikrofon di pengaturan browser ya Bos.',
  'audio-capture': 'Mikrofon tidak terdeteksi. Sambungkan mikrofon lalu coba lagi, Bos.',
  'no-speech': 'Tidak ada suara yang terdeteksi. Coba bicara lebih dekat ke mikrofon ya Bos.',
  network: 'Pengenalan suara butuh koneksi internet yang stabil, Bos.',
  'language-not-supported': 'Bahasa pengenalan suara belum didukung di perangkat ini, Bos.'
};
const CHIMES = {
  wake: { type: 'sine', notes: [[880, 0, 0.1], [1318.51, 0.075, 0.16]] },
  ack: { type: 'sine', notes: [[1046.5, 0, 0.09]] },
  done: { type: 'sine', notes: [[783.99, 0, 0.1], [1046.5, 0.08, 0.12], [1567.98, 0.17, 0.2]] },
  alert: { type: 'triangle', notes: [[880, 0, 0.1], [1174.66, 0.14, 0.12]] },
  error: { type: 'triangle', notes: [[311.13, 0, 0.16], [233.08, 0.14, 0.22]] }
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const attempt = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
const emit = (fn, ...args) => { if (typeof fn === 'function') attempt(() => fn(...args)); };
const normalizeSpeech = (value) =>
  String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Strip markdown so speech reads clean prose, never `**bold**`, links or URLs. */
function stripMarkdown(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\|/g, ', ')
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Locate a wake word (plus STT variants) and return any command spoken after it. */
function findWakeWord(text, customWakeWord) {
  const norm = normalizeSpeech(text);
  if (!norm) return null;
  const variants = new Set(WAKE_VARIANTS);
  const custom = normalizeSpeech(customWakeWord);
  if (custom) variants.add(custom).add(`halo ${custom}`).add(`hey ${custom}`);
  let best = null;
  for (const variant of variants) {
    const index = norm.indexOf(variant);
    if (index === -1) continue;
    if (!best || index < best.index || (index === best.index && variant.length > best.matched.length)) {
      best = { index, matched: variant };
    }
  }
  if (!best) return null;
  const command = norm.slice(best.index + best.matched.length).replace(WAKE_FILLERS, '').trim();
  return { matched: best.matched, command };
}

export function createVoiceEngine(options = {}) {
  const { getSettings, onTranscript, onWakeWord, onStateChange, onAudioLevel, onError } = options;
  const settings = () => attempt(() => (typeof getSettings === 'function' && getSettings()) || {}, {});
  const sttCtor = () =>
    (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;
  const synth = () => (typeof window !== 'undefined' && window.speechSynthesis) || null;
  const fail = (message) => { emit(onError, message); return false; };

  let destroyed = false;
  let state = 'idle';
  let listening = false;
  let wakeActive = false;
  const setState = (next) => { if (state !== next) { state = next; emit(onStateChange, next); } };

  /* --------------------------------- STT -------------------------------- */
  let activeRec = null;
  let finalText = '';

  function createRecognition(continuous) {
    const Ctor = sttCtor();
    const rec = Ctor ? attempt(() => new Ctor(), null) : null;
    if (!rec) return null;
    const s = settings();
    attempt(() => {
      rec.lang = s.language || 'id-ID';
      rec.interimResults = true;
      rec.continuous = Boolean(continuous);
      rec.maxAlternatives = 1;
    });
    return rec;
  }

  function releaseRecognition(rec) {
    if (!rec) return;
    attempt(() => { rec.onresult = rec.onerror = rec.onend = null; });
    attempt(() => (typeof rec.abort === 'function' ? rec.abort() : rec.stop()));
  }

  function handleSttError(event, isWake) {
    const code = String((event && event.error) || '').toLowerCase();
    if (!code || code === 'aborted') return;
    emit(onError, STT_ERRORS[code] || 'Terjadi kendala saat mendengarkan. Coba lagi ya Bos.');
    if (code !== 'not-allowed' && code !== 'service-not-allowed') return;
    if (isWake) return stopWakeWordMode();
    listening = false;
    stopLevelMeter();
    if (state === 'listening') setState('idle');
  }

  async function startListening() {
    if (destroyed) return false;
    if (!sttCtor()) return fail(MSG.stt);
    if (wakeActive) stopWakeWordMode();
    stopSpeaking();
    stopListening();
    const rec = createRecognition(false);
    if (!rec) return fail(MSG.busy);
    activeRec = rec;
    listening = true;
    finalText = '';
    rec.onresult = (event) => {
      if (activeRec !== rec) return;
      const results = (event && event.results) || [];
      let interim = '';
      let finalPart = '';
      for (let i = (event && event.resultIndex) || 0; i < results.length; i += 1) {
        const result = results[i];
        const chunk = (result && result[0] && result[0].transcript) || '';
        if (result && result.isFinal) finalPart += chunk;
        else interim += chunk;
      }
      if (finalPart) {
        finalText = `${finalText} ${finalPart}`.trim();
        emit(onTranscript, finalText, true);
      } else if (interim) emit(onTranscript, `${finalText} ${interim}`.trim(), false);
    };
    rec.onerror = (event) => handleSttError(event, false);
    rec.onend = () => {
      if (activeRec === rec) activeRec = null;
      if (!listening) return;
      listening = false;
      stopLevelMeter();
      if (state === 'listening') setState('idle');
    };
    if (!attempt(() => { rec.start(); return true; }, false)) {
      listening = false;
      activeRec = null;
      stopLevelMeter();
      return fail(MSG.busy);
    }
    setState('listening');
    startLevelMeter();
    return true;
  }

  function stopListening() {
    listening = false;
    const rec = activeRec;
    activeRec = null;
    releaseRecognition(rec);
    stopLevelMeter();
    if (state === 'listening') setState('idle');
  }

  /* ------------------------------ Wake word ----------------------------- */
  let wakeRec = null;
  let wakeTimer = 0;
  let wakeBackoff = 0;
  let wakeCooldownUntil = 0;

  function scheduleWakeRestart(explicitDelay) {
    if (!wakeActive || destroyed) return;
    if (wakeTimer) clearTimeout(wakeTimer);
    const hasDelay = Number.isFinite(explicitDelay);
    if (!hasDelay) wakeBackoff = Math.min(wakeBackoff + 1, 5);
    const delay = hasDelay ? explicitDelay : Math.min(500 * 2 ** wakeBackoff, 6000);
    wakeTimer = setTimeout(() => {
      wakeTimer = 0;
      if (wakeActive && !destroyed) launchWakeRecognition();
    }, delay);
  }

  function launchWakeRecognition() {
    if (!wakeActive || destroyed) return false;
    const rec = createRecognition(true);
    if (!rec) {
      wakeActive = false;
      return fail(MSG.wake);
    }
    wakeRec = rec;
    rec.onresult = (event) => {
      if (wakeRec !== rec || !wakeActive) return;
      let text = '';
      const results = (event && event.results) || [];
      for (let i = (event && event.resultIndex) || 0; i < results.length; i += 1) {
        if (results[i] && results[i][0]) text += ` ${results[i][0].transcript}`;
      }
      text = text.trim();
      if (!text) return;
      wakeBackoff = 0;
      if (Date.now() < wakeCooldownUntil) return;
      const hit = findWakeWord(text, settings().wakeWord);
      if (!hit) return;
      wakeCooldownUntil = Date.now() + 1800;
      wakeRec = null;
      releaseRecognition(rec);
      playChime('wake');
      emit(onWakeWord, hit.command);
      scheduleWakeRestart(150);
    };
    rec.onerror = (event) => handleSttError(event, true);
    rec.onend = () => {
      if (wakeRec === rec) wakeRec = null;
      scheduleWakeRestart();
    };
    if (!attempt(() => { rec.start(); return true; }, false) && wakeRec === rec) {
      wakeRec = null;
      scheduleWakeRestart();
    }
    return true;
  }

  async function startWakeWordMode() {
    if (destroyed) return false;
    if (!sttCtor()) return fail(MSG.wake);
    if (wakeActive) return true;
    stopListening();
    wakeActive = true;
    wakeBackoff = 0;
    wakeCooldownUntil = 0;
    if (!launchWakeRecognition()) return false;
    setState('listening');
    startLevelMeter();
    return true;
  }

  function stopWakeWordMode() {
    wakeActive = false;
    wakeBackoff = 0;
    wakeCooldownUntil = 0;
    if (wakeTimer) { clearTimeout(wakeTimer); wakeTimer = 0; }
    const rec = wakeRec;
    wakeRec = null;
    releaseRecognition(rec);
    if (listening) return;
    stopLevelMeter();
    if (state === 'listening') setState('idle');
  }

  /* --------------------------------- TTS -------------------------------- */
  let voices = [];
  let voicesBound = false;
  let speakSeq = 0;
  let speechFinish = null;
  let speechTimer = 0;

  function refreshVoices() {
    const engine = synth();
    const list = engine ? attempt(() => engine.getVoices(), []) : [];
    if (Array.isArray(list) && list.length) voices = list;
  }

  function bindVoices() {
    const engine = synth();
    if (!engine || voicesBound) return;
    voicesBound = true;
    refreshVoices();
    attempt(() => {
      if (typeof engine.addEventListener === 'function') engine.addEventListener('voiceschanged', refreshVoices);
    });
  }

  function pickVoice(language) {
    refreshVoices();
    const target = String(language || 'id-ID').toLowerCase().replace(/_/g, '-');
    const base = target.split('-')[0];
    const score = (voice) => {
      const lang = String(voice.lang || '').toLowerCase().replace(/_/g, '-');
      const name = String(voice.name || '').toLowerCase();
      let value = lang === target ? 100 : lang === base || lang.startsWith(`${base}-`) ? 40 : 0;
      if (base === 'id' && (lang.startsWith('id') || name.includes('indonesia'))) value += 60;
      return value + (voice.localService ? 3 : 0);
    };
    let best = null;
    let bestScore = 0;
    for (const voice of voices) {
      const value = score(voice);
      if (value > bestScore) { bestScore = value; best = voice; }
    }
    return best;
  }

  function speak(text) {
    return new Promise((resolve) => {
      const clean = stripMarkdown(text).slice(0, 1200);
      if (!clean || destroyed) return resolve();
      const engine = synth();
      const UtteranceCtor = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null;
      if (!engine || typeof UtteranceCtor !== 'function') {
        emit(onError, MSG.tts);
        return resolve();
      }
      const s = settings();
      if (s.voiceEnabled === false) return resolve();
      stopSpeaking();
      bindVoices();
      const utter = attempt(() => new UtteranceCtor(clean), null);
      if (!utter) return resolve();
      const language = s.language || 'id-ID';
      const rate = Number(s.speechRate);
      const pitch = Number(s.speechPitch);
      utter.lang = language;
      utter.rate = clamp(Number.isFinite(rate) && rate > 0 ? rate : 1, 0.5, 2);
      utter.pitch = clamp(Number.isFinite(pitch) ? pitch : 1, 0, 2);
      const voice = pickVoice(language);
      if (voice) utter.voice = voice;

      const seq = ++speakSeq;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (speechTimer) { clearTimeout(speechTimer); speechTimer = 0; }
        if (speechFinish === finish) speechFinish = null;
        if (state === 'speaking' && seq === speakSeq) setState('idle');
        resolve();
      };
      utter.onend = finish;
      utter.onerror = (event) => {
        const code = String((event && event.error) || '').toLowerCase();
        if (code && code !== 'interrupted' && code !== 'canceled') emit(onError, MSG.tts);
        finish();
      };
      speechFinish = finish;
      speechTimer = setTimeout(finish, clamp(clean.length * 90 + 4000, 6000, 60000));
      setState('speaking');

      // Chrome drops utterances queued in the same tick as cancel(), so defer.
      setTimeout(() => {
        if (destroyed || settled) return finish();
        const started = attempt(() => {
          if (engine.paused) engine.resume();
          engine.speak(utter);
          return true;
        }, false);
        if (!started) { emit(onError, MSG.tts); finish(); }
      }, 30);
    });
  }

  function stopSpeaking() {
    speakSeq += 1;
    if (speechTimer) { clearTimeout(speechTimer); speechTimer = 0; }
    const engine = synth();
    if (engine) attempt(() => engine.cancel());
    const finish = speechFinish;
    speechFinish = null;
    if (finish) finish();
    else if (state === 'speaking') setState('idle');
  }

  /* ------------------------------ Web Audio ----------------------------- */
  let audioCtx = null;
  let micStream = null;
  let levelSource = null;
  let analyser = null;
  let levelData = null;
  let levelFrame = 0;
  let smoothedLevel = 0;

  const raf = (cb) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(() => cb(Date.now()), 40);
  const caf = (id) => {
    if (!id) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
    else clearTimeout(id);
  };
  const releaseStream = (stream) => attempt(() => stream.getTracks().forEach((track) => track.stop()));

  function ensureAudioCtx() {
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = attempt(() => {
      if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctor();
      if (audioCtx.state === 'suspended') {
        const resumed = audioCtx.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
      }
      return audioCtx;
    }, null);
    return audioCtx;
  }

  function tone(ctx, frequency, startAt, duration, type, peak) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, startAt);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + duration + 0.02);
  }

  function playChime(type) {
    if (destroyed || settings().soundEffectsEnabled === false) return;
    const spec = CHIMES[type] || CHIMES.ack;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    // Autoplay restrictions or a closed context simply stay silent.
    attempt(() => {
      const startAt = ctx.currentTime + 0.02;
      for (const [frequency, offset, duration] of spec.notes) {
        tone(ctx, frequency, startAt + offset, duration, spec.type, 0.055);
      }
    });
  }

  function tickLevel() {
    if (!analyser || !levelData) return;
    analyser.getByteTimeDomainData(levelData);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < levelData.length; i += 1) {
      const sample = (levelData[i] - 128) / 128;
      sum += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    const rms = Math.sqrt(sum / levelData.length);
    const raw = clamp(rms * 3.4 + peak * 0.35, 0, 1);
    smoothedLevel += (raw - smoothedLevel) * (raw > smoothedLevel ? 0.45 : 0.12);
    emit(onAudioLevel, Number(smoothedLevel.toFixed(3)));
    levelFrame = raf(tickLevel);
  }

  async function startLevelMeter() {
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    const ctx = ensureAudioCtx();
    if (!ctx || !media || typeof media.getUserMedia !== 'function') return;
    let stream = null;
    try {
      stream = await media.getUserMedia({ audio: true });
      if (!stream || destroyed || (!listening && !wakeActive)) return releaseStream(stream);
      micStream = stream;
      levelSource = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      levelSource.connect(analyser);
      levelData = new Uint8Array(analyser.fftSize);
      smoothedLevel = 0;
      tickLevel();
    } catch {
      /* mic stream unavailable — SpeechRecognition still works */
      if (stream) releaseStream(stream);
    }
  }

  function stopLevelMeter() {
    if (levelFrame) { caf(levelFrame); levelFrame = 0; }
    if (levelSource) { attempt(() => levelSource.disconnect()); levelSource = null; }
    if (micStream) { releaseStream(micStream); micStream = null; }
    analyser = null;
    levelData = null;
    if (smoothedLevel > 0) { smoothedLevel = 0; emit(onAudioLevel, 0); }
  }

  /* ------------------------------ Lifecycle ----------------------------- */
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    stopWakeWordMode();
    stopListening();
    stopSpeaking();
    const engine = synth();
    if (engine) {
      attempt(() => engine.cancel());
      if (voicesBound) {
        attempt(() => {
          if (typeof engine.removeEventListener === 'function') {
            engine.removeEventListener('voiceschanged', refreshVoices);
          }
        });
      }
    }
    voicesBound = false;
    if (audioCtx) {
      attempt(() => {
        const closed = audioCtx.close();
        if (closed && typeof closed.catch === 'function') closed.catch(() => {});
      });
      audioCtx = null;
    }
    state = 'idle';
  }

  return {
    isSttSupported: () => Boolean(sttCtor()),
    isTtsSupported: () =>
      Boolean(synth()) && typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function',
    startListening,
    stopListening,
    startWakeWordMode,
    stopWakeWordMode,
    speak,
    stopSpeaking,
    playChime,
    destroy
  };
}

export default createVoiceEngine;
