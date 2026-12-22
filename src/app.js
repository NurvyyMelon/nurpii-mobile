/**
 * Nurpii Mobile Main App Controller (Standalone Android APK & PWA)
 * Zero laptop server required: runs offline tools locally, direct HTTPS AI calls via CapacitorHttp/fetch,
 * and native Android LocalNotifications for timers, reminders & daily morning briefings.
 */

import { APP_NAME, DEFAULT_SETTINGS, ORB_STATES, PROVIDER_PRESETS } from './contracts.js';
import { createStore } from './storage.js';
import { executeTool, formatDuration, formatRupiah } from './tools.js';
import { createBrain } from './brain.js';
import { createVoiceEngine } from './voice.js';
import { createNurpiiOrb } from './orb.js';
import {
  isNativeAndroid,
  initNativeNotifications,
  syncNativeAlarms
} from './native-bridge.js';

const STATE_LABELS = Object.freeze({
  [ORB_STATES.IDLE]: 'Siaga',
  [ORB_STATES.LISTENING]: 'Mendengarkan',
  [ORB_STATES.THINKING]: 'Berpikir',
  [ORB_STATES.SPEAKING]: 'Berbicara',
  [ORB_STATES.EXECUTING]: 'Mengeksekusi',
  [ORB_STATES.ERROR]: 'Kendala'
});

const TOOL_LABELS = Object.freeze({
  add_expense: 'Pengeluaran',
  list_expenses: 'Ringkasan Pengeluaran',
  delete_expense: 'Hapus Pengeluaran',
  add_reminder: 'Pengingat',
  list_reminders: 'Daftar Pengingat',
  toggle_reminder: 'Status Pengingat',
  delete_reminder: 'Hapus Pengingat',
  start_timer: 'Timer',
  cancel_timer: 'Batalkan Timer',
  add_note: 'Catatan',
  list_notes: 'Daftar Catatan',
  delete_note: 'Hapus Catatan',
  save_memory: 'Memori',
  list_memories: 'Daftar Memori',
  delete_memory: 'Hapus Memori',
  calculate: 'Kalkulator',
  daily_briefing: 'Briefing Harian',
  get_time: 'Waktu',
  open_whatsapp: 'WhatsApp',
  web_search: 'Cari Web',
  update_settings: 'Pengaturan',
  clear_chat: 'Bersihkan Chat',
  open_hub: 'Second Brain',
  open_camera: 'Kamera Vision'
});

const PROVIDER_BADGES = Object.freeze({
  local: 'Offline',
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  openai_compat: 'Direct AI'
});

const $ = (id) => document.getElementById(id);

function vibrate(pattern, enabled) {
  if (!enabled) return;
  try {
    if (navigator && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    /* ignore */
  }
}

function formatClock(date = new Date()) {
  return date.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function formatTimestamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function formatDueDate(iso) {
  if (!iso) return 'Tanpa jadwal';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Tanpa jadwal';
  return d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function appendFormattedText(container, rawText) {
  const lines = String(rawText || '').split('\n');
  lines.forEach((line, idx) => {
    const p = document.createElement('p');
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        p.appendChild(strong);
      } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        const code = document.createElement('code');
        code.textContent = part.slice(1, -1);
        p.appendChild(code);
      } else {
        p.appendChild(document.createTextNode(part));
      }
    }
    if (!p.childNodes.length && idx < lines.length - 1) {
      p.textContent = '\u00A0';
    }
    container.appendChild(p);
  });
}

