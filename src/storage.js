/**
 * Nurpii Storage — persisted state store (browser localStorage + optional LAN sync)
 *
 * Pure ES module. Safe to import in Node.js (never touches `window`/`localStorage`
 * unless they actually exist).
 */

import {
  STORAGE_KEY,
  DEFAULT_PORT,
  DEFAULT_SETTINGS,
  createInitialState
} from './contracts.js';

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  try {
    if (typeof structuredClone === 'function') return structuredClone(value);
  } catch {
    /* fall through to JSON clone */
  }
  return JSON.parse(JSON.stringify(value));
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !value) return false;
  const time = Date.parse(value);
  return Number.isFinite(time);
}

/**
 * Collision-safe id generator. Uses `crypto.randomUUID()` when available and
 * falls back to a timestamp + random suffix.
 * @param {string} [prefix]
 * @returns {string}
 */
function makeId(prefix = 'id') {
  const tag = prefix ? `${prefix}_` : '';
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return `${tag}${globalThis.crypto.randomUUID()}`;
    }
  } catch {
    /* ignore and use fallback */
  }
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  const rand2 = Math.random().toString(36).slice(2, 6);
  return `${tag}${stamp}_${rand}${rand2}`;
}

function getDefaultStorage() {
  try {
    if (typeof window !== 'undefined' && window && window.localStorage) return window.localStorage;
  } catch {
    /* access denied (private mode / sandbox) */
  }
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch {
    /* ignore */
  }
  return null;
}

function resolveSyncUrl(explicit) {
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  try {
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return `${location.origin}/api/state`;
    }
  } catch {
    /* ignore */
  }
  return `http://localhost:${DEFAULT_PORT}/api/state`;
}

/* ------------------------------------------------------------------ */
/* Sanitising / normalising persisted data                             */
/* ------------------------------------------------------------------ */

function sanitizeSettings(input) {
  const out = {};
  if (!isPlainObject(input)) return out;
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in input)) continue;
    const value = input[key];
    if (typeof fallback === 'boolean') {
      if (typeof value === 'boolean') out[key] = value;
    } else if (typeof fallback === 'number') {
      const num = Number(value);
      if (Number.isFinite(num)) out[key] = num;
    } else if (typeof fallback === 'string') {
      if (typeof value === 'string') out[key] = value;
    }
  }
  return out;
}

function sanitizeExpense(item) {
  if (!isPlainObject(item)) return null;
  const amount = Number(item.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return {
    id: typeof item.id === 'string' && item.id ? item.id : makeId('exp'),
    amount,
    category: typeof item.category === 'string' && item.category.trim() ? item.category.trim() : 'lainnya',
    note: typeof item.note === 'string' ? item.note : '',
    createdAt: isValidDateString(item.createdAt) ? item.createdAt : new Date().toISOString()
  };
}

function sanitizeReminder(item) {
  if (!isPlainObject(item)) return null;
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  if (!title) return null;
  return {
    id: typeof item.id === 'string' && item.id ? item.id : makeId('rem'),
    title,
    dueAt: isValidDateString(item.dueAt) ? item.dueAt : null,
    done: item.done === true,
    createdAt: isValidDateString(item.createdAt) ? item.createdAt : new Date().toISOString()
  };
}

function sanitizeNote(item) {
  if (!isPlainObject(item)) return null;
  const content = typeof item.content === 'string' ? item.content.trim() : '';
  if (!content) return null;
  const tags = Array.isArray(item.tags)
    ? item.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim())
    : [];
  return {
    id: typeof item.id === 'string' && item.id ? item.id : makeId('note'),
    content,
    tags,
    createdAt: isValidDateString(item.createdAt) ? item.createdAt : new Date().toISOString()
  };
}

function sanitizeMemory(item) {
  if (!isPlainObject(item)) return null;
  const fact = typeof item.fact === 'string' ? item.fact.trim() : '';
  if (!fact) return null;
  return {
    id: typeof item.id === 'string' && item.id ? item.id : makeId('mem'),
    fact,
    createdAt: isValidDateString(item.createdAt) ? item.createdAt : new Date().toISOString()
  };
}

