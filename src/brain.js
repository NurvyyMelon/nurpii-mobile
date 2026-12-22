/**
 * Nurpii Brain — dual-mode intent routing: local Indonesian NLP first, cloud AI optional.
 * Pure ES module, zero dependencies, safe to import in Node.js and browsers.
 * Conforms to the Phase 0 contract in `./contracts.js`.
 */

import { APP_NAME, ORB_STATES } from './contracts.js';
import { parseIndonesianAmount, parseDurationMs, parseReminderTime, safeEvaluateMath } from './tools.js';
import { callDirectAI } from './direct-ai.js';

const TOOL_NAMES = Object.freeze([
  'add_expense', 'list_expenses', 'delete_expense',
  'add_reminder', 'list_reminders', 'toggle_reminder', 'delete_reminder',
  'start_timer', 'cancel_timer',
  'add_note', 'list_notes', 'delete_note',
  'save_memory', 'list_memories', 'delete_memory',
  'calculate', 'daily_briefing', 'get_time', 'open_whatsapp', 'web_search',
  'update_settings', 'clear_chat', 'open_hub', 'open_camera'
]);
const TOOL_SET = new Set(TOOL_NAMES);

const GREETING_REPLY =
  'Halo Bos! Nurpii di sini. Mau catat pengeluaran, pasang timer, bikin pengingat, atau minta briefing hari ini?';
const IDENTITY_REPLY =
  `Aku ${APP_NAME} — asisten pribadi mobile kamu. Aku bisa mencatat pengeluaran dan catatan, memasang timer dan ` +
  'pengingat, menyimpan memori, menghitung, memberi briefing harian, serta membuka WhatsApp atau pencarian web. ' +
  'Mode lokal jalan tanpa internet; tambahkan API key di Settings untuk analisis gambar dan obrolan AI penuh.';
const HELP_REPLY = [
  'Ini yang bisa aku kerjakan, Bos:',
  '• Pengeluaran — "catat beli kopi 25rb", "total pengeluaran hari ini"',
  '• Timer — "set timer 5 menit", "batalkan timer"',
  '• Pengingat — "ingetin jam 20:00 kirim tugas", "daftar pengingat"',
  '• Catatan — "catat ide bikin game", "lihat catatan"',
  '• Memori — "ingat nama kucingku Mochi", "apa yang kamu ingat"',
  '• Utilitas — "briefing", "jam berapa", "hitung 15% dari 250000"',
  '• Aksi cepat — "kirim wa ke 0812... halo", "cari di google resep rendang"'
].join('\n');
const GREETING_PATTERN =
  /^(halo|hallo|hai|hi|hey|hello|assalamualaikum|salam|woi|nurpii|pagi|siang|sore|malam)(\s+(nurpii|bos|kak|semua|min))?[\s!.,?]*$/;

/* ------------------------------- helpers ------------------------------ */

const errorMessage = (error) =>
  error && typeof error.message === 'string' && error.message.trim() ? error.message.trim() : 'kesalahan tidak diketahui';

function safeStatus(onStatus, status, detail) {
  if (typeof onStatus !== 'function') return;
  try {
    onStatus(status, detail);
  } catch {
    /* status callbacks must never break a turn */
  }
}

const stripEdges = (value) =>
  String(value || '').replace(/\s+/g, ' ').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').trim();

const CATEGORY_RULES = [
  ['makanan', /(makan|minum|kopi|nasi|ayam|bakso|kafe|resto|jajan|snack|sarapan)/],
  ['transport', /(bensin|ojek|grab|gojek|transport|parkir|taksi|bus|kereta|tol)/],
  ['tagihan', /(listrik|internet|pulsa|kuota|tagihan|sewa|kos|air)\b/],
  ['kesehatan', /(obat|dokter|klinik|vitamin|kesehatan)/],
  ['belanja', /(belanja|toko|indomaret|alfamart|supermarket|beli)/]
];

const guessCategory = (text) => (CATEGORY_RULES.find(([, rule]) => rule.test(text)) || ['lainnya'])[0];

