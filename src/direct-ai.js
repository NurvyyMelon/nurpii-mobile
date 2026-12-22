/**
 * Nurpii Mobile Direct-AI Client (Zero-Laptop Architecture, v1.2.0)
 * - Calls Gemini 3.5 Flash Lite, Groq, OpenRouter, or OpenAI-compatible APIs directly from the phone.
 * - Synthesizes realistic, cinematic Jarvis-style neural voice via Gemini 3.8 Flash Lite TTS.
 * Inside Capacitor Android APK, `CapacitorHttp` automatically handles CORS-free native requests.
 */

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const FALLBACK_TTS_MODEL = 'gemini-2.5-flash-preview-tts';

export function redactSecrets(text, apiKey = '') {
  let out = String(text || '');
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  return out
    .replace(/AQ\.[0-9A-Za-z\-_]{16,}/g, '[REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{16,}/g, '[REDACTED]')
    .replace(/sk-[0-9A-Za-z\-_]{12,}/g, '[REDACTED]')
    .replace(/gsk_[0-9A-Za-z\-_]{12,}/g, '[REDACTED]')
    .replace(/Bearer\s+[0-9A-Za-z._\-]{12,}/gi, 'Bearer [REDACTED]');
}

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const idx = dataUrl.indexOf(',');
  if (idx === -1) return null;
  const header = dataUrl.slice(0, idx);
  if (!header.toLowerCase().startsWith('data:')) return null;
  const parts = header.slice(5).split(';');
  const mimeType = (parts[0] || 'image/jpeg').trim().toLowerCase();
  const base64 = dataUrl.slice(idx + 1).replace(/\s+/g, '');
  if (!base64) return null;
  return { mimeType, base64, dataUrl };
}