function sanitizeMessage(item) {
  if (!isPlainObject(item)) return null;
  if (typeof item.text !== 'string') return null;
  const role = item.role === 'user' || item.role === 'system' ? item.role : 'assistant';
  const message = {
    id: typeof item.id === 'string' && item.id ? item.id : makeId('msg'),
    role,
    text: item.text,
    createdAt: isValidDateString(item.createdAt) ? item.createdAt : new Date().toISOString(),
    toolUsed: typeof item.toolUsed === 'string' && item.toolUsed ? item.toolUsed : null
  };
  if (typeof item.imageDataUrl === 'string' && item.imageDataUrl) {
    message.imageDataUrl = item.imageDataUrl;
  }
  return message;
}

function sanitizeTimer(item) {
  if (!isPlainObject(item)) return null;
  const durationMs = Number(item.durationMs);
  const endsAt = Number(item.endsAt);
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  if (!Number.isFinite(endsAt) || endsAt <= 0) return null;
  return {
    id: typeof item.id === 'string' && item.id ? item.id : makeId('tmr'),
    label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : 'Timer',
    durationMs,
    endsAt
  };
}

function sanitizeCollection(value, sanitizer) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const entry of value) {
    const clean = sanitizer(entry);
    if (clean) out.push(clean);
  }
  return out;
}

/**
 * Merge arbitrary persisted data onto a fresh initial state so newly added
 * settings keys (or missing collections) never break old saved data.
 * @param {any} raw
 */
function normalizeState(raw) {
  const base = createInitialState();
  if (!isPlainObject(raw)) return base;

  const state = { ...base };
  state.settings = {
    ...base.settings,
    ...sanitizeSettings(raw.settings)
  };
  // Auto-migrate retired Gemini 2.5 Flash model to active Gemini 3.5 Flash Lite
  if (state.settings.provider === 'gemini' && /^gemini-2\.5-flash$/i.test(state.settings.model || '')) {
    state.settings.model = 'gemini-3.5-flash-lite';
  }
  state.expenses = sanitizeCollection(raw.expenses, sanitizeExpense);
  state.reminders = sanitizeCollection(raw.reminders, sanitizeReminder);
  state.notes = sanitizeCollection(raw.notes, sanitizeNote);
  state.memories = sanitizeCollection(raw.memories, sanitizeMemory);
  state.timers = sanitizeCollection(raw.timers, sanitizeTimer);
  state.messages = Array.isArray(raw.messages)
    ? sanitizeCollection(raw.messages, sanitizeMessage)
    : base.messages;
  state.updatedAt = isValidDateString(raw.updatedAt) ? raw.updatedAt : base.updatedAt;
  return state;
}

/* ------------------------------------------------------------------ */
/* Fetch helper                                                        */
/* ------------------------------------------------------------------ */

