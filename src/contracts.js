/**
 * Nurpii Mobile Standalone Contracts — Single Source of Truth (v1.2.0)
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
    label: 'Google Gemini 3.5 Flash Lite (Direct dari HP)',
    apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite'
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

export const JARVIS_VOICES = Object.freeze([
  { id: 'Charon', label: 'Charon — Jarvis (Tenang, Dalam & Berwibawa)' },
  { id: 'Orus', label: 'Orus — Tegas & Presisi' },
  { id: 'Fenrir', label: 'Fenrir — Berat & Sinematik' },
  { id: 'Alnilam', label: 'Alnilam — Ramah & Natural' },
  { id: 'Puck', label: 'Puck — Cepat & Enerjik' }
]);

export const DEFAULT_SETTINGS = Object.freeze({
  userName: 'Bos',
  language: 'id-ID',
  voiceEnabled: true,
  ttsEngine: 'gemini_jarvis', // 'gemini_jarvis' | 'native'
  jarvisVoice: 'Charon',
  ttsModel: 'gemini-3.8-flash-lite-tts',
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
  model: 'gemini-3.5-flash-lite'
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
        text: 'Halo Bos! Nurpii sudah siap — tanpa perlu laptop nyala. Ketuk inti di tengah atau ketik perintah. Masukkan API key Gemini di Pengaturan untuk otak Gemini 3.5 Flash Lite + suara AI ala Jarvis.',
        createdAt: new Date().toISOString(),
        toolUsed: null
      }
    ],
    timers: [],
    updatedAt: new Date().toISOString()
  };
}