const expenseNote = (raw) =>
  stripEdges(
    raw
      .replace(/^\s*(tolong\s+)?(catat(?:kan)?|catet|tambah(?:kan)?|input|masukkan|record|add)\s*(pengeluaran|expense)?\s*/i, '')
      .replace(/^\s*(pengeluaran|expense|spending)\s*(untuk|buat)?\s*/i, '')
      .replace(/(?:rp\.?\s*)?\d[\d.,]*\s*(miliar|milyar|juta|jt|ribu|rb|mio|bn|k|j)?/gi, ' ')
      .replace(/\b(untuk|buat|seharga|sebesar|senilai|tadi|barusan|ya|dong)\b/gi, ' ')
  );

const REMINDER_TIME_PATTERNS = [
  /(?:jam|pukul)\s*\d{1,2}(?:\s*[:.]\s*\d{1,2})?\s*(pagi|subuh|siang|sore|petang|malam)?/gi,
  /\b\d{1,2}\s*[:.]\s*\d{2}\b/g,
  /\b(?:besok|lusa|hari ini|nanti|minggu depan|sekarang)\b/gi,
  /\b(?:senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu)\b/gi,
  /\btanggal\s+\d{1,2}\b/gi,
  /\b\d{1,2}\s+(?:januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\b/gi,
  /\b(?:dalam|setelah)\s+\d+(?:[.,]\d+)?\s*(?:jam|menit|detik|hari|minggu)\b/gi,
  /\b\d+(?:[.,]\d+)?\s*(?:jam|menit|detik|mnt)\s*(?:lagi)?\b/gi,
  /\b(?:pagi|siang|sore|petang|malam)\b/gi
];

function reminderTitle(raw) {
  let title = raw
    .replace(/^\s*(tolong\s+)?(ingetin|ingatkan|ingat kan|remind me|remind|reminder|jangan lupa|alarm|buat pengingat|tambah pengingat|set pengingat)\s*/i, '')
    .replace(/^\s*(aku|saya|gue|gua)\s+/i, '')
    .replace(/^\s*(untuk|buat|kalau|bahwa|that|to)\s+/i, '');
  for (const pattern of REMINDER_TIME_PATTERNS) title = title.replace(pattern, ' ');
  return stripEdges(title).replace(/\s+(ya|dong|nih|sih)$/i, '');
}

const noteContent = (raw) =>
  stripEdges(
    raw
      .replace(/^\s*(tolong\s+)?(catat(?:kan)?|catet|tulis(?:kan)?|simpan|tambah(?:kan)?|buat)\s*(sebagai\s+)?(catatan|note|notes)?\s*[:,-]?\s*/i, '')
      .replace(/^\s*(note|notes)\s*[:,-]\s*/i, '')
      .replace(/\s*(sebagai catatan|ke catatan|di catatan)\s*$/i, '')
  );

/* -------------------------- local intent routing ---------------------- */

/**
 * Detect a locally executable intent from free-form Indonesian/English text.
 * @param {string} input
 * @param {Date} [now]
 * @returns {{ tool: string | null, params: Record<string, any>, directReply?: string }}
 */
export function detectLocalIntent(input, now = new Date()) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return { tool: null, params: {} };
  const text = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  const when = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();

  // Persona: help, identity, greeting.
  if (/^(bantuan|bantu|help|fitur|apa yang bisa|bisa apa|perintah|command|daftar perintah)\b/.test(text)) {
    return { tool: null, params: {}, directReply: HELP_REPLY };
  }
  if (/(siapa kamu|kamu siapa|siapa sih kamu|nama kamu|namamu|who are you|what are you|apa itu nurpii|siapa nurpii|kenalan)/.test(text)) {
    return { tool: null, params: {}, directReply: IDENTITY_REPLY };
  }
  if (GREETING_PATTERN.test(text)) return { tool: null, params: {}, directReply: GREETING_REPLY };

  // Quick actions: WhatsApp and web search.
  if (/(whatsapp|\bwa\s+ke\b|kirim wa|chat wa|buka wa|\bwa\s+(?:\+?62|0)8\d)/.test(text)) {
    const phoneMatch = raw.match(/(?:\+?62|0)8\d{7,12}/);
    const phone = phoneMatch ? phoneMatch[0] : '';
    let message = phoneMatch
      ? raw.slice(phoneMatch.index + phoneMatch[0].length)
      : raw.replace(/^\s*(tolong\s+)?(kirim(?:kan)?|buka|chat)?\s*(wa|whatsapp)\s*/i, '');
    message = stripEdges(message.replace(/^\s*(ke|untuk|buat|dengan pesan|pesan|bilang|:)\s*/i, ''));
    return { tool: 'open_whatsapp', params: { phone, message } };
  }
  const isLookup = /(catatan|notes?|pengingat|reminder|memori|memory|pengeluaran|expense)/.test(text);
  if (!isLookup && /(^|\s)(cari|carikan|search|googling|google|telusuri)\b/.test(text)) {
    const query = stripEdges(
      raw
        .replace(/^\s*(tolong\s+)?(cari(?:kan|in)?|search(?: for)?|googling|telusuri)\s*/i, '')
        .replace(/^\s*(di|ke|on|lewat)?\s*(google|internet|web|browser)\s*/i, '')
        .replace(/^\s*(tentang|about|for|mengenai)\s*/i, '')
    );
    if (query) return { tool: 'web_search', params: { query } };
  }

  // Time and briefing.
  if (/(briefing|ringkasan hari ini|rangkuman hari ini|rekap hari ini|daily briefing|gimana hari ini|kondisi hari ini|update hari ini)/.test(text)) {
    return { tool: 'daily_briefing', params: {} };
  }
  if (/(jam berapa|sekarang jam|pukul berapa|tanggal berapa|hari apa|jam sekarang|sekarang pukul|what time|current time|tanggal hari ini)/.test(text)) {
    return { tool: 'get_time', params: {} };
  }

  // Math, validated before we claim the intent.
  const mathMatch = text.match(/(?:^|\s)(hitung(?:kan|lah)?|kalkulasi(?:kan)?|calculate|berapakah|berapa)\s+(.+)$/);
  if (mathMatch) {
    const expression = stripEdges(mathMatch[2]).replace(/[?.!]+$/g, '').trim();
    if (safeEvaluateMath(expression) != null) return { tool: 'calculate', params: { expression } };
  }
  if (/^[\d\s().+\-*/%,×÷:]+$/.test(text) && /[+\-*/%×÷:]/.test(text) && safeEvaluateMath(text) != null) {
    return { tool: 'calculate', params: { expression: text } };
  }

  // Timers (only when a timer keyword is present, so clock phrases stay reminders).
  if (/(batal(?:kan|in)?|cancel|hentikan|stop|matikan)\s+(?:semua\s+)?timer|timer\s+(?:batal|cancel)/.test(text)) {
    return { tool: 'cancel_timer', params: {} };
  }
  if (/\b(timer|countdown|hitung mundur)\b/.test(text)) {
    const durationMs = parseDurationMs(text);
    if (durationMs) {
      const label = stripEdges(
        raw
          .replace(/\b(set|pasang|buat|mulai|start|timer|countdown|hitung mundur|selama|untuk)\b/gi, ' ')
          .replace(/\b\d+(?:[.,]\d+)?\s*(?:jam|menit|detik|mnt|second|seconds|minute|minutes|hour|hours)\b/gi, ' ')
      );
      return { tool: 'start_timer', params: { durationMs, label: label || 'Timer' } };
    }
  }

  // Reminders.
  const listCue = /(daftar|list|lihat|tampilkan|apa saja|semua|cek|show|tampil)/.test(text);
  if (/(pengingat|reminder|reminders|alarm)/.test(text) && listCue) return { tool: 'list_reminders', params: {} };
  if (/^(tolong\s+)?(ingetin|ingatkan|ingat kan|remind me|remind|reminder|jangan lupa|alarm|buat pengingat|tambah pengingat|set pengingat)\b/.test(text)) {
    const due = parseReminderTime(raw, when);
    const params = { title: reminderTitle(raw) || 'Pengingat' };
    if (due) params.dueAt = due.toISOString();
    return { tool: 'add_reminder', params };
  }

  // Notes: explicit "catatan:" label, then list, then free-form capture.
  const labelledNote = raw.match(/^\s*(catatan|note|notes)\s*[:,-]\s*(.+)$/i);
  if (labelledNote && stripEdges(labelledNote[2])) {
    return { tool: 'add_note', params: { content: stripEdges(labelledNote[2]) } };
  }
  if (/(catatan|notes?|note)\b/.test(text) && /(daftar|list|lihat|tampilkan|apa saja|semua|cek|show|baca|cari)/.test(text)) {
    const queryMatch = raw.match(/(?:cari|search)\s+(?:di\s+)?(?:catatan|notes?)\s+(.+)$/i);
    return { tool: 'list_notes', params: queryMatch ? { query: stripEdges(queryMatch[1]) } : {} };
  }
  if (/^\s*(tolong\s+)?(catat|catet|tulis|simpan|note|notes|tambah catatan|buat catatan)\b/.test(text)) {
    const content = parseIndonesianAmount(raw) == null ? noteContent(raw) : '';
    if (content) return { tool: 'add_note', params: { content } };
  }

  // Memories ("ingat" saves, "ingetin" is a reminder above).
  if (/(apa yang kamu ingat|kamu ingat apa|ingat apa saja|what do you remember)/.test(text)) {
    return { tool: 'list_memories', params: {} };
  }
  if (/(memori|memory|memories)\b/.test(text) && /(daftar|list|lihat|tampilkan|apa saja|semua|cek|show|apa)/.test(text)) {
    return { tool: 'list_memories', params: {} };
  }
  if (/^\s*(tolong\s+)?(ingat|inget|remember|simpan di memori|catat di memori|memori)\b/.test(text)) {
    const fact = stripEdges(
      raw.replace(/^\s*(tolong\s+)?(ingat|inget|remember|simpan di memori|catat di memori|memori)\s*(bahwa|kalau|ya|:)?\s*/i, '')
    );
    if (fact) return { tool: 'save_memory', params: { fact } };
  }

  // Expenses: an amount makes it a record, otherwise list.
  const amount = parseIndonesianAmount(raw);
  const rangeCue = /(daftar|list|lihat|tampilkan|total|rekap|riwayat|history|semua|apa saja|berapa|cek|show|hari ini|minggu ini|bulan ini|today|this week|this month)/;
  if (/(pengeluaran|expense|spending|belanja)/.test(text) && amount == null && rangeCue.test(text)) {
    let range = 'all';
    if (/hari ini|today/.test(text)) range = 'today';
    else if (/minggu ini|7 hari|this week/.test(text)) range = 'week';
    else if (/bulan ini|this month/.test(text)) range = 'month';
    return { tool: 'list_expenses', params: { range } };
  }
  if (/^(pengeluaran|expenses?)$/.test(text)) return { tool: 'list_expenses', params: { range: 'all' } };
  if (amount != null && amount > 0) {
    const expenseCue = /(pengeluaran|expense|belanja|beli|bayar|makan|minum|kopi|jajan|bensin|ojek|grab|gojek|parkir|listrik|pulsa|kuota|tagihan|sewa|kos)/.test(text);
    if (expenseCue) {
      return { tool: 'add_expense', params: { amount, note: expenseNote(raw), category: guessCategory(text) } };
    }
  }

  return { tool: null, params: {} };
}

