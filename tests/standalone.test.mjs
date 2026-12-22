/**
 * Nurpii Mobile Standalone Test Suite
 * Verifies zero-laptop architecture: offline tools, direct Gemini/OpenAI-compat AI calls,
 * secret redaction, native Android notification bridge, and generated www/ + icon/WAV assets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_SETTINGS, PROVIDER_PRESETS } from '../src/contracts.js';
import { createStore } from '../src/storage.js';
import { executeTool } from '../src/tools.js';
import { createBrain } from '../src/brain.js';
import { callDirectAI, synthesizeJarvisVoice, redactSecrets } from '../src/direct-ai.js';
import { isNativeAndroid, syncNativeAlarms } from '../src/native-bridge.js';
import { createVoiceEngine, wrapPcmAsWav } from '../src/voice.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('Standalone defaults disable LAN server sync and provide direct AI presets', () => {
  assert.equal(DEFAULT_SETTINGS.serverSyncEnabled, false);
  assert.equal(DEFAULT_SETTINGS.provider, 'local');
  assert.equal(DEFAULT_SETTINGS.nativeNotificationsEnabled, true);
  assert.ok(PROVIDER_PRESETS.gemini.model.includes('gemini'));
  assert.ok(PROVIDER_PRESETS.groq.apiBaseUrl.includes('groq.com'));
  assert.ok(PROVIDER_PRESETS.openrouter.apiBaseUrl.includes('openrouter.ai'));
});

test('Offline brain works 100% standalone with zero network/laptop', async () => {
  const store = createStore({ storage: makeMemoryStorage() });
  const brain = createBrain({ store, executeTool });

  const exp = await brain.processInput('catat beli es kopi 22rb');
  assert.equal(exp.toolUsed, 'add_expense');
  assert.equal(exp.usedProvider, 'local');
  assert.equal(store.getState().expenses[0].amount, 22000);

  const tmr = await brain.processInput('set timer 3 menit');
  assert.equal(tmr.toolUsed, 'start_timer');
  assert.equal(store.getState().timers.length, 1);

  const id = await brain.processInput('siapa kamu');
  assert.match(id.reply, /Nurpii/i);
  assert.doesNotMatch(id.reply, /Jarvis/i);
});

test('Direct AI calls Gemini endpoint directly (no /api/chat proxy) and supports Vision', async () => {
  let calledUrl = '';
  let calledBody = null;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      calledUrl = String(url);
      calledBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Halo Bos, ini gambar kucing lucu!' }] } }]
          })
      };
    };

    const res = await callDirectAI({
      provider: 'gemini',
      apiKey: 'AIzaSyFakeTestKey1234567890',
      model: 'gemini-3.5-flash-lite',
      systemPrompt: 'Kamu Nurpii',
      messages: [{ role: 'user', content: 'Ini foto apa?' }],
      imageDataUrl: 'data:image/jpeg;base64,AAAA'
    });

    assert.equal(res.ok, true);
    assert.match(calledUrl, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent/);
    assert.equal(calledBody.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
    assert.match(res.reply, /kucing lucu/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Direct AI calls Groq/OpenAI-compat directly and executes returned JSON tool call', async () => {
  let calledUrl = '';
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      calledUrl = String(url);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '{"tool":"add_note","params":{"content":"Bawa powerbank"},"reply":"Siap dicatat Bos!"}'
                }
              }
            ]
          })
      };
    };

    const store = createStore({ storage: makeMemoryStorage() });
    store.updateSettings({
      provider: 'groq',
      apiKey: 'gsk_test_secret_1234567890',
      apiBaseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile'
    });

    const brain = createBrain({ store, executeTool });
    const out = await brain.processInput('tolong catetin jangan lupa powerbank');
    assert.equal(calledUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(out.toolUsed, 'add_note');
    assert.equal(store.getState().notes[0].content, 'Bawa powerbank');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Secret redaction strips AQ., Gemini, OpenAI, Groq keys and Bearer tokens', () => {
  const sample = 'Error AQ.Ab8FakeTestSecretKey1234567890 and AIzaSySecretKey1234567890123 and gsk_secret1234567890 and Bearer tok_1234567890123';
  const clean = redactSecrets(sample);
  assert.doesNotMatch(clean, /AQ\.Ab8/);
  assert.doesNotMatch(clean, /AIzaSy/);
  assert.doesNotMatch(clean, /gsk_/);
  assert.doesNotMatch(clean, /tok_123456/);
});

test('Store auto-migrates retired gemini-2.5-flash and strips apiKey on exportJson', () => {
  const mem = makeMemoryStorage();
  mem.setItem(
    'nurpii_mobile_state_v1',
    JSON.stringify({
      settings: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'AQ.FakeSecretKey1234567890' }
    })
  );
  const store = createStore({ storage: mem });
  assert.equal(store.getState().settings.model, 'gemini-3.5-flash-lite');

  const exported = JSON.parse(store.exportJson());
  assert.equal(exported.settings.apiKey, '');
});

test('Jarvis Neural TTS calls gemini-3.8-flash-lite-tts with Charon and wrapPcmAsWav creates valid WAV', async () => {
  let reqUrl = '';
  let reqBody = null;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      reqUrl = String(url);
      reqBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [
              { content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: 'UklGRg==' } }] } }
            ]
          })
      };
    };

    const tts = await synthesizeJarvisVoice({
      apiKey: 'AQ.FakeTestKey1234567890',
      text: 'Halo Bos, sistem siap.',
      voiceName: 'Charon'
    });
    assert.equal(tts.ok, true);
    assert.match(reqUrl, /gemini-3\.8-flash-lite-tts:generateContent/);
    assert.equal(reqBody.contents[0].parts[0].text, 'Halo Bos, sistem siap.');
    assert.equal(reqBody.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Charon');

    const wav = wrapPcmAsWav(new Uint8Array([0, 0, 1, 0]), 24000, 1);
    assert.equal(Buffer.from(wav.subarray(0, 4)).toString('ascii'), 'RIFF');
    assert.equal(Buffer.from(wav.subarray(8, 12)).toString('ascii'), 'WAVE');
    assert.equal(wav.byteLength, 48);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Native Android bridge safely no-ops outside Capacitor and schedules timers/reminders when mocked', async () => {
  assert.equal(isNativeAndroid(), false);
  const noopRes = await syncNativeAlarms({ settings: DEFAULT_SETTINGS, timers: [], reminders: [] });
  assert.equal(noopRes.ok, false);

  // Simulate Capacitor Android runtime
  let scheduledPayload = null;
  globalThis.window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: async () => ({ display: 'granted' }),
          getPending: async () => ({ notifications: [] }),
          cancel: async () => {},
          schedule: async (p) => { scheduledPayload = p; }
        }
      }
    }
  };
  try {
    assert.equal(isNativeAndroid(), true);
    const future = Date.now() + 5 * 60 * 1000;
    const res = await syncNativeAlarms({
      settings: { ...DEFAULT_SETTINGS, nativeNotificationsEnabled: true, morningBriefingEnabled: true, morningBriefingTime: '07:30' },
      timers: [{ id: 'tmr_1', label: 'Masak mie', durationMs: 300000, endsAt: future }],
      reminders: [{ id: 'rem_1', title: 'Kirim tugas', dueAt: new Date(future + 60000).toISOString(), done: false }]
    });
    assert.equal(res.ok, true);
    assert.equal(res.scheduled, 3); // 1 timer + 1 reminder + 1 morning briefing
    assert.equal(scheduledPayload.notifications.length, 3);
  } finally {
    delete globalThis.window;
  }
});

test('Generated PNG icons, WAV chime, and Capacitor www/ bundle exist and are valid', async () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const rel of [
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/icon-maskable-512.png',
    'android-resources/ic_stat_nurpii.png',
    'www/icons/icon-192.png'
  ]) {
    const buf = await fs.readFile(path.join(ROOT, rel));
    assert.ok(buf.subarray(0, 8).equals(pngSig), `${rel} must be a valid PNG`);
  }

  const wav = await fs.readFile(path.join(ROOT, 'android-resources/nurpii_chime.wav'));
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');

  const html = await fs.readFile(path.join(ROOT, 'www/index.html'), 'utf8');
  assert.match(html, /\.\/styles\.css/);
  assert.match(html, /\.\/src\/app\.js/);
  assert.doesNotMatch(html, /href="\/styles\.css"/);
});

test('Voice engine uses native Capacitor SpeechRecognition & TextToSpeech on Android (with in-ID fallback)', async () => {
  let spokenArgs = null;
  let capturedTranscript = '';
  let capturedFinal = false;
  const states = [];

  globalThis.window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        SpeechRecognition: {
          available: async () => ({ available: true }),
          checkPermissions: async () => ({ speechRecognition: 'granted' }),
          requestPermissions: async () => ({ speechRecognition: 'granted' }),
          start: async () => ({ matches: ['catat beli kopi 25rb'] }),
          stop: async () => {}
        },
        TextToSpeech: {
          isLanguageSupported: async ({ lang }) => ({ supported: lang === 'in-ID' }),
          getSupportedLanguages: async () => ({ languages: ['in-ID', 'en-US'] }),
          speak: async (opts) => { spokenArgs = opts; },
          stop: async () => {}
        }
      }
    }
  };

  try {
    const voice = createVoiceEngine({
      getSettings: () => ({ language: 'id-ID', voiceEnabled: true, speechRate: 1.05, speechPitch: 1.0 }),
      onTranscript: (text, isFinal) => { capturedTranscript = text; capturedFinal = isFinal; },
      onStateChange: (s) => states.push(s)
    });

    assert.equal(voice.isSttSupported(), true);
    assert.equal(voice.isTtsSupported(), true);

    const started = await voice.startListening();
    assert.equal(started, true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(capturedTranscript, 'catat beli kopi 25rb');
    assert.equal(capturedFinal, true);

    await voice.speak('**Halo Bos!** Timer 5 menit aktif.');
    assert.ok(spokenArgs);
    assert.equal(spokenArgs.lang, 'in-ID');
    assert.equal(spokenArgs.text, 'Halo Bos! Timer 5 menit aktif.');
    assert.ok(states.includes('listening'));
    assert.ok(states.includes('speaking'));
    voice.destroy();
  } finally {
    delete globalThis.window;
  }
});

test('start_timer honors seconds, duration+unit, combined units, and replace:true for corrections', async () => {
  const store = createStore({ storage: makeMemoryStorage() });

  // First: wrong 30-minute timer
  const r1 = await executeTool('start_timer', { minutes: 30, label: 'Timer' }, store);
  assert.equal(r1.ok, true);
  assert.equal(store.getState().timers.length, 1);
  assert.equal(store.getState().timers[0].durationMs, 30 * 60000);

  // Correction with duration + unit: 'seconds' + replace: true -> MUST be 30 detik & replace old timer!
  const r2 = await executeTool('start_timer', { duration: 30, unit: 'seconds', replace: true }, store);
  assert.equal(r2.ok, true);
  assert.equal(store.getState().timers.length, 1);
  assert.equal(store.getState().timers[0].durationMs, 30000);
  assert.match(r2.summary, /30 detik/);

  // Bare numeric duration: 45 -> 45 detik (not 45 menit!)
  const r3 = await executeTool('start_timer', { duration: 45, replace: true }, store);
  assert.equal(store.getState().timers[0].durationMs, 45000);

  // Combined minutes + seconds
  const r4 = await executeTool('start_timer', { minutes: 1, seconds: 30, replace: true }, store);
  assert.equal(store.getState().timers[0].durationMs, 90000);
});

test('All tools support dueText reminders, replace/delete latest/all, settings updates, UI actions, and multi-tool plans', async () => {
  const store = createStore({ storage: makeMemoryStorage() });

  // add_reminder with dueText (previously broken!)
  const rem = await executeTool(
    'add_reminder',
    { title: 'Kirim tugas', dueText: 'jam 21:00' },
    store,
    { now: new Date('2026-12-22T10:00:00+07:00') }
  );
  assert.equal(rem.ok, true);
  assert.ok(store.getState().reminders[0].dueAt, 'dueText must produce a real dueAt timestamp');

  // add_expense + replace + delete latest
  await executeTool('add_expense', { amount: 25000, note: 'kopi' }, store);
  await executeTool('add_expense', { amount: 35000, note: 'kopi susu', replace: true }, store);
  assert.equal(store.getState().expenses.length, 1);
  assert.equal(store.getState().expenses[0].amount, 35000);

  await executeTool('delete_expense', { latest: true }, store);
  assert.equal(store.getState().expenses.length, 0);

  // update_settings
  const upd = await executeTool(
    'update_settings',
    { userName: 'Tuan', jarvisVoice: 'Fenrir', morningBriefingTime: '6:30' },
    store
  );
  assert.equal(upd.ok, true);
  assert.equal(store.getState().settings.userName, 'Tuan');
  assert.equal(store.getState().settings.jarvisVoice, 'Fenrir');
  assert.equal(store.getState().settings.morningBriefingTime, '06:30');

  // Multi-tool plan via brain
  const origFetch = globalThis.fetch;
  try {
    store.updateSettings({ provider: 'gemini', apiKey: 'AQ.FakeTestKey1234567890' });
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      tools: [
                        { tool: 'add_note', params: { content: 'Rapat besok', tags: ['kerja'] } },
                        { tool: 'open_hub', params: { tab: 'notes' } }
                      ]
                    })
                  }
                ]
              }
            }
          ]
        })
    });
    const brain = createBrain({ store, executeTool });
    const res = await brain.processInput('catat rapat besok lalu buka panel catatan');
    assert.equal(store.getState().notes.length, 1);
    assert.deepEqual(res.uiAction, { type: 'open_hub', tab: 'notes' });
  } finally {
    globalThis.fetch = origFetch;
  }
});
