/**
 * Native Android bridge for Nurpii Mobile APK via Capacitor LocalNotifications (v7).
 * Schedules real Android alarms for Timers, Reminders, and Daily Morning Briefings
 * so Nurpii keeps alerting you even when the app is closed or screen is locked — ZERO laptop required.
 * Safely no-ops on standard Web/PWA browsers or Node.js.
 */

const CHANNEL_SOUND = 'nurpii-alerts-v1';
const CHANNEL_SILENT = 'nurpii-silent-v1';
const TIMER_ID_BASE = 3000;
const TIMER_ID_MAX = 3999;
const REMINDER_ID_BASE = 4000;
const REMINDER_ID_MAX = 4999;
const BRIEFING_ID = 5001;

function getPlugin() {
  if (typeof window === 'undefined') return null;
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
    return null;
  }
  return cap.Plugins?.LocalNotifications || null;
}

export function isNativeAndroid() {
  return Boolean(getPlugin());
}

function stableNumericId(str, base, span) {
  let hash = 2166136261;
  const input = String(str || '');
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return base + (Math.abs(hash) % span);
}

function pickChannel(soundEnabled = true) {
  return soundEnabled ? CHANNEL_SOUND : CHANNEL_SILENT;
}

export async function initNativeNotifications({ onNotificationTap } = {}) {
  const LN = getPlugin();
  if (!LN) return false;

  try {
    await LN.createChannel({
      id: CHANNEL_SOUND,
      name: 'Nurpii Alarm & Pengingat',
      description: 'Notifikasi timer, pengingat, dan briefing harian Nurpii',
      importance: 4, // IMPORTANCE_HIGH for Heads-Up pop-ups
      visibility: 1, // VISIBILITY_PUBLIC
      sound: 'nurpii_chime.wav',
      vibration: true,
      lights: true,
      lightColor: '#22D3EE'
    });
  } catch {
    /* channel already exists */
  }

  try {
    await LN.createChannel({
      id: CHANNEL_SILENT,
      name: 'Nurpii (Senyap)',
      description: 'Notifikasi Nurpii tanpa suara',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#22D3EE'
    });
  } catch {
    /* channel already exists */
  }

  try {
    await LN.addListener('localNotificationActionPerformed', (event) => {
      if (typeof onNotificationTap === 'function') {
        onNotificationTap(event?.notification?.extra || {});
      }
    });
  } catch {
    /* ignore */
  }

  return true;
}

export async function requestNativeNotificationPermission() {
  const LN = getPlugin();
  if (!LN) return 'unsupported';
  try {
    const current = await LN.checkPermissions();
    if (current?.display === 'granted') return 'granted';
    const asked = await LN.requestPermissions();
    return asked?.display || 'default';
  } catch {
    return 'denied';
  }
}

export async function syncNativeAlarms(state) {
  const LN = getPlugin();
  if (!LN) return { ok: false, scheduled: 0 };

  const settings = state?.settings || {};
  if (settings.nativeNotificationsEnabled === false) {
    await cancelAllManaged(LN);
    return { ok: true, scheduled: 0 };
  }

  const perm = await requestNativeNotificationPermission();
  if (perm !== 'granted') return { ok: false, scheduled: 0 };

  await cancelAllManaged(LN);

  const now = Date.now();
  const soundEnabled = settings.soundEffectsEnabled !== false;
  const channelId = pickChannel(soundEnabled);
  const userName = settings.userName || 'Bos';
  const notifications = [];

  // 1. Active timers
  for (const t of state?.timers || []) {
    if (!t || !Number.isFinite(t.endsAt) || t.endsAt <= now + 1000) continue;
    notifications.push({
      id: stableNumericId(t.id, TIMER_ID_BASE, TIMER_ID_MAX - TIMER_ID_BASE),
      title: `Nurpii Timer Selesai`,
      body: `${userName}, timer "${t.label || 'Timer'}" sudah selesai!`,
      summaryText: 'Nurpii • Timer',
      channelId,
      smallIcon: 'ic_stat_nurpii',
      largeIcon: 'ic_nurpii_notif',
      iconColor: '#22D3EE',
      sound: soundEnabled ? 'nurpii_chime.wav' : undefined,
      autoCancel: true,
      extra: { kind: 'timer', id: t.id },
      schedule: { at: new Date(t.endsAt), allowWhileIdle: true }
    });
  }

  // 2. Active reminders with future dueAt
  for (const r of state?.reminders || []) {
    if (!r || r.done || !r.dueAt) continue;
    const dueMs = Date.parse(r.dueAt);
    if (!Number.isFinite(dueMs) || dueMs <= now + 1000) continue;
    notifications.push({
      id: stableNumericId(r.id, REMINDER_ID_BASE, REMINDER_ID_MAX - REMINDER_ID_BASE),
      title: `Pengingat Nurpii`,
      body: `${userName}, jangan lupa: ${r.title}`,
      summaryText: 'Nurpii • Pengingat',
      channelId,
      smallIcon: 'ic_stat_nurpii',
      largeIcon: 'ic_nurpii_notif',
      iconColor: '#22D3EE',
      sound: soundEnabled ? 'nurpii_chime.wav' : undefined,
      autoCancel: true,
      extra: { kind: 'reminder', id: r.id },
      schedule: { at: new Date(dueMs), allowWhileIdle: true }
    });
  }

  // 3. Daily Morning Briefing
  if (settings.morningBriefingEnabled && typeof settings.morningBriefingTime === 'string') {
    const [hStr, mStr] = settings.morningBriefingTime.split(':');
    const hour = Math.max(0, Math.min(23, Number(hStr) || 7));
    const minute = Math.max(0, Math.min(59, Number(mStr) || 30));
    notifications.push({
      id: BRIEFING_ID,
      title: `Selamat Pagi, ${userName}!`,
      body: `Ketuk untuk lihat Morning Briefing harian dari Nurpii.`,
      summaryText: 'Nurpii • Briefing Harian',
      channelId,
      smallIcon: 'ic_stat_nurpii',
      largeIcon: 'ic_nurpii_notif',
      iconColor: '#22D3EE',
      sound: soundEnabled ? 'nurpii_chime.wav' : undefined,
      autoCancel: true,
      extra: { kind: 'briefing' },
      schedule: { on: { hour, minute, second: 0 }, allowWhileIdle: true }
    });
  }

  if (!notifications.length) return { ok: true, scheduled: 0 };

  try {
    await LN.schedule({ notifications });
    return { ok: true, scheduled: notifications.length };
  } catch {
    return { ok: false, scheduled: 0 };
  }
}

async function cancelAllManaged(LN) {
  try {
    const pending = await LN.getPending();
    const toCancel = (pending?.notifications || [])
      .filter(
        (n) =>
          (n.id >= TIMER_ID_BASE && n.id <= REMINDER_ID_MAX) || n.id === BRIEFING_ID
      )
      .map((n) => ({ id: n.id }));
    if (toCancel.length) {
      await LN.cancel({ notifications: toCancel });
    }
  } catch {
    /* ignore */
  }
}