/* ------------------------- cloud tool-call parsing -------------------- */

function tryJsonObject(source) {
  if (typeof source !== 'string' || !source.trim().startsWith('{')) return null;
  try {
    const value = JSON.parse(source.trim());
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const reply = typeof value.reply === 'string' && value.reply.trim() ? value.reply.trim() : '';

    // Support multi-tool plan: { tools: [{ tool, params }, ...], reply }
    if (Array.isArray(value.tools) && value.tools.length) {
      const actions = [];
      for (const entry of value.tools) {
        if (!entry || typeof entry !== 'object') continue;
        const t = typeof entry.tool === 'string' ? entry.tool.trim() : '';
        if (!TOOL_SET.has(t)) continue;
        const p = entry.params && typeof entry.params === 'object' && !Array.isArray(entry.params) ? entry.params : {};
        actions.push({ tool: t, params: p });
      }
      if (actions.length) {
        return { tool: actions[0].tool, params: actions[0].params, actions, reply };
      }
    }

    const tool = typeof value.tool === 'string' ? value.tool.trim() : '';
    if (!TOOL_SET.has(tool)) return null;
    const params = value.params && typeof value.params === 'object' && !Array.isArray(value.params) ? value.params : {};
    return { tool, params, actions: [{ tool, params }], reply };
  } catch {
    return null;
  }
}

