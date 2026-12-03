/**
 * storage.js — Persistent preferences and per-document reading positions in localStorage.
 * All defaults prioritize low-vision eye comfort and blind accessibility.
 */

const STORAGE_KEY = 'padikkum_thunai_state_v1';

export const DEFAULT_SETTINGS = {
  theme: 'dark',          // 'dark' | 'amber' | 'grey'
  textSize: 24,           // px, minimum 22
  buttonSize: 'normal',   // 'normal' | 'large' | 'xlarge'
  speed: 1.0,             // 0.5 to 2.0
  pauseSeconds: 300,      // default 5 minutes (300s); 0 = no pause
  language: 'en-US',      // 'en-US' | 'ta-IN'
  aiProvider: 'gemini',   // 'gemini' | 'claude'
  apiKey: '',             // user-supplied API key stored only in browser
  positions: {}           // { [docKey]: { index, total, updatedAt } }
};

/**
 * Load persisted settings merged with defaults.
 */
export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      textSize: Math.max(22, Math.min(48, Number(parsed.textSize) || DEFAULT_SETTINGS.textSize)),
      speed: Math.max(0.5, Math.min(2.0, Number(parsed.speed) || DEFAULT_SETTINGS.speed)),
      pauseSeconds: Math.max(0, Number.isFinite(Number(parsed.pauseSeconds)) ? Number(parsed.pauseSeconds) : DEFAULT_SETTINGS.pauseSeconds),
      positions: parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {}
    };
  } catch (err) {
    console.warn('Could not load settings from localStorage:', err);
    return structuredClone(DEFAULT_SETTINGS);
  }
}

/**
 * Save settings safely to localStorage.
 */
export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('Could not save settings to localStorage:', err);
  }
}

/**
 * Create a stable key for a document based on filename and byte size (or text length).
 */
export function makeDocumentKey(name, size) {
  return `${String(name || 'untitled').trim()}::${Number(size) || 0}`;
}

/**
 * Retrieve saved sentence index for a document, or null if none exists.
 */
export function getSavedPosition(settings, docKey) {
  if (!docKey || !settings.positions) return null;
  const entry = settings.positions[docKey];
  if (!entry || typeof entry.index !== 'number') return null;
  return entry;
}

/**
 * Persist sentence index for a document (keeps the 30 most recent documents).
 */
export function saveDocumentPosition(settings, docKey, index, total) {
  if (!docKey) return;
  if (!settings.positions) settings.positions = {};
  settings.positions[docKey] = {
    index: Math.max(0, index),
    total: Math.max(0, total),
    updatedAt: Date.now()
  };

  // Prune oldest entries if more than 30 documents are tracked
  const keys = Object.keys(settings.positions);
  if (keys.length > 30) {
    keys.sort((a, b) => (settings.positions[a].updatedAt || 0) - (settings.positions[b].updatedAt || 0));
    for (let i = 0; i < keys.length - 30; i++) {
      delete settings.positions[keys[i]];
    }
  }
  saveSettings(settings);
}
