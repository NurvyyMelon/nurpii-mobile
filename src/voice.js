/**
 * Nurpii Mobile Voice & Audio Engine (v1.2.0)
 * - Jarvis Neural Voice via Gemini 3.8 Flash Lite TTS (Web Audio API playback with live Orb waveform sync!)
 * - Native Android SpeechRecognition & TextToSpeech Capacitor plugins (fallback when offline/local)
 * - Web Speech API fallback for standard Chrome/Safari PWA
 * Zero uncaught throws; safe in Node.js for unit tests.
 */

import { synthesizeJarvisVoice } from './direct-ai.js';

const WAKE_VARIANTS = [
  'nurpii', 'nurpi', 'nurpy', 'nurphi', 'nerpi', 'norpi',
  'halo nurpii', 'halo nurpi', 'halo nurpy', 'hey nurpii', 'hey nurpi', 'hey nurpy'
];
const WAKE_FILLERS = /^(?:tolong|coba|mohon|please|ya|dong|nih|sih|deh)\s+/i;

const MSG = {
  stt: 'Pengenalan suara tidak tersedia di perangkat ini, Bos.',
  perm: 'Izin mikrofon belum diberikan. Izinkan mikrofon di pengaturan aplikasi Nurpii ya Bos.',
  noSpeech: 'Suara tidak terdengar jelas. Coba bicara lebih dekat ke mikrofon ya Bos.',
  network: 'Pengenalan suara butuh koneksi internet atau paket bahasa offline Google Speech.',
  tts: 'Suara balasan belum bisa diputar di perangkat ini, Bos.'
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

export function stripMarkdown(text) {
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

function base64ToUint8Array(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  return new Uint8Array(0);
}

function uint8ArrayToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Wraps raw signed 16-bit PCM (audio/L16) into a standard RIFF WAV container.
 */
export function wrapPcmAsWav(pcmBytes, sampleRate = 24000, channels = 1) {
  const dataSize = pcmBytes.byteLength;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  new Uint8Array(buf, 44).set(pcmBytes);
  return new Uint8Array(buf);
}

function toPlayableWavBytes(mimeType, base64) {
  const rawBytes = base64ToUint8Array(base64);
  const mime = String(mimeType || '').toLowerCase();
  if (mime.includes('l16') || mime.includes('pcm')) {
    const rateMatch = mime.match(/rate=(\d+)/);
    const rate = rateMatch ? Number(rateMatch[1]) : 24000;
    return { bytes: wrapPcmAsWav(rawBytes, Number.isFinite(rate) ? rate : 24000), mime: 'audio/wav' };
  }
  return { bytes: rawBytes, mime: mime || 'audio/wav' };
}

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

function getCapacitorPlugins() {
  if (typeof window === 'undefined') return null;
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
    return null;
  }
  return cap.Plugins || null;
}

export function createVoiceEngine(options = {}) {
  const { getSettings, onTranscript, onWakeWord, onStateChange, onAudioLevel, onError } = options;
  const settings = () => attempt(() => (typeof getSettings === 'function' && getSettings()) || {}, {});
  const webSttCtor = () =>
    (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;
  const webSynth = () => (typeof window !== 'undefined' && window.speechSynthesis) || null;
  const nativeStt = () => getCapacitorPlugins()?.SpeechRecognition || null;
  const nativeTts = () => getCapacitorPlugins()?.TextToSpeech || null;

  let destroyed = false;
  let state = 'idle';
  let listening = false;
  let wakeActive = false;
  let cachedNativeTtsLang = null;
  let syntheticLevelTimer = null;
  let speakSeq = 0;

  // Active neural audio playback refs
  let activeAudioSource = null;
  let activeHtmlAudio = null;
  let playbackLevelFrame = 0;

  const setState = (next) => {
    if (state !== next) {
      state = next;
      emit(onStateChange, next);
    }
  };

  /* --------------------------- Synthetic Pulse --------------------------- */
  function startSyntheticLevel(intensity = 0.42) {
    stopSyntheticLevel();
    let phase = 0;
    syntheticLevelTimer = setInterval(() => {
      phase += 0.38;
      const val = clamp(intensity * (0.55 + 0.45 * Math.sin(phase) + 0.18 * Math.sin(phase * 2.3)), 0.08, 0.92);
      emit(onAudioLevel, Number(val.toFixed(3)));
    }, 75);
  }

  function stopSyntheticLevel() {
    if (syntheticLevelTimer) {
      clearInterval(syntheticLevelTimer);
      syntheticLevelTimer = null;
    }
    emit(onAudioLevel, 0);
  }

  /* --------------------------- Web Audio Engine -------------------------- */
  let audioCtx = null;
  let micStream = null;
  let levelSource = null;
  let analyser = null;
  let levelData = null;
  let levelFrame = 0;
  let smoothedLevel = 0;

  function ensureAudioCtx() {
    if (destroyed || typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) audioCtx = attempt(() => new Ctor(), null);
    if (audioCtx && audioCtx.state === 'suspended') {
      attempt(() => { const p = audioCtx.resume(); if (p && p.catch) p.catch(() => {}); });
    }
    return audioCtx;
  }

  function playChime(type) {
    if (destroyed || settings().soundEffectsEnabled === false) return;
    const spec = CHIMES[type] || CHIMES.ack;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    attempt(() => {
      const startAt = ctx.currentTime + 0.02;
      for (const [freq, offset, dur] of spec.notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = spec.type;
        osc.frequency.setValueAtTime(freq, startAt + offset);
        gain.gain.setValueAtTime(0.0001, startAt + offset);
        gain.gain.exponentialRampToValueAtTime(0.06, startAt + offset + 0.014);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startAt + offset);
        osc.stop(startAt + offset + dur + 0.02);
      }
    });
  }

  function stopWebLevelMeter() {
    if (levelFrame && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(levelFrame);
      levelFrame = 0;
    }
    if (levelSource) { attempt(() => levelSource.disconnect()); levelSource = null; }
    if (micStream) {
      attempt(() => micStream.getTracks().forEach((t) => t.stop()));
      micStream = null;
    }
    analyser = null;
    levelData = null;
    if (smoothedLevel > 0) { smoothedLevel = 0; emit(onAudioLevel, 0); }
  }

  async function startWebLevelMeter() {
    if (nativeStt()) return;
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    const ctx = ensureAudioCtx();
    if (!ctx || !media || typeof media.getUserMedia !== 'function') return;
    let stream = null;
    try {
      stream = await media.getUserMedia({ audio: true });
      if (!stream || destroyed || !listening) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      micStream = stream;
      levelSource = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      levelSource.connect(analyser);
      levelData = new Uint8Array(analyser.fftSize);
      const tick = () => {
        if (!analyser || !levelData) return;
        analyser.getByteTimeDomainData(levelData);
        let sum = 0;
        let peak = 0;
        for (let i = 0; i < levelData.length; i++) {
          const sample = (levelData[i] - 128) / 128;
          sum += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        const rms = Math.sqrt(sum / levelData.length);
        const raw = clamp(rms * 3.4 + peak * 0.35, 0, 1);
        smoothedLevel += (raw - smoothedLevel) * (raw > smoothedLevel ? 0.45 : 0.12);
        emit(onAudioLevel, Number(smoothedLevel.toFixed(3)));
        if (typeof requestAnimationFrame === 'function') levelFrame = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
    }
  }

  function stopNeuralPlayback() {
    if (playbackLevelFrame && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(playbackLevelFrame);
      playbackLevelFrame = 0;
    }
    if (activeAudioSource) {
      attempt(() => { activeAudioSource.onended = null; activeAudioSource.stop(); activeAudioSource.disconnect(); });
      activeAudioSource = null;
    }
    if (activeHtmlAudio) {
      attempt(() => { activeHtmlAudio.pause(); activeHtmlAudio.src = ''; });
      activeHtmlAudio = null;
    }
    emit(onAudioLevel, 0);
  }

  async function playNeuralAudio(mimeType, base64, mySeq, rate = 1.0) {
    const { bytes, mime } = toPlayableWavBytes(mimeType, base64);
    if (!bytes.byteLength) return false;

    const ctx = ensureAudioCtx();
    if (ctx && typeof ctx.decodeAudioData === 'function') {
      try {
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const decoded = await ctx.decodeAudioData(copy);
        if (destroyed || mySeq !== speakSeq) return true;

        return await new Promise((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = decoded;
          src.playbackRate.value = clamp(rate, 0.75, 1.35);

          // Live AnalyserNode drives real-time Orb waveform to Jarvis's actual voice!
          const playAnalyser = ctx.createAnalyser();
          playAnalyser.fftSize = 512;
          const data = new Uint8Array(playAnalyser.fftSize);

          src.connect(playAnalyser);
          playAnalyser.connect(ctx.destination);
          activeAudioSource = src;

          let smooth = 0;
          const tick = () => {
            if (activeAudioSource !== src) return;
            playAnalyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const sample = (data[i] - 128) / 128;
              sum += sample * sample;
            }
            const rms = Math.sqrt(sum / data.length);
            const target = clamp(rms * 4.2, 0.05, 1);
            smooth += (target - smooth) * 0.38;
            emit(onAudioLevel, Number(smooth.toFixed(3)));
            if (typeof requestAnimationFrame === 'function') {
              playbackLevelFrame = requestAnimationFrame(tick);
            }
          };

          const finish = () => {
            if (activeAudioSource === src) activeAudioSource = null;
            if (playbackLevelFrame && typeof cancelAnimationFrame === 'function') {
              cancelAnimationFrame(playbackLevelFrame);
              playbackLevelFrame = 0;
            }
            emit(onAudioLevel, 0);
            resolve(true);
          };

          src.onended = finish;
          setState('speaking');
          src.start(0);
          tick();
        });
      } catch {
        /* fall through to HTMLAudioElement */
      }
    }

    // Fallback: HTML5 Audio element (works even when WebAudio decode fails)
    if (typeof Audio === 'function') {
      return await new Promise((resolve) => {
        try {
          const audio = new Audio(`data:${mime};base64,${uint8ArrayToBase64(bytes)}`);
          audio.playbackRate = clamp(rate, 0.75, 1.35);
          activeHtmlAudio = audio;
          const finish = (ok) => {
            if (activeHtmlAudio === audio) activeHtmlAudio = null;
            stopSyntheticLevel();
            resolve(ok);
          };
          audio.onended = () => finish(true);
          audio.onerror = () => finish(false);
          setState('speaking');
          startSyntheticLevel(0.55);
          const p = audio.play();
          if (p && typeof p.catch === 'function') p.catch(() => finish(false));
        } catch {
          resolve(false);
        }
      });
    }

    return false;
  }

  /* ------------------------------ Native STT ----------------------------- */
  async function startNativeListening() {
    const sr = nativeStt();
    if (!sr) return false;

    try {
      const avail = await sr.available();
      if (!avail || !avail.available) {
        emit(onError, 'Google Speech Recognition tidak aktif di HP ini. Aktifkan di Pengaturan → Bahasa & Masukan.');
        return false;
      }

      let perm = await sr.checkPermissions();
      if (perm?.speechRecognition !== 'granted') {
        perm = await sr.requestPermissions();
      }
      if (perm?.speechRecognition !== 'granted') {
        emit(onError, MSG.perm);
        return false;
      }

      listening = true;
      setState('listening');
      startSyntheticLevel(0.45);

      const s = settings();
      const lang = s.language || 'id-ID';
      sr.start({
        language: lang,
        maxResults: 3,
        prompt: 'Nurpii mendengarkan…',
        partialResults: false,
        popup: false
      })
        .then((res) => {
          listening = false;
          stopSyntheticLevel();
          setState('idle');
          const matches = Array.isArray(res?.matches) ? res.matches : [];
          const best = String(matches[0] || '').trim();
          if (best) emit(onTranscript, best, true);
          else emit(onError, MSG.noSpeech);
        })
        .catch((err) => {
          const wasListening = listening;
          listening = false;
          stopSyntheticLevel();
          setState('idle');
          if (!wasListening) return;
          const raw = String(err?.message || err || '').toLowerCase();
          if (raw.includes('permission')) emit(onError, MSG.perm);
          else if (raw.includes('network')) emit(onError, MSG.network);
          else if (raw.includes('no match') || raw.includes('no speech') || raw.includes('speech timeout')) {
            emit(onError, MSG.noSpeech);
          } else if (!raw.includes('client') && !raw.includes('cancel')) {
            emit(onError, 'Kendala pengenalan suara. Coba ketuk inti lagi ya Bos.');
          }
        });

      return true;
    } catch {
      listening = false;
      stopSyntheticLevel();
      setState('idle');
      emit(onError, MSG.stt);
      return false;
    }
  }

  /* ------------------------------- Web STT ------------------------------- */
  let activeWebRec = null;
  let wakeWebRec = null;
  let wakeRestartTimer = null;

  function releaseRec(rec) {
    if (!rec) return;
    attempt(() => { rec.onresult = rec.onerror = rec.onend = null; });
    attempt(() => (typeof rec.abort === 'function' ? rec.abort() : rec.stop()));
  }

  async function startListening() {
    if (destroyed) return false;
    if (listening) return true;
    stopSpeaking();

    if (nativeStt()) return startNativeListening();

    const Ctor = webSttCtor();
    if (!Ctor) {
      emit(onError, MSG.stt);
      return false;
    }

    const rec = attempt(() => new Ctor(), null);
    if (!rec) {
      emit(onError, MSG.stt);
      return false;
    }

    const s = settings();
    let finalText = '';
    attempt(() => {
      rec.lang = s.language || 'id-ID';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
    });

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex || 0; i < event.results.length; i++) {
        const res = event.results[i];
        const part = res[0]?.transcript || '';
        if (res.isFinal) finalText += (finalText ? ' ' : '') + part.trim();
        else interim += part;
      }
      const combined = (finalText + (interim ? ` ${interim}` : '')).trim();
      if (combined) emit(onTranscript, combined, Boolean(finalText && !interim));
    };

    rec.onerror = (event) => {
      const code = String(event?.error || '').toLowerCase();
      if (code === 'not-allowed' || code === 'service-not-allowed') emit(onError, MSG.perm);
      else if (code === 'no-speech') emit(onError, MSG.noSpeech);
      else if (code === 'network') emit(onError, MSG.network);
    };

    rec.onend = () => {
      const spoken = finalText.trim();
      activeWebRec = null;
      listening = false;
      stopWebLevelMeter();
      setState('idle');
      if (spoken) emit(onTranscript, spoken, true);
    };

    activeWebRec = rec;
    listening = true;
    setState('listening');
    try {
      rec.start();
      startWebLevelMeter();
      return true;
    } catch {
      activeWebRec = null;
      listening = false;
      setState('idle');
      emit(onError, MSG.stt);
      return false;
    }
  }

  function stopListening() {
    listening = false;
    stopSyntheticLevel();
    stopWebLevelMeter();
    const sr = nativeStt();
    if (sr) attempt(() => { const p = sr.stop(); if (p && p.catch) p.catch(() => {}); });
    if (activeWebRec) {
      releaseRec(activeWebRec);
      activeWebRec = null;
    }
    if (state === 'listening') setState('idle');
  }

  /* ------------------------------ Wake Word ------------------------------ */
  async function startWakeWordMode() {
    if (destroyed || nativeStt()) return false;
    const Ctor = webSttCtor();
    if (!Ctor) return false;
    wakeActive = true;

    const launch = () => {
      if (!wakeActive || destroyed || listening) return;
      const rec = attempt(() => new Ctor(), null);
      if (!rec) return;
      attempt(() => {
        rec.lang = settings().language || 'id-ID';
        rec.interimResults = true;
        rec.continuous = true;
      });
      rec.onresult = (event) => {
        for (let i = event.resultIndex || 0; i < event.results.length; i++) {
          const text = event.results[i]?.[0]?.transcript || '';
          const match = findWakeWord(text, settings().wakeWord);
          if (match) {
            emit(onWakeWord, match.command);
            break;
          }
        }
      };
      rec.onerror = (event) => {
        const code = String(event?.error || '').toLowerCase();
        if (code === 'not-allowed' || code === 'service-not-allowed') stopWakeWordMode();
      };
      rec.onend = () => {
        wakeWebRec = null;
        if (wakeActive && !destroyed) {
          clearTimeout(wakeRestartTimer);
          wakeRestartTimer = setTimeout(launch, 650);
        }
      };
      wakeWebRec = rec;
      attempt(() => rec.start());
    };
    launch();
    return true;
  }

  function stopWakeWordMode() {
    wakeActive = false;
    clearTimeout(wakeRestartTimer);
    wakeRestartTimer = null;
    if (wakeWebRec) {
      releaseRec(wakeWebRec);
      wakeWebRec = null;
    }
  }

  /* --------------------- Jarvis Neural + Native Fallback TTS ------------- */
  async function resolveNativeTtsLang(tts, requestedLang) {
    const preferred = requestedLang || 'id-ID';
    if (cachedNativeTtsLang && cachedNativeTtsLang.requested === preferred) {
      return cachedNativeTtsLang.resolved;
    }

    const candidates = preferred.toLowerCase().startsWith('id')
      ? [preferred, 'id-ID', 'in-ID', 'en-US']
      : [preferred, 'en-US', 'id-ID', 'in-ID'];

    for (const lang of candidates) {
      try {
        const check = await tts.isLanguageSupported({ lang });
        if (check && check.supported) {
          cachedNativeTtsLang = { requested: preferred, resolved: lang };
          return lang;
        }
      } catch {
        /* try next */
      }
    }

    try {
      const list = await tts.getSupportedLanguages();
      const langs = Array.isArray(list?.languages) ? list.languages : [];
      const indo = langs.find((l) => /^(id|in)[-_]/i.test(String(l)));
      const fallback = indo || langs[0] || 'en-US';
      cachedNativeTtsLang = { requested: preferred, resolved: fallback };
      return fallback;
    } catch {
      return 'en-US';
    }
  }

  function canUseGeminiJarvisVoice(s) {
    if (s.ttsEngine === 'native') return false;
    const key = String(s.apiKey || '').trim();
    if (!key) return false;
    return s.provider === 'gemini' || key.startsWith('AQ.') || key.startsWith('AIza');
  }

  async function speak(text) {
    if (destroyed) return;
    const s = settings();
    if (s.voiceEnabled === false) return;
    const clean = stripMarkdown(text);
    if (!clean) return;

    stopSpeaking();
    const mySeq = ++speakSeq;

    const rate = clamp(Number(s.speechRate) || 1.04, 0.5, 2.0);
    const pitch = clamp(Number(s.speechPitch) || 1.0, 0.5, 2.0);
    const preferredLang = s.language || 'id-ID';

    // 1. PRIORITY: Realistic Jarvis Neural Voice via Gemini 3.8 Flash Lite TTS
    if (canUseGeminiJarvisVoice(s)) {
      try {
        const synthRes = await synthesizeJarvisVoice({
          apiKey: s.apiKey,
          text: clean,
          voiceName: s.jarvisVoice || 'Charon',
          ttsModel: s.ttsModel || 'gemini-3.8-flash-lite-tts',
          language: preferredLang,
          apiBaseUrl: s.provider === 'gemini' ? s.apiBaseUrl : 'https://generativelanguage.googleapis.com/v1beta'
        });

        if (destroyed || mySeq !== speakSeq) return;

        if (synthRes && synthRes.ok && synthRes.base64) {
          const played = await playNeuralAudio(synthRes.mimeType, synthRes.base64, mySeq, rate);
          if (state === 'speaking') setState('idle');
          if (played) return;
        }
      } catch {
        /* gracefully fall back to native offline TTS */
      }
    }

    if (destroyed || mySeq !== speakSeq) return;

    // 2. Fallback: Native Android TextToSpeech plugin (works 100% offline)
    const tts = nativeTts();
    if (tts) {
      try {
        const lang = await resolveNativeTtsLang(tts, preferredLang);
        if (destroyed || mySeq !== speakSeq) return;
        setState('speaking');
        startSyntheticLevel(0.55);
        await tts.speak({
          text: clean.slice(0, 1200),
          lang,
          rate,
          pitch,
          volume: 1.0,
          queueStrategy: 0
        });
      } catch {
        /* ignore */
      } finally {
        stopSyntheticLevel();
        if (state === 'speaking') setState('idle');
      }
      return;
    }

    // 3. Fallback: Web Speech Synthesis (for Chrome/Safari PWA)
    const engine = webSynth();
    if (!engine || typeof window === 'undefined' || typeof window.SpeechSynthesisUtterance !== 'function') {
      return;
    }

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        if (state === 'speaking') setState('idle');
        resolve();
      };
      const guardTimer = setTimeout(done, Math.max(8000, clean.length * 140));
      try {
        const utt = new window.SpeechSynthesisUtterance(clean);
        utt.lang = preferredLang;
        utt.rate = rate;
        utt.pitch = pitch;
        const voices = attempt(() => engine.getVoices(), []) || [];
        const prefix = preferredLang.slice(0, 2).toLowerCase();
        const picked =
          voices.find((v) => String(v.lang || '').toLowerCase() === preferredLang.toLowerCase()) ||
          voices.find((v) => String(v.lang || '').toLowerCase().startsWith(prefix));
        if (picked) utt.voice = picked;
        utt.onstart = () => setState('speaking');
        utt.onend = done;
        utt.onerror = done;
        setState('speaking');
        engine.speak(utt);
      } catch {
        done();
      }
    });
  }

  function stopSpeaking() {
    speakSeq += 1;
    stopNeuralPlayback();
    stopSyntheticLevel();
    const tts = nativeTts();
    if (tts) attempt(() => { const p = tts.stop(); if (p && p.catch) p.catch(() => {}); });
    const engine = webSynth();
    if (engine) attempt(() => engine.cancel());
    if (state === 'speaking') setState('idle');
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    stopWakeWordMode();
    stopListening();
    stopSpeaking();
    if (audioCtx) {
      attempt(() => { const p = audioCtx.close(); if (p && p.catch) p.catch(() => {}); });
      audioCtx = null;
    }
    state = 'idle';
  }

  return {
    isSttSupported: () => Boolean(nativeStt() || webSttCtor()),
    isTtsSupported: () =>
      Boolean(
        canUseGeminiJarvisVoice(settings()) ||
        nativeTts() ||
        (webSynth() && typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function')
      ),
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
