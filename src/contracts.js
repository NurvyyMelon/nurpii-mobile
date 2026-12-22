/**
 * Nurpii Mobile Standalone Contracts — Single Source of Truth
 * Designed to run 100% standalone on Android APK (Capacitor) or static PWA without a laptop.
 */

export const APP_NAME = 'Nurpii';
export const STORAGE_KEY = 'nurpii_mobile_state_v1';
export const DEFAULT_PORT = 3737;

/** @typedef {'idle' | 'listening' | 'thinking' | 'speaking' | 'executing' | 'error'} OrbState */

export const ORB_STATES = Object.freeze({
  IDLE: 'idle',
  LISTENING: 'listening',
  THINKING: 'thinking',
  SPEAKING: 'speaking',
  EXECUTING: 'executing',
  ERROR: 'error'
});

export const THEME_TOKENS = Object.freeze({
  bg: '#070B11',
  surface: '#0E1520',
  surfaceElevated: '#141E2E',
  border: 'rgba(148, 163, 184, 0.16)',
  textPrimary: '#EEF2F7',
  textMuted: '#8B9BB0',
  cyan: '#22D3EE',
  cyanGlow: 'rgba(34, 211, 238, 0.35)',
  amber: '#F59E0B',
  emerald: '#10B981',
  coral: '#FB7185'
});

/** @typedef {'local' | 'gemini' | 'openai_compat' | 'groq' | 'openrouter'} ProviderMode */

export const PROVIDER_PRESETS = Object.freeze({
  local: {
    label: 'Lokal Offline (Gratis, Tanpa Internet)',
    apiBaseUrl: '',
    model: ''
  },
  gemini: {
    label: 'Google Gemini (Direct dari HP)',
    apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash'
  },
  groq: {
    label: 'Groq Cloud (Super Cepat, Direct)',
    apiBaseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile'
  },
  openrouter: {
    label: 'OpenRouter (Banyak Model Gratis)',
    apiBaseUrl: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-chat-v3-0324:free'
  },
  openai_compat: {
    label: 'DeepSeek / OpenAI Compatible (Direct)',
    apiBaseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat'
  }
});

export const DEFAULT_SETTINGS = Object.freeze({
  userName: 'Bos',
  language: 'id-ID',
  voiceEnabled: true,
  wakeWordEnabled: false,
  wakeWord: 'nurpii',
  speechRate: 1.04,
  speechPitch: 1.0,
  hapticsEnabled: true,
  soundEffectsEnabled: true,
  serverSyncEnabled: false,
  nativeNotificationsEnabled: true,
  morningBriefingEnabled: true,
  morningBriefingTime: '07:30',
  provider: 'local', // 'local' | 'gemini' | 'groq' | 'openrouter' | 'openai_compat'
  apiKey: '',
  apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  model: 'gemini-2.5-flash'
});

export function createInitialState() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    expenses: [],
    reminders: [],
    notes: [],
    memories: [],
    messages: [
      {
        id: 'welcome-1',
        role: 'assistant',
        text: 'Halo Bos! Nurpii Mobile sudah online langsung di HP-mu — tanpa perlu laptop nyala. Ketuk inti di tengah atau ketik perintah untuk catat pengeluaran, pasang timer/pengingat native, simpan catatan, briefing harian, atau hubungkan API key AI langsung di Pengaturan.',
        createdAt: new Date().toISOString(),
        toolUsed: null
      }
    ],
    timers: [],
    updatedAt: new Date().toISOString()
  };
}