function boot() {
  const dom = {
    statusText: $('status-text'),
    clockReadout: $('clock-readout'),
    btnTtsToggle: $('btn-tts-toggle'),
    btnCamera: $('btn-camera'),
    btnHub: $('btn-hub'),
    btnSettings: $('btn-settings'),
    orbTrigger: $('orb-trigger'),
    orbCanvas: $('nurpii-orb-canvas'),
    orbStateLabel: $('orb-state-label'),
    liveTranscript: $('live-transcript'),
    activeTimersBar: $('active-timers-bar'),
    chatFeed: $('chat-feed'),
    quickChips: $('quick-chips'),
    commandForm: $('command-form'),
    commandInput: $('command-input'),
    btnMic: $('btn-mic'),
    btnSend: $('btn-send'),
    drawerBackdrop: $('drawer-backdrop'),
    hubDrawer: $('hub-drawer'),
    btnHubClose: $('btn-hub-close'),
    hubSummary: $('hub-summary'),
    hubContent: $('hub-content'),
    visionModal: $('vision-modal'),
    btnVisionClose: $('btn-vision-close'),
    visionVideo: $('vision-video'),
    visionCanvas: $('vision-canvas'),
    visionPreview: $('vision-preview'),
    visionFileInput: $('vision-file-input'),
    visionPromptInput: $('vision-prompt-input'),
    btnVisionCapture: $('btn-vision-capture'),
    btnVisionRetake: $('btn-vision-retake'),
    btnVisionSend: $('btn-vision-send'),
    settingsModal: $('settings-modal'),
    btnSettingsClose: $('btn-settings-close'),
    settingsForm: $('settings-form'),
    btnTestVoice: $('btn-test-voice'),
    btnExportData: $('btn-export-data'),
    btnImportData: $('btn-import-data'),
    importFileInput: $('import-file-input'),
    btnClearChat: $('btn-clear-chat'),
    settingsStatus: $('settings-status'),
    toast: $('toast')
  };

  const store = createStore();
  const brain = createBrain({ store, executeTool });
  const orb = createNurpiiOrb(dom.orbCanvas);
  orb.start();

  let isProcessing = false;
  let isListening = false;
  let activeHubTab = 'expenses';
  let toastTimer = null;
  let visionStream = null;
  let capturedImageDataUrl = null;
  let alarmSyncTimer = null;
  const actionUrlByMsgId = new Map();

  function showToast(message, durationMs = 2800) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    dom.toast.classList.add('is-open');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.toast.classList.remove('is-open');
      dom.toast.textContent = '';
    }, durationMs);
  }

  function setOrbUiState(nextState, customLabel) {
    orb.setState(nextState);
    if (dom.orbStateLabel) {
      dom.orbStateLabel.dataset.state = nextState;
      dom.orbStateLabel.textContent = customLabel || STATE_LABELS[nextState] || 'Siaga';
    }
    const listeningNow = nextState === ORB_STATES.LISTENING;
    isListening = listeningNow;
    if (dom.btnMic) {
      dom.btnMic.setAttribute('aria-pressed', String(listeningNow));
      dom.btnMic.classList.toggle('is-listening', listeningNow);
    }
    if (dom.orbTrigger) {
      dom.orbTrigger.setAttribute(
        'aria-label',
        listeningNow ? 'Hentikan mendengarkan' : 'Bicara dengan Nurpii'
      );
    }
  }

  function updateTopStatus() {
    const { settings } = store.getState();
    const providerTag = PROVIDER_BADGES[settings.provider] || 'Offline';
    const wakeTag = settings.wakeWordEnabled ? ' · Wake' : '';
    if (dom.statusText) {
      dom.statusText.textContent = `${APP_NAME} · ${providerTag}${wakeTag}`;
    }
    if (dom.btnTtsToggle) {
      dom.btnTtsToggle.setAttribute('aria-pressed', String(Boolean(settings.voiceEnabled)));
      dom.btnTtsToggle.classList.toggle('is-active', Boolean(settings.voiceEnabled));
    }
  }

  function updateClock() {
    if (dom.clockReadout) dom.clockReadout.textContent = formatClock(new Date());
  }

  function scheduleNativeAlarmSync() {
    if (!isNativeAndroid()) return;
    clearTimeout(alarmSyncTimer);
    alarmSyncTimer = setTimeout(() => {
      syncNativeAlarms(store.getState()).catch(() => {});
    }, 350);
  }

  /* ---------------------------- Voice Engine ---------------------------- */

  const voice = createVoiceEngine({
    getSettings: () => store.getState().settings,
    onTranscript: (text, isFinal) => {
      if (dom.liveTranscript) dom.liveTranscript.textContent = text;
      if (isFinal && text && text.trim()) {
        const spoken = text.trim();
        voice.stopListening();
        handleCommand(spoken);
      }
    },
    onWakeWord: (commandAfterWake) => {
      const { hapticsEnabled } = store.getState().settings;
      voice.playChime('wake');
      vibrate([25, 40, 25], hapticsEnabled);
      if (commandAfterWake && commandAfterWake.trim()) {
        if (dom.liveTranscript) dom.liveTranscript.textContent = commandAfterWake.trim();
        handleCommand(commandAfterWake.trim());
      } else {
        showToast('Nurpii mendengarkan…');
        voice.startListening();
      }
    },
    onStateChange: (vState) => {
      if (vState === 'listening') setOrbUiState(ORB_STATES.LISTENING);
      else if (vState === 'speaking') setOrbUiState(ORB_STATES.SPEAKING);
      else if (!isProcessing) setOrbUiState(ORB_STATES.IDLE);
    },
    onAudioLevel: (level) => orb.setAudioLevel(level),
    onError: (msg) => {
      if (msg) showToast(msg, 3400);
      if (!isProcessing) setOrbUiState(ORB_STATES.IDLE);
    }
  });

  function syncWakeWordMode() {
    const { wakeWordEnabled } = store.getState().settings;
    if (wakeWordEnabled && voice.isSttSupported()) voice.startWakeWordMode();
    else voice.stopWakeWordMode();
  }

  /* ------------------------------ Chat Feed ----------------------------- */

  function renderChatFeed() {
    if (!dom.chatFeed) return;
    const { messages } = store.getState();
    dom.chatFeed.textContent = '';

    if (!messages.length) {
      const empty = document.createElement('div');
      empty.className = 'chat-empty';
      empty.textContent = 'Belum ada percakapan. Ketuk inti atau ketik perintah di bawah.';
      dom.chatFeed.appendChild(empty);
      return;
    }

    for (const msg of messages.slice(-40)) {
      const bubble = document.createElement('article');
      bubble.dataset.role = msg.role;
      bubble.className = `msg-${msg.role}`;

      if (msg.toolUsed) {
        const badge = document.createElement('span');
        badge.className = 'tool-badge';
        badge.textContent = TOOL_LABELS[msg.toolUsed] || msg.toolUsed;
        bubble.appendChild(badge);
      }

      if (msg.imageDataUrl) {
        const img = document.createElement('img');
        img.src = msg.imageDataUrl;
        img.alt = 'Gambar untuk Nurpii';
        bubble.appendChild(img);
      }

      appendFormattedText(bubble, msg.text);

      const actionUrl = actionUrlByMsgId.get(msg.id);
      if (actionUrl && /^https?:\/\//i.test(actionUrl)) {
        const linkWrap = document.createElement('p');
        const a = document.createElement('a');
        a.href = actionUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = msg.toolUsed === 'open_whatsapp' ? 'Buka WhatsApp →' : 'Buka Tautan →';
        linkWrap.appendChild(a);
        bubble.appendChild(linkWrap);
      }

      const time = document.createElement('time');
      time.className = 'msg-time';
      time.dateTime = msg.createdAt;
      time.textContent = formatTimestamp(msg.createdAt);
      bubble.appendChild(time);

      dom.chatFeed.appendChild(bubble);
    }

    dom.chatFeed.scrollTop = dom.chatFeed.scrollHeight;
  }

  /* --------------------------- Active Timers ---------------------------- */

  function renderTimersAndCheckExpiry() {
    const timers = store.getState().timers || [];
    const now = Date.now();
    const expired = [];
    const active = [];

    for (const t of timers) {
      if (t.endsAt <= now) expired.push(t);
      else active.push(t);
    }

    if (expired.length) {
      store.update((draft) => {
        draft.timers = draft.timers.filter((t) => t.endsAt > now);
      });
      for (const t of expired) {
        const notice = `Timer selesai: ${t.label}!`;
        store.addMessage({ role: 'system', text: notice, toolUsed: 'start_timer' });
        voice.playChime('alert');
        vibrate([120, 60, 120, 60, 180], store.getState().settings.hapticsEnabled);
        showToast(notice, 5000);
        if (store.getState().settings.voiceEnabled) {
          voice.speak(`Bos, timer ${t.label} sudah selesai.`);
        }
      }
    }

    if (!dom.activeTimersBar) return;
    dom.activeTimersBar.textContent = '';
    for (const t of active) {
      const remaining = Math.max(0, t.endsAt - now);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.title = 'Ketuk untuk batalkan timer';
      pill.textContent = `${t.label} · ${formatDuration(remaining)}`;
      pill.addEventListener('click', () => {
        store.update((draft) => {
          draft.timers = draft.timers.filter((item) => item.id !== t.id);
        });
        showToast(`Timer "${t.label}" dibatalkan.`);
      });
      dom.activeTimersBar.appendChild(pill);
    }
  }

  /* -------------------------- Command Pipeline -------------------------- */

  async function handleCommand(rawText, { imageDataUrl = null } = {}) {
    const text = String(rawText || '').trim();
    if (!text && !imageDataUrl) return;
    if (isProcessing) {
      showToast('Tunggu sebentar, Nurpii masih memproses perintah sebelumnya.');
      return;
    }

    const { settings } = store.getState();
    isProcessing = true;
    voice.stopSpeaking();
    if (dom.btnSend) dom.btnSend.disabled = true;
    if (dom.liveTranscript) dom.liveTranscript.textContent = text || 'Menganalisis gambar…';

    store.addMessage({
      role: 'user',
      text: text || 'Tolong analisis gambar ini.',
      toolUsed: null,
      imageDataUrl: imageDataUrl || undefined
    });

    voice.playChime('ack');
    vibrate(15, settings.hapticsEnabled);
    setOrbUiState(ORB_STATES.THINKING);

    try {
      const result = await brain.processInput(text, {
        imageDataUrl,
        onStatus: (status, detail) => {
          const label =
            status === ORB_STATES.EXECUTING && detail
              ? TOOL_LABELS[detail] || 'Mengeksekusi'
              : STATE_LABELS[status];
          setOrbUiState(status, label);
        }
      });

      const assistantMsg = store.addMessage({
        role: 'assistant',
        text: result.reply,
        toolUsed: result.toolUsed || null
      });
      if (result.actionUrl) {
        actionUrlByMsgId.set(assistantMsg.id, result.actionUrl);
        renderChatFeed();
        try {
          if (/^https?:\/\//i.test(result.actionUrl)) {
            window.open(result.actionUrl, '_blank', 'noopener,noreferrer');
          }
        } catch {
          /* link still clickable inside chat bubble */
        }
      }
      if (result.uiAction) {
        if (result.uiAction.type === 'open_hub') {
          activeHubTab = result.uiAction.tab || 'expenses';
          openHub();
        } else if (result.uiAction.type === 'open_camera') {
          openVisionModal();
        }
      }

      voice.playChime('done');
      vibrate([12, 24, 18], store.getState().settings.hapticsEnabled);

      if (store.getState().settings.voiceEnabled) {
        await voice.speak(result.reply);
      }
      setOrbUiState(ORB_STATES.IDLE);
      if (dom.liveTranscript) dom.liveTranscript.textContent = '';
    } catch (err) {
      const msg = err && err.message ? err.message : 'Terjadi kendala saat memproses perintah.';
      store.addMessage({ role: 'assistant', text: `Maaf Bos, ${msg}`, toolUsed: null });
      voice.playChime('error');
      setOrbUiState(ORB_STATES.ERROR);
      setTimeout(() => {
        if (!isProcessing) setOrbUiState(ORB_STATES.IDLE);
      }, 1800);
    } finally {
      isProcessing = false;
      if (dom.btnSend) dom.btnSend.disabled = false;
    }
  }

  /* ------------------------- Second Brain Drawer ------------------------ */

  function makeEmpty(text) {
    const el = document.createElement('div');
    el.className = 'hub-empty';
    el.textContent = text;
    return el;
  }

  function makeDeleteButton(onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hub-delete';
    btn.textContent = 'Hapus';
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderHub() {
    if (!dom.hubContent || !dom.hubSummary) return;
    const state = store.getState();
    dom.hubSummary.textContent = '';
    dom.hubContent.textContent = '';

    document.querySelectorAll('[data-hub-tab]').forEach((btn) => {
      const active = btn.dataset.hubTab === activeHubTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (activeHubTab === 'expenses') {
      const items = [...state.expenses].reverse();
      const todayIso = new Date().toISOString().slice(0, 10);
      let totalAll = 0;
      let totalToday = 0;
      for (const e of items) {
        totalAll += e.amount;
        if (String(e.createdAt || '').startsWith(todayIso)) totalToday += e.amount;
      }
      const s1 = document.createElement('span');
      s1.append('Hari ini: ');
      const b1 = document.createElement('strong');
      b1.textContent = formatRupiah(totalToday);
      s1.appendChild(b1);

      const s2 = document.createElement('span');
      s2.append('Total: ');
      const b2 = document.createElement('strong');
      b2.textContent = formatRupiah(totalAll);
      s2.appendChild(b2);
      dom.hubSummary.append(s1, s2);

      if (!items.length) {
        dom.hubContent.appendChild(makeEmpty('Belum ada pengeluaran. Coba bilang "Catat beli kopi 25rb".'));
        return;
      }

      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'hub-item';
        const head = document.createElement('div');
        head.className = 'hub-item-head';
        const title = document.createElement('strong');
        title.textContent = item.note || item.category;
        const amount = document.createElement('span');
        amount.className = 'hub-amount';
        amount.textContent = formatRupiah(item.amount);
        head.append(title, amount);

        const meta = document.createElement('div');
        meta.className = 'hub-item-head';
        const info = document.createElement('span');
        info.className = 'hub-meta';
        info.textContent = `${item.category} · ${formatDueDate(item.createdAt)}`;
        const del = makeDeleteButton(async () => {
          await executeTool('delete_expense', { id: item.id }, store);
          showToast('Pengeluaran dihapus.');
        });
        meta.append(info, del);
        card.append(head, meta);
        dom.hubContent.appendChild(card);
      }
      return;
    }

    if (activeHubTab === 'reminders') {
      const items = [...state.reminders].reverse();
      const openCount = items.filter((r) => !r.done).length;
      const summarySpan = document.createElement('span');
      summarySpan.append('Aktif: ');
      const b = document.createElement('strong');
      b.textContent = `${openCount} / ${items.length}`;
      summarySpan.appendChild(b);
      dom.hubSummary.appendChild(summarySpan);

      if (!items.length) {
        dom.hubContent.appendChild(makeEmpty('Belum ada pengingat. Coba "Ingetin jam 20:00 kirim tugas".'));
        return;
      }

      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'hub-item';
        const head = document.createElement('div');
        head.className = 'hub-item-head';
        const title = document.createElement('strong');
        title.textContent = item.done ? `[Selesai] ${item.title}` : item.title;
        if (item.done) title.style.opacity = '0.55';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.textContent = item.done ? 'Buka' : 'Selesai';
        toggleBtn.style.borderColor = 'rgba(34, 211, 238, 0.35)';
        toggleBtn.style.background = 'rgba(34, 211, 238, 0.08)';
        toggleBtn.style.color = '#A5F3FC';
        toggleBtn.addEventListener('click', async () => {
          await executeTool('toggle_reminder', { id: item.id }, store);
        });
        head.append(title, toggleBtn);

        const meta = document.createElement('div');
        meta.className = 'hub-item-head';
        const info = document.createElement('span');
        info.className = 'hub-meta';
        info.textContent = formatDueDate(item.dueAt);
        const del = makeDeleteButton(async () => {
          await executeTool('delete_reminder', { id: item.id }, store);
          showToast('Pengingat dihapus.');
        });
        meta.append(info, del);
        card.append(head, meta);
        dom.hubContent.appendChild(card);
      }
      return;
    }

    if (activeHubTab === 'notes') {
      const items = [...state.notes].reverse();
      const s = document.createElement('span');
      s.append('Total catatan: ');
      const b = document.createElement('strong');
      b.textContent = String(items.length);
      s.appendChild(b);
      dom.hubSummary.appendChild(s);

      if (!items.length) {
        dom.hubContent.appendChild(makeEmpty('Belum ada catatan. Coba "Catat ide fitur baru".'));
        return;
      }

      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'hub-item';
        const text = document.createElement('p');
        text.textContent = item.content;
        card.appendChild(text);

        if (item.tags && item.tags.length) {
          const tagRow = document.createElement('div');
          for (const tag of item.tags) {
            const chip = document.createElement('span');
            chip.className = 'hub-tag';
            chip.textContent = `#${tag}`;
            tagRow.appendChild(chip);
          }
          card.appendChild(tagRow);
        }

        const meta = document.createElement('div');
        meta.className = 'hub-item-head';
        const info = document.createElement('span');
        info.className = 'hub-meta';
        info.textContent = formatDueDate(item.createdAt);
        const del = makeDeleteButton(async () => {
          await executeTool('delete_note', { id: item.id }, store);
          showToast('Catatan dihapus.');
        });
        meta.append(info, del);
        card.append(meta);
        dom.hubContent.appendChild(card);
      }
      return;
    }

    const items = [...state.memories].reverse();
    const s = document.createElement('span');
    s.append('Fakta tersimpan: ');
    const b = document.createElement('strong');
    b.textContent = String(items.length);
    s.appendChild(b);
    dom.hubSummary.appendChild(s);

    if (!items.length) {
      dom.hubContent.appendChild(makeEmpty('Belum ada memori pribadi. Coba "Ingat nama kucingku Mochi".'));
      return;
    }

    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'hub-item';
      const text = document.createElement('p');
      text.textContent = item.fact;
      const meta = document.createElement('div');
      meta.className = 'hub-item-head';
      const info = document.createElement('span');
      info.className = 'hub-meta';
      info.textContent = formatDueDate(item.createdAt);
      const del = makeDeleteButton(async () => {
        await executeTool('delete_memory', { id: item.id }, store);
        showToast('Memori dihapus.');
      });
      meta.append(info, del);
      card.append(text, meta);
      dom.hubContent.appendChild(card);
    }
  }

  function openHub() {
    renderHub();
    if (dom.drawerBackdrop) dom.drawerBackdrop.hidden = false;
    if (dom.hubDrawer) dom.hubDrawer.hidden = false;
    if (dom.btnHub) dom.btnHub.setAttribute('aria-expanded', 'true');
  }

  function closeHub() {
    if (dom.drawerBackdrop) dom.drawerBackdrop.hidden = true;
    if (dom.hubDrawer) dom.hubDrawer.hidden = true;
    if (dom.btnHub) dom.btnHub.setAttribute('aria-expanded', 'false');
  }

  /* --------------------------- Camera Vision ---------------------------- */

  function stopVisionCamera() {
    if (visionStream) {
      visionStream.getTracks().forEach((t) => t.stop());
      visionStream = null;
    }
    if (dom.visionVideo) dom.visionVideo.srcObject = null;
  }

  function resetVisionPreview() {
    capturedImageDataUrl = null;
    if (dom.visionPreview) {
      dom.visionPreview.hidden = true;
      dom.visionPreview.removeAttribute('src');
    }
    if (dom.btnVisionRetake) dom.btnVisionRetake.hidden = true;
    if (dom.btnVisionCapture) dom.btnVisionCapture.hidden = false;
  }

  async function startVisionCamera() {
    resetVisionPreview();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Ketuk Jepret untuk ambil atau pilih foto.');
      return;
    }
    try {
      visionStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false
      });
      if (dom.visionVideo) {
        dom.visionVideo.srcObject = visionStream;
        await dom.visionVideo.play().catch(() => {});
      }
    } catch {
      showToast('Ketuk Jepret untuk ambil foto lewat kamera HP.');
    }
  }

  function openVisionModal() {
    if (dom.visionModal) dom.visionModal.hidden = false;
    if (dom.visionPromptInput) dom.visionPromptInput.value = '';
    startVisionCamera();
  }

  function closeVisionModal() {
    stopVisionCamera();
    resetVisionPreview();
    if (dom.visionModal) dom.visionModal.hidden = true;
  }

  function showVisionPreview(dataUrl) {
    capturedImageDataUrl = dataUrl;
    if (dom.visionPreview) {
      dom.visionPreview.src = dataUrl;
      dom.visionPreview.hidden = false;
    }
    if (dom.btnVisionRetake) dom.btnVisionRetake.hidden = false;
    if (dom.btnVisionCapture) dom.btnVisionCapture.hidden = true;
  }

  function captureVisionFrame() {
    if (visionStream && dom.visionVideo && dom.visionVideo.videoWidth > 0 && dom.visionCanvas) {
      const vw = dom.visionVideo.videoWidth;
      const vh = dom.visionVideo.videoHeight;
      const scale = Math.min(1, 1024 / Math.max(vw, vh));
      const w = Math.max(1, Math.round(vw * scale));
      const h = Math.max(1, Math.round(vh * scale));
      dom.visionCanvas.width = w;
      dom.visionCanvas.height = h;
      const c = dom.visionCanvas.getContext('2d');
      c.drawImage(dom.visionVideo, 0, 0, w, h);
      showVisionPreview(dom.visionCanvas.toDataURL('image/jpeg', 0.82));
      stopVisionCamera();
      return;
    }
    if (dom.visionFileInput) dom.visionFileInput.click();
  }

  /* ------------------------------ Settings ------------------------------ */

  function hydrateSettingsForm() {
    if (!dom.settingsForm) return;
    const s = store.getState().settings;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const el = dom.settingsForm.elements.namedItem(key);
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = Boolean(s[key]);
      else el.value = s[key] ?? '';
    }
    if (dom.settingsStatus) {
      dom.settingsStatus.textContent = '';
      dom.settingsStatus.classList.remove('is-error');
    }
  }

  function openSettings() {
    hydrateSettingsForm();
    if (dom.settingsModal) dom.settingsModal.hidden = false;
    if (dom.btnSettings) dom.btnSettings.setAttribute('aria-expanded', 'true');
  }

  function closeSettings() {
    if (dom.settingsModal) dom.settingsModal.hidden = true;
    if (dom.btnSettings) dom.btnSettings.setAttribute('aria-expanded', 'false');
  }

  function saveSettingsFromForm(event) {
    event.preventDefault();
    if (!dom.settingsForm) return;
    const patch = {};
    for (const [key, defVal] of Object.entries(DEFAULT_SETTINGS)) {
      const el = dom.settingsForm.elements.namedItem(key);
      if (!el) continue;
      if (typeof defVal === 'boolean') patch[key] = Boolean(el.checked);
      else if (typeof defVal === 'number') {
        const n = Number(el.value);
        if (Number.isFinite(n)) patch[key] = n;
      } else {
        patch[key] = String(el.value || '').trim();
      }
    }
    if (!patch.userName) patch.userName = DEFAULT_SETTINGS.userName;
    if (!patch.wakeWord) patch.wakeWord = DEFAULT_SETTINGS.wakeWord;

    store.updateSettings(patch);
    updateTopStatus();
    syncWakeWordMode();
    scheduleNativeAlarmSync();
    if (dom.settingsStatus) {
      dom.settingsStatus.textContent = 'Pengaturan tersimpan di HP.';
      dom.settingsStatus.classList.remove('is-error');
    }
    showToast('Pengaturan Nurpii disimpan.');
    setTimeout(closeSettings, 350);
  }

  /* --------------------------- Event Bindings --------------------------- */

  // Auto-fill Base URL & default model when switching provider preset
  const providerSelect = dom.settingsForm?.elements.namedItem('provider');
  providerSelect?.addEventListener('change', () => {
    const preset = PROVIDER_PRESETS[providerSelect.value];
    if (!preset || providerSelect.value === 'local') return;
    const urlInput = dom.settingsForm.elements.namedItem('apiBaseUrl');
    const modelInput = dom.settingsForm.elements.namedItem('model');
    if (urlInput && preset.apiBaseUrl) urlInput.value = preset.apiBaseUrl;
    if (modelInput && preset.model) modelInput.value = preset.model;
  });

  async function toggleMicListening() {
    if (isListening) {
      voice.stopListening();
      if (dom.liveTranscript) dom.liveTranscript.textContent = '';
      setOrbUiState(ORB_STATES.IDLE);
      return;
    }
    voice.stopSpeaking();
    voice.playChime('wake');
    vibrate(20, store.getState().settings.hapticsEnabled);
    const started = await voice.startListening();
    if (!started && dom.commandInput) dom.commandInput.focus();
  }

  dom.orbTrigger?.addEventListener('click', toggleMicListening);
  dom.btnMic?.addEventListener('click', toggleMicListening);

  dom.btnTtsToggle?.addEventListener('click', () => {
    const next = !store.getState().settings.voiceEnabled;
    if (!next) voice.stopSpeaking();
    store.updateSettings({ voiceEnabled: next });
    updateTopStatus();
    showToast(next ? 'Suara Nurpii aktif.' : 'Suara Nurpii dimatikan.');
  });

  dom.btnHub?.addEventListener('click', openHub);
  dom.btnHubClose?.addEventListener('click', closeHub);
  dom.drawerBackdrop?.addEventListener('click', closeHub);

  document.querySelectorAll('[data-hub-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeHubTab = btn.dataset.hubTab || 'expenses';
      renderHub();
    });
  });

  dom.btnCamera?.addEventListener('click', openVisionModal);
  dom.btnVisionClose?.addEventListener('click', closeVisionModal);
  dom.btnVisionCapture?.addEventListener('click', captureVisionFrame);
  dom.btnVisionRetake?.addEventListener('click', startVisionCamera);

  dom.visionFileInput?.addEventListener('change', () => {
    const file = dom.visionFileInput.files && dom.visionFileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        showVisionPreview(reader.result);
        stopVisionCamera();
      }
    };
    reader.readAsDataURL(file);
    dom.visionFileInput.value = '';
  });

  dom.btnVisionSend?.addEventListener('click', () => {
    if (!capturedImageDataUrl) {
      showToast('Ambil atau pilih foto dulu ya Bos.');
      return;
    }
    const img = capturedImageDataUrl;
    const prompt = (dom.visionPromptInput?.value || '').trim() || 'Tolong analisis gambar ini.';
    closeVisionModal();
    handleCommand(prompt, { imageDataUrl: img });
  });

  dom.btnSettings?.addEventListener('click', openSettings);
  dom.btnSettingsClose?.addEventListener('click', closeSettings);
  dom.settingsForm?.addEventListener('submit', saveSettingsFromForm);

  dom.btnTestVoice?.addEventListener('click', async () => {
    if (!dom.settingsForm) return;
    const tempPatch = {
      voiceEnabled: true,
      ttsEngine: dom.settingsForm.elements.namedItem('ttsEngine')?.value || 'gemini_jarvis',
      jarvisVoice: dom.settingsForm.elements.namedItem('jarvisVoice')?.value || 'Charon',
      provider: dom.settingsForm.elements.namedItem('provider')?.value || store.getState().settings.provider,
      apiKey: String(dom.settingsForm.elements.namedItem('apiKey')?.value || '').trim(),
      apiBaseUrl: String(dom.settingsForm.elements.namedItem('apiBaseUrl')?.value || '').trim(),
      language: dom.settingsForm.elements.namedItem('language')?.value || 'id-ID'
    };
    store.updateSettings(tempPatch);
    showToast('Memutar sampel suara Nurpii…');
    const userName = dom.settingsForm.elements.namedItem('userName')?.value?.trim() || 'Bos';
    await voice.speak(`Selamat datang kembali, ${userName}. Seluruh sistem Nurpii aktif dan siap menerima perintah.`);
  });

  dom.btnExportData?.addEventListener('click', () => {
    const json = store.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nurpii-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Backup JSON berhasil diekspor.');
  });

  dom.btnImportData?.addEventListener('click', () => dom.importFileInput?.click());

  dom.importFileInput?.addEventListener('change', async () => {
    const file = dom.importFileInput.files && dom.importFileInput.files[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const res = store.importJson(raw);
      if (res.ok) {
        hydrateSettingsForm();
        updateTopStatus();
        scheduleNativeAlarmSync();
        showToast('Backup data berhasil diimpor.');
      } else {
        showToast(res.error || 'Format JSON tidak valid.');
      }
    } catch {
      showToast('Gagal membaca file backup.');
    }
    dom.importFileInput.value = '';
  });

  dom.btnClearChat?.addEventListener('click', () => {
    store.clearMessages();
    actionUrlByMsgId.clear();
    showToast('Riwayat percakapan dihapus.');
  });

  dom.quickChips?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-prompt]');
    if (!chip) return;
    const prompt = chip.dataset.prompt;
    if (prompt) handleCommand(prompt);
  });

  dom.commandForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const val = (dom.commandInput?.value || '').trim();
    if (!val) return;
    dom.commandInput.value = '';
    handleCommand(val);
  });

  dom.visionModal?.addEventListener('click', (e) => {
    if (e.target === dom.visionModal) closeVisionModal();
  });
  dom.settingsModal?.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) closeSettings();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (dom.visionModal && !dom.visionModal.hidden) closeVisionModal();
    else if (dom.settingsModal && !dom.settingsModal.hidden) closeSettings();
    else if (dom.hubDrawer && !dom.hubDrawer.hidden) closeHub();
  });

  /* --------------------------- Reactivity & Boot ------------------------ */

  store.subscribe(() => {
    updateTopStatus();
    renderChatFeed();
    renderTimersAndCheckExpiry();
    scheduleNativeAlarmSync();
    if (dom.hubDrawer && !dom.hubDrawer.hidden) renderHub();
  });

  updateClock();
  updateTopStatus();
  renderChatFeed();
  renderTimersAndCheckExpiry();
  syncWakeWordMode();

  setInterval(updateClock, 15000);
  setInterval(renderTimersAndCheckExpiry, 1000);

  if (isNativeAndroid()) {
    initNativeNotifications({
      onNotificationTap: (extra) => {
        if (extra && extra.kind === 'briefing') {
          handleCommand('Briefing hari ini');
        }
      }
    }).then(() => {
      syncNativeAlarms(store.getState()).catch(() => {});
    });
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