async function fetchWithTimeout(url, init, timeoutMs) {
  if (typeof fetch !== 'function') throw new Error('fetch tidak tersedia');
  if (typeof AbortController === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }, timeoutMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  return fetch(url, init);
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

/**
 * @param {{ storage?: Storage | null, syncUrl?: string }} [options]
 */
export function createStore(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const storage = opts.storage !== undefined ? opts.storage : getDefaultStorage();
  const syncUrl = resolveSyncUrl(opts.syncUrl);
  const listeners = new Set();

  let syncTimer = null;
  let syncing = false;

  function loadState() {
    if (!storage || typeof storage.getItem !== 'function') return createInitialState();
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return createInitialState();
      return normalizeState(JSON.parse(raw));
    } catch {
      return createInitialState();
    }
  }

  let state = loadState();

  function persist() {
    if (!storage || typeof storage.setItem !== 'function') return;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* quota exceeded / storage disabled — keep working in memory */
    }
  }

  function notify() {
    for (const listener of Array.from(listeners)) {
      try {
        listener(state);
      } catch {
        /* a broken listener must never break the store */
      }
    }
  }

  function commit(nextState, { sync = true } = {}) {
    state = nextState;
    state.updatedAt = new Date().toISOString();
    persist();
    notify();
    if (sync) scheduleSync();
    return state;
  }

  function scheduleSync(delay = 900) {
    if (typeof setTimeout !== 'function') return;
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (!state.settings || state.settings.serverSyncEnabled === false) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncToServer().catch(() => {});
    }, delay);
    if (syncTimer && typeof syncTimer.unref === 'function') syncTimer.unref();
  }

  function getState() {
    return state;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function update(mutator) {
    if (typeof mutator !== 'function') return state;
    let draft;
    try {
      draft = clone(state);
    } catch {
      draft = normalizeState(state);
    }
    try {
      mutator(draft);
    } catch {
      return state;
    }
    return commit(normalizeState(draft));
  }

  function updateSettings(patch) {
    const clean = sanitizeSettings(patch);
    update((draft) => {
      draft.settings = { ...(draft.settings || {}), ...clean };
    });
    return state;
  }

  function addMessage(msg) {
    const input = isPlainObject(msg) ? msg : {};
    const message = {
      id: makeId('msg'),
      role: input.role === 'user' || input.role === 'system' ? input.role : 'assistant',
      text: typeof input.text === 'string' ? input.text : String(input.text ?? ''),
      createdAt: new Date().toISOString(),
      toolUsed: typeof input.toolUsed === 'string' && input.toolUsed ? input.toolUsed : null
    };
    if (typeof input.imageDataUrl === 'string' && input.imageDataUrl) {
      message.imageDataUrl = input.imageDataUrl;
    }
    update((draft) => {
      if (!Array.isArray(draft.messages)) draft.messages = [];
      draft.messages.push(message);
      const MAX_MESSAGES = 500;
      if (draft.messages.length > MAX_MESSAGES) {
        draft.messages.splice(0, draft.messages.length - MAX_MESSAGES);
      }
    });
    return message;
  }

  function clearMessages() {
    update((draft) => {
      draft.messages = [];
    });
  }

  function exportJson() {
    const safeCopy = clone(state);
    if (safeCopy && safeCopy.settings) {
      safeCopy.settings.apiKey = '';
    }
    return JSON.stringify(safeCopy, null, 2);
  }

  function importJson(raw) {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { ok: false, error: 'Data kosong atau bukan teks JSON.' };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return { ok: false, error: `JSON tidak valid: ${err && err.message ? err.message : 'parse error'}` };
    }
    const candidate =
      isPlainObject(parsed) && isPlainObject(parsed.state) && !('settings' in parsed) && !('expenses' in parsed)
        ? parsed.state
        : parsed;
    if (!isPlainObject(candidate)) {
      return { ok: false, error: 'Struktur state tidak dikenali.' };
    }
    commit(normalizeState(candidate), { sync: false });
    return { ok: true };
  }

  async function syncToServer() {
    if (typeof fetch !== 'function' || !syncUrl || syncing) return false;
    syncing = true;
    try {
      const response = await fetchWithTimeout(
        syncUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state)
        },
        7000
      );
      return !!(response && response.ok);
    } catch {
      return false;
    } finally {
      syncing = false;
    }
  }

  async function syncFromServer() {
    if (typeof fetch !== 'function' || !syncUrl) return false;
    try {
      const response = await fetchWithTimeout(
        syncUrl,
        { method: 'GET', headers: { Accept: 'application/json' } },
        7000
      );
      if (!response || !response.ok) return false;
      const payload = await response.json();
      const raw =
        isPlainObject(payload) && Object.prototype.hasOwnProperty.call(payload, 'state') ? payload.state : payload;
      if (!isPlainObject(raw)) return false;
      const hasKnownKey = ['settings', 'expenses', 'reminders', 'notes', 'memories', 'messages', 'timers'].some(
        (key) => key in raw
      );
      if (!hasKnownKey) return false;
      commit(normalizeState(raw), { sync: false });
      return true;
    } catch {
      return false;
    }
  }

  return {
    getState,
    subscribe,
    update,
    updateSettings,
    addMessage,
    clearMessages,
    exportJson,
    importJson,
    syncFromServer,
    syncToServer
  };
}

export { makeId as createId };