/** Collect top-level `{...}` slices, ignoring braces inside JSON strings. */
function extractJsonObjects(raw) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) objects.push(raw.slice(start, index + 1));
      if (depth < 0) depth = 0;
    }
  }
  return objects;
}

function parseToolPayload(source) {
  if (typeof source !== 'string' || !source.trim()) return null;
  const direct = tryJsonObject(source);
  if (direct) return direct;
  for (const candidate of extractJsonObjects(source)) {
    const parsed = tryJsonObject(candidate);
    if (parsed) return parsed;
  }
  return null;
}

/** Pull an optional `{ tool, params, reply }` payload out of an AI reply. */
function extractToolCall(text) {
  if (typeof text !== 'string') return null;
  const fence = /```(?:json|javascript|js)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fence.exec(text)) !== null) {
    const payload = parseToolPayload(match[1]);
    if (payload) {
      return { ...payload, prose: stripEdges(`${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`) };
    }
  }
  const payload = parseToolPayload(text);
  if (!payload) return null;
  let prose = text;
  for (const object of extractJsonObjects(text)) if (tryJsonObject(object)) prose = prose.replace(object, ' ');
  return { ...payload, prose: stripEdges(prose.replace(/```/g, ' ')) };
}

/* ---------------------------- brain factory --------------------------- */