async function fetchJsonWithTimeout(url, init, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (typeof fetch !== 'function') {
    throw new Error('fetch tidak tersedia di lingkungan ini.');
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller ? controller.signal : undefined
    });
    const raw = await res.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, raw };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeBaseUrl(provider, apiBaseUrl) {
  const clean = String(apiBaseUrl || '').trim().replace(/\/+$/, '');
  if (clean) return clean;
  if (provider === 'groq') return 'https://api.groq.com/openai/v1';
  if (provider === 'openrouter') return 'https://openrouter.ai/api/v1';
  if (provider === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta';
  return 'https://api.deepseek.com/v1';
}

function defaultModelFor(provider, model) {
  const clean = String(model || '').trim();
  if (provider === 'gemini') {
    if (!clean || /^gemini-2\.5-flash$/i.test(clean)) return 'gemini-3.5-flash-lite';
    return clean;
  }
  if (clean) return clean;
  if (provider === 'groq') return 'llama-3.3-70b-versatile';
  if (provider === 'openrouter') return 'deepseek/deepseek-chat-v3-0324:free';
  return 'deepseek-chat';
}

async function callGeminiDirect({ apiKey, apiBaseUrl, model, systemPrompt, messages, imageDataUrl, timeoutMs }) {
  const base = normalizeBaseUrl('gemini', apiBaseUrl);
  const chosenModel = defaultModelFor('gemini', model);
  const url = `${base}/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [];
  let lastUserIdx = -1;
  for (const m of messages) {
    if (!m || m.role === 'system') continue;
    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts = [{ text: String(m.text ?? m.content ?? '') }];
    contents.push({ role, parts });
    if (role === 'user') lastUserIdx = contents.length - 1;
  }

  const parsedImg = parseDataUrl(imageDataUrl);
  if (parsedImg && lastUserIdx >= 0) {
    contents[lastUserIdx].parts.push({
      inlineData: { mimeType: parsedImg.mimeType, data: parsedImg.base64 }
    });
  }

  const payload = {
    contents,
    generationConfig: { temperature: 0.65, maxOutputTokens: 1024 }
  };
  if (systemPrompt) {
    payload.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const res = await fetchJsonWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    },
    timeoutMs
  );

  if (!res.ok) {
    const errDetail = res.data?.error?.message || `HTTP ${res.status}`;
    return { ok: false, error: redactSecrets(`Gemini error (${res.status}): ${errDetail}`, apiKey) };
  }

  const parts = res.data?.candidates?.[0]?.content?.parts || [];
  const reply = parts.map((p) => p?.text || '').join('').trim();
  if (!reply) {
    return { ok: false, error: 'Gemini tidak mengembalikan teks jawaban.' };
  }
  return { ok: true, reply, provider: 'gemini', model: chosenModel };
}

async function callOpenAICompatDirect({ provider, apiKey, apiBaseUrl, model, systemPrompt, messages, imageDataUrl, timeoutMs }) {
  const base = normalizeBaseUrl(provider, apiBaseUrl);
  const chosenModel = defaultModelFor(provider, model);
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const chatMessages = [];
  if (systemPrompt) {
    chatMessages.push({ role: 'system', content: systemPrompt });
  }

  let lastUserIdx = -1;
  for (const m of messages) {
    if (!m || m.role === 'system') continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    chatMessages.push({ role, content: String(m.text ?? m.content ?? '') });
    if (role === 'user') lastUserIdx = chatMessages.length - 1;
  }

  const parsedImg = parseDataUrl(imageDataUrl);
  if (parsedImg && lastUserIdx >= 0) {
    const textPart = String(chatMessages[lastUserIdx].content || 'Tolong analisis gambar ini.');
    chatMessages[lastUserIdx].content = [
      { type: 'text', text: textPart },
      { type: 'image_url', image_url: { url: parsedImg.dataUrl } }
    ];
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://nurpii.app';
    headers['X-Title'] = 'Nurpii Mobile';
  }

  const res = await fetchJsonWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: chosenModel,
        messages: chatMessages,
        temperature: 0.65,
        max_tokens: 1024
      })
    },
    timeoutMs
  );

  if (!res.ok) {
    const errDetail = res.data?.error?.message || res.data?.message || `HTTP ${res.status}`;
    return { ok: false, error: redactSecrets(`AI API error (${res.status}): ${errDetail}`, apiKey) };
  }

  const content = res.data?.choices?.[0]?.message?.content;
  const reply = typeof content === 'string'
    ? content.trim()
    : Array.isArray(content)
      ? content.map((c) => c?.text || '').join('').trim()
      : '';

  if (!reply) {
    return { ok: false, error: 'Model AI tidak mengembalikan teks jawaban.' };
  }
  return { ok: true, reply, provider, model: chosenModel };
}

/**
 * Call configured AI provider directly from the phone — no laptop server needed.
 */
export async function callDirectAI({
  provider,
  apiKey,
  apiBaseUrl,
  model,
  systemPrompt,
  messages,
  imageDataUrl = null,
  timeoutMs = DEFAULT_TIMEOUT_MS
}) {
  if (!provider || provider === 'local') {
    return { ok: false, error: 'Mode lokal aktif.' };
  }
  if (!apiKey || !String(apiKey).trim()) {
    return { ok: false, error: 'API key belum diisi di Pengaturan.' };
  }
  const cleanKey = String(apiKey).trim();
  try {
    if (provider === 'gemini') {
      return await callGeminiDirect({
        apiKey: cleanKey,
        apiBaseUrl,
        model,
        systemPrompt,
        messages,
        imageDataUrl,
        timeoutMs
      });
    }
    return await callOpenAICompatDirect({
      provider,
      apiKey: cleanKey,
      apiBaseUrl,
      model,
      systemPrompt,
      messages,
      imageDataUrl,
      timeoutMs
    });
  } catch (err) {
    const isAbort = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    const msg = isAbort
      ? 'Koneksi ke AI timeout (lebih dari 30 detik). Cek sinyal internet HP kamu ya Bos.'
      : redactSecrets(err?.message || 'Gagal menghubungi server AI langsung dari HP.', cleanKey);
    return { ok: false, error: msg };
  }
}

/**
 * Synthesize realistic Jarvis-like neural voice via Gemini Native TTS directly from the phone.
 * Returns { ok: true, mimeType, base64, model } or { ok: false, error }.
 */
export async function synthesizeJarvisVoice({
  apiKey,
  text,
  voiceName = 'Charon',
  ttsModel = DEFAULT_TTS_MODEL,
  language = 'id-ID',
  apiBaseUrl = 'https://generativelanguage.googleapis.com/v1beta',
  timeoutMs = 22000
}) {
  const cleanKey = String(apiKey || '').trim();
  const cleanText = String(text || '').trim().slice(0, 700);
  if (!cleanKey) return { ok: false, error: 'API key Gemini belum diisi.' };
  if (!cleanText) return { ok: false, error: 'Teks kosong.' };

  const base = normalizeBaseUrl('gemini', apiBaseUrl);
  const langLabel = String(language || 'id-ID').toLowerCase().startsWith('en') ? 'English' : 'Indonesian';
  const directorPrompt =
    `Speak the following line in a calm, deep, composed, intelligent, futuristic AI butler tone like J.A.R.V.I.S. — ` +
    `natural ${langLabel} pronunciation, smooth warm cadence, never robotic:\n${cleanText}`;

  const modelsToTry = [String(ttsModel || DEFAULT_TTS_MODEL).trim(), FALLBACK_TTS_MODEL]
    .filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  let lastError = 'Gagal menghasilkan suara AI.';

  for (const model of modelsToTry) {
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const payload = {
      contents: [{ parts: [{ text: directorPrompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voiceName || 'Charon' }
          }
        }
      }
    };

    try {
      const res = await fetchJsonWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        },
        timeoutMs
      );
      if (!res.ok) {
        const errMsg = res.data?.error?.message || `HTTP ${res.status}`;
        lastError = redactSecrets(errMsg, cleanKey);
        continue;
      }

      const parts = res.data?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p?.inlineData?.data);
      if (audioPart && audioPart.inlineData.data) {
        return {
          ok: true,
          mimeType: audioPart.inlineData.mimeType || 'audio/wav',
          base64: audioPart.inlineData.data,
          model
        };
      }
      lastError = 'Model TTS tidak mengembalikan data audio.';
    } catch (err) {
      lastError = redactSecrets(err?.message || 'Koneksi TTS gagal.', cleanKey);
    }
  }

  return { ok: false, error: lastError };
}