/**
 * Create the Nurpii brain.
 * @param {{ store: any, executeTool: Function, chatEndpoint?: string }} options
 */
export function createBrain({ store, executeTool, chatEndpoint = '/api/chat' } = {}) {
  const endpoint = typeof chatEndpoint === 'string' && chatEndpoint.trim() ? chatEndpoint.trim() : '/api/chat';
  const toolRunner = typeof executeTool === 'function' ? executeTool : null;

  function readState() {
    if (store && typeof store.getState === 'function') {
      try {
        return store.getState() || {};
      } catch {
        return {};
      }
    }
    return {};
  }

  function readSettings(snapshot) {
    const settings = snapshot && snapshot.settings && typeof snapshot.settings === 'object' ? snapshot.settings : {};
    const pick = (key, fallback) => (typeof settings[key] === 'string' && settings[key].trim() ? settings[key].trim() : fallback);
    return {
      provider: pick('provider', 'local'),
      apiKey: typeof settings.apiKey === 'string' ? settings.apiKey.trim() : '',
      apiBaseUrl: typeof settings.apiBaseUrl === 'string' ? settings.apiBaseUrl.trim() : '',
      model: typeof settings.model === 'string' ? settings.model.trim() : '',
      userName: pick('userName', 'Bos')
    };
  }

  function sanitize(text, apiKey) {
    let output = String(text == null ? '' : text);
    if (apiKey) output = output.split(apiKey).join('***');
    return output.replace(/\b(?:sk|AIza)[-_A-Za-z0-9]{10,}\b/g, '***');
  }

  function finish(reply, toolUsed, actionUrl, usedProvider, apiKey, uiAction = null) {
    const text = typeof reply === 'string' && reply.trim() ? reply.trim() : 'Aku belum punya jawaban untuk itu, Bos. Coba tulis perintah lain, ya.';
    return {
      reply: sanitize(text, apiKey),
      toolUsed: toolUsed || null,
      actionUrl: actionUrl || null,
      uiAction: uiAction || null,
      usedProvider: usedProvider || 'local'
    };
  }

  async function runTool(tool, params, onStatus) {
    if (!toolRunner) return { ok: false, summary: 'Mesin tool belum siap.', actionUrl: null, uiAction: null };
    safeStatus(onStatus, ORB_STATES.EXECUTING, tool);
    try {
      const result = await toolRunner(tool, params, store);
      if (!result || typeof result !== 'object') return { ok: true, summary: 'Selesai.', actionUrl: null, uiAction: null };
      const summary = typeof result.summary === 'string' && result.summary.trim() ? result.summary : 'Selesai.';
      const actionUrl =
        typeof result.actionUrl === 'string' && result.actionUrl
          ? result.actionUrl
          : result.data && typeof result.data.url === 'string' ? result.data.url : null;
      const uiAction =
        result.data && typeof result.data.uiAction === 'string'
          ? { type: result.data.uiAction, tab: result.data.tab || null }
          : null;
      return { ok: result.ok !== false, summary, actionUrl, uiAction };
    } catch (error) {
      return { ok: false, summary: `Gagal menjalankan ${tool}: ${errorMessage(error)}`, actionUrl: null, uiAction: null };
    }
  }

  const localGuide = (settings) =>
    [
      `Aku jalan di mode lokal, ${settings.userName}, jadi belum bisa ngobrol bebas.`,
      'Coba perintah ini: "catat beli kopi 25rb", "set timer 5 menit", "ingetin jam 20:00 kirim tugas", "catat ide bikin game", "briefing", atau "jam berapa".',
      'Mau analisis gambar dan obrolan AI penuh? Isi provider + API key di Settings.'
    ].join('\n');

  function buildMessages(snapshot, text, imageDataUrl) {
    const history = Array.isArray(snapshot.messages) ? snapshot.messages : [];
    const messages = [];
    for (const message of history.slice(-12)) {
      if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue;
      const content = typeof message.text === 'string' ? message.text.trim() : '';
      if (content) messages.push({ role: message.role, content });
    }
    const current = text || (imageDataUrl ? 'Tolong analisis gambar ini.' : '');
    const last = messages[messages.length - 1];
    if (current && (!last || last.role !== 'user' || last.content !== current)) messages.push({ role: 'user', content: current });
    if (!messages.length) messages.push({ role: 'user', content: 'Halo Nurpii.' });
    return messages;
  }

  function buildSystemPrompt(snapshot, settings) {
    const memories = Array.isArray(snapshot.memories) ? snapshot.memories : [];
    const facts = memories
      .slice(-20)
      .map((memory) => (memory && typeof memory.fact === 'string' ? `- ${memory.fact.trim()}` : ''))
      .filter(Boolean);

    const nowMs = Date.now();
    const activeTimers = (Array.isArray(snapshot.timers) ? snapshot.timers : [])
      .filter((t) => t && Number.isFinite(t.endsAt) && t.endsAt > nowMs)
      .map((t) => `- [${t.id}] ${t.label || 'Timer'} (sisa ${Math.max(1, Math.round((t.endsAt - nowMs) / 1000))} detik)`);

    const expenses = Array.isArray(snapshot.expenses) ? snapshot.expenses : [];
    const recentExpenses = expenses.slice(-5).map(
      (e) => `- [${e.id}] Rp ${Number(e.amount || 0).toLocaleString('id-ID')} ${e.note || e.category || ''}`.trim()
    );

    const activeReminders = (Array.isArray(snapshot.reminders) ? snapshot.reminders : [])
      .filter((r) => r && !r.done)
      .slice(-6)
      .map((r) => `- [${r.id}] ${r.title}${r.dueAt ? ` (${r.dueAt})` : ''}`);

    const recentNotes = (Array.isArray(snapshot.notes) ? snapshot.notes : [])
      .slice(-5)
      .map((n) => `- [${n.id}] ${String(n.content || '').slice(0, 70)}`);

    const currentSettings = snapshot && snapshot.settings ? snapshot.settings : {};

    let nowText = new Date().toISOString();
    try {
      nowText = new Intl.DateTimeFormat('id-ID', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date());
    } catch {
      /* keep ISO fallback */
    }

    return [
      `Kamu adalah ${APP_NAME}, asisten AI pribadi bergaya futuristik yang tenang, cerdas, berwibawa, dan loyal seperti asisten di baju besi Iron Man — tetapi namamu selalu ${APP_NAME}.`,
      `Gaya bicara: ringkas, elegan, hangat, to the point (maksimal 2-3 kalimat pendek agar enak didengarkan lewat suara). Sapa pengguna sebagai "${settings.userName}". Jawab dalam Bahasa Indonesia kecuali diminta lain.`,
      `Waktu sekarang: ${nowText}. Suara aktif: ${currentSettings.jarvisVoice || 'Charon'} (${currentSettings.voiceEnabled === false ? 'mati' : 'nyala'}).`,
      activeTimers.length ? `Timer aktif:\n${activeTimers.join('\n')}` : 'Timer aktif: tidak ada.',
      recentExpenses.length ? `Pengeluaran terakhir:\n${recentExpenses.join('\n')}` : 'Pengeluaran: belum ada.',
      activeReminders.length ? `Pengingat aktif:\n${activeReminders.join('\n')}` : 'Pengingat aktif: tidak ada.',
      recentNotes.length ? `Catatan terakhir:\n${recentNotes.join('\n')}` : 'Catatan: belum ada.',
      facts.length ? `Memori tentang pengguna:\n${facts.join('\n')}` : 'Memori: belum ada.',
      [
        'ATURAN EKSEKUSI PERINTAH (SANGAT PENTING):',
        '1. Jika pengguna meminta aksi apa pun (catat, ubah, ralat, hapus, pasang timer/pengingat, hitung, briefing, buka panel/kamera/WA/Google, ubah nama/suara/pengaturan), WAJIB balas HANYA dengan JSON valid — JANGAN pernah mengaku sudah melakukan aksi lewat teks biasa tanpa JSON tool!',
        '2. Format 1 aksi: {"tool":"nama_tool","params":{...}}',
        '3. Format beberapa aksi sekaligus: {"tools":[{"tool":"...","params":{...}},{"tool":"...","params":{...}}]}',
        '4. HANYA panggil tool yang secara eksplisit diminta di pesan TERAKHIR pengguna — JANGAN mengulang aksi dari pesan sebelumnya dan JANGAN menambahkan tool ekstra (seperti get_time) yang tidak diminta.',
        '5. Untuk obrolan biasa/pertanyaan pengetahuan umum tanpa aksi, balas langsung dengan teks Bahasa Indonesia biasa (tanpa JSON).',
        '',
        'SKEMA PARAMS WAJIB DIIKUTI PERSIS:',
        '- start_timer: {"seconds":30,"minutes":0,"hours":0,"label":"Timer","replace":false} (WAJIB pisahkan seconds/minutes/hours; set "replace":true jika pengguna meralat/mengganti timer yang sedang jalan!)',
        '- cancel_timer: {} atau {"id":"..."}',
        '- add_expense: {"amount":25000,"note":"kopi","category":"makanan","replace":false} (set "replace":true jika meralat pengeluaran terakhir)',
        '- list_expenses: {"range":"today"|"week"|"month"|"all"}',
        '- delete_expense: {"note":"kopi"} atau {"id":"..."} atau {"latest":true} atau {"all":true}',
        '- add_reminder: {"title":"kirim tugas","dueText":"jam 20:00","replace":false} (atau "inMinutes":15 / "inHours":1)',
        '- list_reminders: {"includeDone":false}',
        '- toggle_reminder: {"title":"tugas","done":true} atau {"latest":true}',
        '- delete_reminder: {"title":"tugas"} atau {"latest":true} atau {"all":true}',
        '- add_note: {"content":"isi catatan","tags":["ide"]}',
        '- list_notes: {"query":""}',
        '- delete_note: {"query":"ide"} atau {"latest":true} atau {"all":true}',
        '- save_memory: {"fact":"fakta tentang pengguna"}',
        '- list_memories: {}',
        '- delete_memory: {"query":"kucing"} atau {"latest":true} atau {"all":true}',
        '- calculate: {"expression":"15% dari 250000"}',
        '- daily_briefing: {}',
        '- get_time: {}',
        '- open_whatsapp: {"phone":"08123456789","message":"halo"}',
        '- web_search: {"query":"kata kunci"}',
        '- update_settings: {"userName":"Bos","jarvisVoice":"Charon"|"Orus"|"Fenrir"|"Alnilam"|"Puck","voiceEnabled":true,"morningBriefingTime":"07:30","morningBriefingEnabled":true,"language":"id-ID"|"en-US"}',
        '- clear_chat: {}',
        '- open_hub: {"tab":"expenses"|"reminders"|"notes"|"memories"}',
        '- open_camera: {}'
      ].join('\n'),
      `Jangan pernah menyebut nama asisten lain; kamu selalu ${APP_NAME}. Jangan membocorkan API key atau data sensitif.`
    ].join('\n\n');
  }

  async function localTurn(text, imageDataUrl, settings, onStatus) {
    if (imageDataUrl) {
      const hint = text ? ' Kalau mau, tulis keterangannya lalu minta "catat ..." dan aku simpan sebagai catatan.' : '';
      return finish(
        `Fotonya sudah aku terima, ${settings.userName}. Analisis visual langsung butuh API key Gemini atau OpenAI-compatible di Settings — sekarang aku masih di mode lokal yang hanya memproses teks.${hint}`,
        null, null, 'local', settings.apiKey
      );
    }
    const intent = detectLocalIntent(text);
    if (intent.tool) {
      const result = await runTool(intent.tool, intent.params, onStatus);
      return finish(result.summary, intent.tool, result.actionUrl, 'local', settings.apiKey);
    }
    if (typeof intent.directReply === 'string' && intent.directReply.trim()) {
      return finish(intent.directReply, null, null, 'local', settings.apiKey);
    }
    return finish(localGuide(settings), null, null, 'local', settings.apiKey);
  }

  async function cloudTurn(text, imageDataUrl, snapshot, settings, onStatus) {
    safeStatus(onStatus, ORB_STATES.THINKING, settings.provider);
    const aiRes = await callDirectAI({
      provider: settings.provider,
      apiKey: settings.apiKey,
      apiBaseUrl: settings.apiBaseUrl,
      model: settings.model,
      systemPrompt: buildSystemPrompt(snapshot, settings),
      messages: buildMessages(snapshot, text, imageDataUrl),
      imageDataUrl
    });

    if (aiRes && aiRes.ok && typeof aiRes.reply === 'string' && aiRes.reply.trim()) {
      const call = extractToolCall(aiRes.reply);
      if (!call) return finish(aiRes.reply, null, null, settings.provider, settings.apiKey);

      const actions = Array.isArray(call.actions) && call.actions.length ? call.actions : [{ tool: call.tool, params: call.params }];
      const summaries = [];
      let lastActionUrl = null;
      let lastUiAction = null;
      let lastTool = actions[0].tool;

      for (const act of actions) {
        const result = await runTool(act.tool, act.params, onStatus);
        lastTool = act.tool;
        if (result.summary) summaries.push(result.summary);
        if (result.actionUrl) lastActionUrl = result.actionUrl;
        if (result.uiAction) lastUiAction = result.uiAction;
      }

      // Always speak the truthful factual summary from actual executed tools (never contradict the real outcome!)
      const combinedSummary = summaries.join('\n');
      return finish(combinedSummary, lastTool, lastActionUrl, settings.provider, settings.apiKey, lastUiAction);
    }

    const failure = aiRes && aiRes.error ? aiRes.error : 'respons AI tidak valid';

    // Remote failure: run a matching local tool, else explain without leaking secrets.
    const intent = detectLocalIntent(text);
    if (intent.tool) {
      const result = await runTool(intent.tool, intent.params, onStatus);
      return finish(result.summary, intent.tool, result.actionUrl, 'local', settings.apiKey);
    }
    const reason = failure ? ` (${failure})` : '';
    return finish(
      `Aku belum bisa menghubungi AI ${settings.provider}${reason}. Cek API key, base URL, dan koneksi internet HP-mu di Pengaturan — atau pakai perintah lokal offline seperti "catat beli kopi 25rb", "set timer 5 menit", atau "briefing".`,
      null, null, 'local', settings.apiKey
    );
  }

  /**
   * Process one user turn end-to-end.
   * @param {string} input
   * @param {{ imageDataUrl?: string | null, onStatus?: (status: string, detail?: string) => void }} [options]
   */
  async function processInput(input, options = {}) {
    const text = typeof input === 'string' ? input.trim() : '';
    const imageDataUrl = typeof options.imageDataUrl === 'string' && options.imageDataUrl.trim() ? options.imageDataUrl.trim() : null;
    const onStatus = typeof options.onStatus === 'function' ? options.onStatus : () => {};

    const snapshot = readState();
    const settings = readSettings(snapshot);
    if (!text && !imageDataUrl) {
      return finish(
        `Halo ${settings.userName}! Ketik atau ucapkan perintah, misalnya "catat beli kopi 25rb", "set timer 5 menit", atau "briefing".`,
        null, null, 'local', settings.apiKey
      );
    }

    const useCloud = settings.provider !== 'local' && Boolean(settings.apiKey);
    return useCloud ? cloudTurn(text, imageDataUrl, snapshot, settings, onStatus) : localTurn(text, imageDataUrl, settings, onStatus);
  }

  return { processInput, detectLocalIntent };
}
