/**
 * app.js — Main application controller for Padikkum Thunai.
 * Connects Service Worker offline readiness, TTS, Voice Commands,
 * Document Parsing, Reading Engine, Word Helper, Vision/Tables, and Accessible UI.
 */

import { loadSettings, saveSettings } from './js/storage.js';
import { TTSEngine } from './js/tts.js';
import { parseDocumentFile } from './js/documents.js';
import { ReadingEngine } from './js/reader.js';
import { WordHelper } from './js/wordhelp.js';
import { VisionAndTableEngine } from './js/vision.js';
import { VoiceController, parseVoiceCommand } from './js/voice.js';

const settings = loadSettings();

// DOM references
const els = {
  networkPill: document.getElementById('network-pill'),
  voicePill: document.getElementById('voice-pill'),
  offlinePill: document.getElementById('offline-pill'),
  liveStatus: document.getElementById('live-status'),
  urgentStatus: document.getElementById('urgent-status'),
  loadingBanner: document.getElementById('loading-banner'),

  docName: document.getElementById('doc-name'),
  sentenceCounter: document.getElementById('sentence-counter'),
  speedIndicator: document.getElementById('speed-indicator'),
  pauseIndicator: document.getElementById('pause-indicator'),
  langIndicator: document.getElementById('lang-indicator'),
  sentenceDisplay: document.getElementById('sentence-display'),
  pauseCountdown: document.getElementById('pause-countdown'),
  pauseCountdownText: document.getElementById('pause-countdown-text'),

  resumePrompt: document.getElementById('resume-prompt'),
  resumePromptText: document.getElementById('resume-prompt-text'),
  btnResumeYes: document.getElementById('btn-resume-yes'),
  btnResumeNo: document.getElementById('btn-resume-no'),

  wordPanel: document.getElementById('word-panel'),
  wordTarget: document.getElementById('word-target'),
  wordPhonetic: document.getElementById('word-phonetic'),
  wordMeaning: document.getElementById('word-meaning'),
  wordExample: document.getElementById('word-example'),

  tablePanel: document.getElementById('table-panel'),
  tableSummary: document.getElementById('table-summary'),
  tableRowText: document.getElementById('table-row-text'),
  btnReadTable: document.getElementById('btn-read-table'),
  btnPrevRow: document.getElementById('btn-prev-row'),
  btnNextRow: document.getElementById('btn-next-row'),

  figurePanel: document.getElementById('figure-panel'),
  figureLabel: document.getElementById('figure-label'),
  figurePreview: document.getElementById('figure-preview'),
  chartQuestionInput: document.getElementById('chart-question-input'),
  btnAskChart: document.getElementById('btn-ask-chart'),
  figureAnswer: document.getElementById('figure-answer'),

  fileInput: document.getElementById('file-input'),
  btnOpen: document.getElementById('btn-open'),
  btnVoice: document.getElementById('btn-voice'),
  btnPlayPause: document.getElementById('btn-play-pause'),
  btnReplay: document.getElementById('btn-replay'),
  btnStop: document.getElementById('btn-stop'),
  btnBeginning: document.getElementById('btn-beginning'),
  btnPrev: document.getElementById('btn-prev'),
  btnNext: document.getElementById('btn-next'),
  btnSlower: document.getElementById('btn-slower'),
  btnFaster: document.getElementById('btn-faster'),
  btnSpell: document.getElementById('btn-spell'),
  btnPauseTime: document.getElementById('btn-pause-time'),
  btnTheme: document.getElementById('btn-theme'),
  btnBiggerText: document.getElementById('btn-bigger-text'),
  btnSettings: document.getElementById('btn-settings'),
  btnHelp: document.getElementById('btn-help'),

  settingsDialog: document.getElementById('settings-dialog'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  settingLanguage: document.getElementById('setting-language'),
  settingPause: document.getElementById('setting-pause'),
  settingButtonSize: document.getElementById('setting-button-size'),
  settingProvider: document.getElementById('setting-provider'),
  settingApiKey: document.getElementById('setting-apikey')
};

// Update aria-live status banner cleanly
function updateLiveStatus(message) {
  if (!message) return;
  els.liveStatus.textContent = message;
}

// Initialize TTS
const tts = new TTSEngine({
  onStatusMessage: updateLiveStatus,
  onSpeakingChange: (speaking) => {
    voice.setTtsSpeaking(speaking);
  }
});

// Initialize WordHelper
const wordHelper = new WordHelper({
  tts,
  onWordPanelUpdate: (info) => {
    els.wordPanel.hidden = false;
    els.wordTarget.textContent = `Word: ${info.word} (${info.lettersText})`;
    els.wordPhonetic.textContent = `Spelling: ${info.phoneticText}`;
    els.wordMeaning.textContent = info.meaning
      ? `Meaning (${info.source}): ${info.meaning}`
      : 'Meaning: Not found in offline dictionary.';
    els.wordExample.textContent = info.example ? `Example: ${info.example}` : '';
  }
});

// Initialize Vision & Table Engine
const vision = new VisionAndTableEngine({
  tts,
  settings,
  onFigureUpdate: (figure, count, idx, answer) => {
    if (!figure) {
      els.figurePanel.hidden = true;
      return;
    }
    els.figurePanel.hidden = false;
    els.figureLabel.textContent = `${figure.label} (${idx + 1} of ${count})`;
    els.figurePreview.src = figure.dataUrl;
    if (answer) {
      els.figureAnswer.textContent = answer;
    }
  },
  onTableUpdate: (table, rowIdx, count, tableIdx) => {
    if (!table) {
      els.tablePanel.hidden = true;
      return;
    }
    els.tablePanel.hidden = false;
    els.tableSummary.textContent =
      `${table.title} (${tableIdx + 1} of ${count}) — ${table.rows.length} rows, columns: ${table.headers.join(', ')}`;
    els.tableRowText.textContent =
      table.rows.length > 0 ? vision.formatTableRow(table, rowIdx) : 'No data rows.';
  }
});

// Initialize Reading Engine
const reader = new ReadingEngine({
  tts,
  settings,
  onStateChange: renderReaderState
});

// Initialize Voice Controller
const voice = new VoiceController({
  tts,
  onModeChange: (mode, enabled) => {
    els.voicePill.textContent = enabled
      ? `Voice: ${mode === 'online' ? 'Online' : 'Offline'}`
      : 'Voice: Off';
    els.btnVoice.setAttribute('aria-pressed', String(enabled));
    els.btnVoice.querySelector('.btn-label').textContent = enabled
      ? `Voice Mic: ${mode === 'online' ? 'Online' : 'Offline'}`
      : 'Voice Mic: Off';
  },
  onTranscript: (transcript) => {
    updateLiveStatus(`Heard: "${transcript}"`);
  },
  onCommand: (transcript) => handleVoiceTranscript(transcript)
});

/** Format pause seconds for concise UI labels. */
function formatPauseLabel(seconds) {
  const s = Number(seconds) || 0;
  if (s === 0) return 'No pause';
  if (s % 60 === 0) {
    const m = s / 60;
    return `${m} min`;
  }
  return `${s} sec`;
}

/** Apply theme, text size, and button size from settings. */
function applyVisualSettings() {
  const root = document.documentElement;
  root.setAttribute('data-theme', settings.theme || 'dark');
  root.setAttribute('data-button-size', settings.buttonSize || 'normal');
  root.style.setProperty('--base-font-size', `${Math.max(22, settings.textSize || 24)}px`);

  const themeLabels = { dark: 'Dark', amber: 'Amber on Black', grey: 'Soft Grey' };
  els.btnTheme.querySelector('.btn-label').textContent = `Theme: ${themeLabels[settings.theme] || 'Dark'}`;
  els.btnPauseTime.querySelector('.btn-label').textContent = `Pause Time: ${formatPauseLabel(settings.pauseSeconds)}`;

  // Sync Settings dialog controls
  els.settingLanguage.value = settings.language;
  els.settingPause.value = String(settings.pauseSeconds);
  els.settingButtonSize.value = settings.buttonSize;
  els.settingProvider.value = settings.aiProvider;
  els.settingApiKey.value = settings.apiKey || '';
}

/** Render current reading state into DOM. */
function renderReaderState(snapshot) {
  const { doc, index, total, state, pauseRemainingMs, pendingResumePrompt } = snapshot;

  els.docName.textContent = doc ? doc.name : 'No document loaded';
  els.sentenceCounter.textContent = total > 0 ? `Sentence ${index + 1} of ${total}` : 'Sentence 0 of 0';
  els.speedIndicator.textContent = `Speed: ${settings.speed.toFixed(1)}x`;
  els.pauseIndicator.textContent = `Pause: ${formatPauseLabel(settings.pauseSeconds)}`;
  els.langIndicator.textContent = `Language: ${settings.language === 'ta-IN' ? 'Tamil' : 'English'}`;
  els.btnPauseTime.querySelector('.btn-label').textContent = `Pause Time: ${formatPauseLabel(settings.pauseSeconds)}`;

  if (doc && doc.sentences[index]) {
    els.sentenceDisplay.textContent = doc.sentences[index];
  } else if (!doc) {
    els.sentenceDisplay.textContent = 'Open a PDF, DOCX, TXT, or image file to begin reading.';
  }

  // Resume prompt banner
  if (pendingResumePrompt) {
    els.resumePrompt.hidden = false;
    els.resumePromptText.textContent = `Continue from sentence ${pendingResumePrompt.savedIndex + 1}?`;
  } else {
    els.resumePrompt.hidden = true;
  }

  // Pause countdown display
  if (state === 'pausing' && pauseRemainingMs > 0) {
    els.pauseCountdown.hidden = false;
    const secs = Math.ceil(pauseRemainingMs / 1000);
    els.pauseCountdownText.textContent = `Pausing — next sentence in ${secs}s (say "continue" or press Play to skip)`;
  } else {
    els.pauseCountdown.hidden = true;
  }

  // Play/Pause button visual label & pressed state
  const playLabel = els.btnPlayPause.querySelector('.btn-label');
  const playIcon = els.btnPlayPause.querySelector('.btn-icon');
  if (state === 'reading') {
    playIcon.textContent = '⏸';
    playLabel.textContent = 'Pause';
    els.btnPlayPause.setAttribute('aria-pressed', 'true');
  } else if (state === 'pausing') {
    playIcon.textContent = '▶';
    playLabel.textContent = 'Continue Now';
    els.btnPlayPause.setAttribute('aria-pressed', 'false');
  } else {
    playIcon.textContent = '▶';
    playLabel.textContent = 'Play / Pause';
    els.btnPlayPause.setAttribute('aria-pressed', 'false');
  }
}

/** Update online/offline status pill. */
function updateNetworkPill() {
  const online = navigator.onLine;
  els.networkPill.textContent = online ? 'Network: Online' : 'Network: Offline';
  els.networkPill.classList.toggle('is-online', online);
  els.networkPill.classList.toggle('is-offline', !online);
}

/** Brief visual inversion flash on a button for tactile confirmation. */
function flashButton(btn) {
  if (!btn) return;
  btn.classList.add('is-pressed');
  setTimeout(() => btn.classList.remove('is-pressed'), 180);
}

/** Open file picker safely. */
async function triggerOpenDocument() {
  flashButton(els.btnOpen);
  await tts.announce('Opening file chooser.');
  els.fileInput.click();
}

/** Handle selected file from input or drag-drop. */
async function handleSelectedFile(file) {
  if (!file) return;
  els.loadingBanner.hidden = false;
  els.loadingBanner.textContent = `Loading ${file.name}… Please wait.`;
  await tts.announce(`Loading ${file.name}. Please wait.`);

  try {
    const parsed = await parseDocumentFile(file, (progressMsg) => {
      els.loadingBanner.textContent = progressMsg;
      updateLiveStatus(progressMsg);
    });
    els.wordPanel.hidden = true;
    els.figureAnswer.textContent = '';
    vision.setDocumentAssets({ figures: parsed.figures, tables: parsed.tables });
    await reader.loadDocument(parsed);
  } catch (err) {
    console.error('Document parse error:', err);
    await tts.announce(`Could not open file. ${err.message}`);
  } finally {
    els.loadingBanner.hidden = true;
  }
}

/** Cycle through themes: dark -> amber -> grey. */
async function cycleTheme(explicitTheme) {
  const order = ['dark', 'amber', 'grey'];
  const names = { dark: 'Dark', amber: 'Amber on black', grey: 'Soft grey' };
  const next = explicitTheme || order[(order.indexOf(settings.theme) + 1) % order.length];
  settings.theme = next;
  saveSettings(settings);
  applyVisualSettings();
  await tts.announce(`Theme set to ${names[next]}.`);
}

/** Adjust text size within [22px, 44px]. */
async function changeTextSize(delta) {
  const next = Math.max(22, Math.min(44, (settings.textSize || 24) + delta));
  if (next === settings.textSize) {
    await tts.announce(delta > 0 ? 'Text size is already at maximum.' : 'Text size is already at minimum, 22 pixels.');
    return;
  }
  settings.textSize = next;
  saveSettings(settings);
  applyVisualSettings();
  await tts.announce(`Text size ${next} pixels.`);
}

/** Adjust button size: normal <-> large <-> xlarge. */
async function changeButtonSize(direction) {
  const levels = ['normal', 'large', 'xlarge'];
  const idx = levels.indexOf(settings.buttonSize || 'normal');
  const nextIdx = Math.max(0, Math.min(levels.length - 1, idx + direction));
  if (nextIdx === idx) {
    await tts.announce(direction > 0 ? 'Buttons are already at largest size.' : 'Buttons are already at standard size.');
    return;
  }
  settings.buttonSize = levels[nextIdx];
  saveSettings(settings);
  applyVisualSettings();
  await tts.announce(`Button size set to ${settings.buttonSize}.`);
}

/** Cycle preset pause times for one-tap button use. */
async function cyclePausePreset() {
  const presets = [300, 10, 30, 60, 0];
  const currentIdx = presets.indexOf(settings.pauseSeconds);
  const nextSec = presets[(currentIdx + 1) % presets.length];
  await reader.setPauseSeconds(nextSec);
}

/** Read full list of voice commands and keyboard shortcuts aloud. */
async function speakHelp() {
  const helpText =
    'Padikkum Thunai help. ' +
    'Voice commands: open document, start, stop, pause, continue, start from beginning, ' +
    'next sentence, previous sentence, replay sentence, replay last 2 sentences, go to sentence number 5, go to question number 2. ' +
    'Speed: faster, slower, speed 1.2. ' +
    'Pause time: pause 10 seconds, pause 5 minutes, no pause. ' +
    'Language: read in Tamil, read in English. ' +
    'Word help: spell word, spell words for the whole sentence, slow word, or I didn\'t understand followed by a word. ' +
    'Tables and charts: read table, next row, previous row, read column Age, or ask any chart question. ' +
    'Appearance: dark, amber on black, soft grey, bigger text, smaller text, bigger buttons, smaller buttons. ' +
    'Keyboard shortcuts: Space plays or pauses, S stops, N next, P previous, R replay, B beginning, ' +
    'plus and minus change speed, W spells the last word, T changes theme, O opens a document, V toggles voice mic, and H reads help.';
  await tts.announce(helpText);
}

/** Execute parsed voice commands with spoken confirmation. */
async function handleVoiceTranscript(transcript) {
  const cmd = parseVoiceCommand(transcript, { hasFigure: vision.figures.length > 0 });
  if (!cmd) {
    await tts.announce('I did not understand that command. Say help to hear all available commands.');
    return;
  }

  switch (cmd.action) {
    case 'yes':
      if (reader.pendingResumePrompt) {
        await reader.answerResumePrompt(true);
      } else {
        await reader.continueReading();
      }
      break;
    case 'no':
      if (reader.pendingResumePrompt) {
        await reader.answerResumePrompt(false);
      } else {
        await tts.announce('Cancelled.');
      }
      break;
    case 'open_document':
      await triggerOpenDocument();
      break;
    case 'start':
      await reader.start();
      break;
    case 'pause':
      await reader.pause();
      break;
    case 'continue':
      await reader.continueReading();
      break;
    case 'stop':
      await reader.stop();
      break;
    case 'beginning':
      await reader.startFromBeginning();
      break;
    case 'next':
      await reader.nextSentence();
      break;
    case 'previous':
      await reader.previousSentence();
      break;
    case 'replay':
      await reader.replaySentence();
      break;
    case 'replay_two':
      await reader.replayLastTwo();
      break;
    case 'goto_sentence':
      await reader.goToSentence(cmd.number);
      break;
    case 'goto_question':
      await reader.goToQuestion(cmd.number);
      break;
    case 'faster':
      await reader.faster();
      break;
    case 'slower':
      await reader.slower();
      break;
    case 'set_speed':
      await reader.setSpeed(cmd.speed);
      break;
    case 'set_pause':
      await reader.setPauseSeconds(cmd.seconds);
      break;
    case 'lang_tamil':
      await reader.setLanguage('ta-IN');
      break;
    case 'lang_english':
      await reader.setLanguage('en-US');
      break;
    case 'spell_word': {
      const target = cmd.word || reader.getCurrentTargetWord();
      await reader.stop({ silent: true });
      await wordHelper.explainWord(target, { mode: 'spell', lang: settings.language });
      break;
    }
    case 'spell_sentence': {
      const sentence = reader.doc?.sentences?.[reader.index] || '';
      await reader.stop({ silent: true });
      await wordHelper.spellSentence(sentence, { lang: settings.language });
      break;
    }
    case 'slow_word': {
      const target = cmd.word || reader.getCurrentTargetWord();
      await reader.stop({ silent: true });
      await wordHelper.explainWord(target, { mode: 'slow', lang: settings.language });
      break;
    }
    case 'read_table':
      await reader.stop({ silent: true });
      await vision.readTable();
      break;
    case 'next_row':
      await reader.stop({ silent: true });
      await vision.nextRow();
      break;
    case 'previous_row':
      await reader.stop({ silent: true });
      await vision.previousRow();
      break;
    case 'read_column':
      await reader.stop({ silent: true });
      await vision.readColumn(cmd.column);
      break;
    case 'chart_question':
      await reader.stop({ silent: true });
      await vision.askFigureQuestion(cmd.question);
      break;
    case 'theme':
      await cycleTheme(cmd.theme);
      break;
    case 'bigger_text':
      await changeTextSize(4);
      break;
    case 'smaller_text':
      await changeTextSize(-4);
      break;
    case 'bigger_buttons':
      await changeButtonSize(1);
      break;
    case 'smaller_buttons':
      await changeButtonSize(-1);
      break;
    case 'help':
      await speakHelp();
      break;
    default:
      await tts.announce('I did not understand that command. Say help to hear all available commands.');
  }
}

// ============================================================================
// Wire UI Buttons (each speaks its action & gives inverted visual flash)
// ============================================================================
els.btnOpen.addEventListener('click', () => triggerOpenDocument());
els.fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  handleSelectedFile(file);
});

els.btnVoice.addEventListener('click', () => {
  flashButton(els.btnVoice);
  voice.toggle();
});

els.btnPlayPause.addEventListener('click', () => {
  flashButton(els.btnPlayPause);
  reader.togglePlayPause();
});

els.btnReplay.addEventListener('click', () => {
  flashButton(els.btnReplay);
  reader.replaySentence();
});

els.btnStop.addEventListener('click', () => {
  flashButton(els.btnStop);
  reader.stop();
});

els.btnBeginning.addEventListener('click', () => {
  flashButton(els.btnBeginning);
  reader.startFromBeginning();
});

els.btnPrev.addEventListener('click', () => {
  flashButton(els.btnPrev);
  reader.previousSentence();
});

els.btnNext.addEventListener('click', () => {
  flashButton(els.btnNext);
  reader.nextSentence();
});

els.btnSlower.addEventListener('click', () => {
  flashButton(els.btnSlower);
  reader.slower();
});

els.btnFaster.addEventListener('click', () => {
  flashButton(els.btnFaster);
  reader.faster();
});

els.btnSpell.addEventListener('click', async () => {
  flashButton(els.btnSpell);
  const target = reader.getCurrentTargetWord();
  await reader.stop({ silent: true });
  await wordHelper.explainWord(target, { mode: 'spell', lang: settings.language });
});

els.btnPauseTime.addEventListener('click', () => {
  flashButton(els.btnPauseTime);
  cyclePausePreset();
});

els.btnTheme.addEventListener('click', () => {
  flashButton(els.btnTheme);
  cycleTheme();
});

els.btnBiggerText.addEventListener('click', () => {
  flashButton(els.btnBiggerText);
  changeTextSize(4);
});

els.btnHelp.addEventListener('click', () => {
  flashButton(els.btnHelp);
  speakHelp();
});

els.btnResumeYes.addEventListener('click', () => {
  flashButton(els.btnResumeYes);
  reader.answerResumePrompt(true);
});

els.btnResumeNo.addEventListener('click', () => {
  flashButton(els.btnResumeNo);
  reader.answerResumePrompt(false);
});

els.btnReadTable.addEventListener('click', async () => {
  flashButton(els.btnReadTable);
  await reader.stop({ silent: true });
  await vision.readTable();
});
els.btnPrevRow.addEventListener('click', async () => {
  flashButton(els.btnPrevRow);
  await reader.stop({ silent: true });
  await vision.previousRow();
});
els.btnNextRow.addEventListener('click', async () => {
  flashButton(els.btnNextRow);
  await reader.stop({ silent: true });
  await vision.nextRow();
});

els.btnAskChart.addEventListener('click', async () => {
  flashButton(els.btnAskChart);
  const q = els.chartQuestionInput.value.trim() ||
    'Describe this figure in full detail: figure type, title, axes, categories, and all values.';
  await reader.stop({ silent: true });
  await vision.askFigureQuestion(q);
});

// Settings dialog
els.btnSettings.addEventListener('click', () => {
  flashButton(els.btnSettings);
  applyVisualSettings();
  els.settingsDialog.showModal();
  tts.announce('Settings opened.');
});

els.btnCloseSettings.addEventListener('click', () => {
  els.settingsDialog.close();
  tts.announce('Settings closed.');
});

els.btnSaveSettings.addEventListener('click', async () => {
  const newLang = els.settingLanguage.value;
  const newPause = Math.max(0, Number(els.settingPause.value) || 0);
  const newBtnSize = els.settingButtonSize.value;
  const newProvider = els.settingProvider.value;
  const newApiKey = els.settingApiKey.value.trim();

  settings.pauseSeconds = newPause;
  settings.buttonSize = newBtnSize;
  settings.aiProvider = newProvider;
  settings.apiKey = newApiKey;

  if (newLang === 'ta-IN' && !tts.hasTamilVoice()) {
    saveSettings(settings);
    applyVisualSettings();
    els.settingsDialog.close();
    await tts.announce(`Settings saved. ${tts.getTamilMissingHelpText()}`);
    return;
  }

  settings.language = newLang;
  saveSettings(settings);
  applyVisualSettings();
  renderReaderState({
    doc: reader.doc,
    index: reader.index,
    total: reader.doc?.sentences?.length || 0,
    state: reader.state,
    pauseRemainingMs: 0,
    pendingResumePrompt: reader.pendingResumePrompt
  });
  els.settingsDialog.close();
  await tts.announce('Settings saved.');
});

// ============================================================================
// Global Keyboard Shortcuts
// ============================================================================
document.addEventListener('keydown', (e) => {
  if (els.settingsDialog.open) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  // Allow Enter/Space on buttons to trigger native button click except global Space if not focused on another button
  if (e.code === 'Space') {
    if (tag === 'BUTTON') return; // let focused button activate naturally
    e.preventDefault();
    flashButton(els.btnPlayPause);
    reader.togglePlayPause();
    return;
  }

  const key = e.key.toLowerCase();
  if (key === 's') {
    e.preventDefault();
    flashButton(els.btnStop);
    reader.stop();
  } else if (key === 'n') {
    e.preventDefault();
    flashButton(els.btnNext);
    reader.nextSentence();
  } else if (key === 'p') {
    e.preventDefault();
    flashButton(els.btnPrev);
    reader.previousSentence();
  } else if (key === 'r') {
    e.preventDefault();
    flashButton(els.btnReplay);
    reader.replaySentence();
  } else if (key === 'b') {
    e.preventDefault();
    flashButton(els.btnBeginning);
    reader.startFromBeginning();
  } else if (key === '+' || key === '=') {
    e.preventDefault();
    flashButton(els.btnFaster);
    reader.faster();
  } else if (key === '-' || key === '_') {
    e.preventDefault();
    flashButton(els.btnSlower);
    reader.slower();
  } else if (key === 'w') {
    e.preventDefault();
    flashButton(els.btnSpell);
    reader.stop({ silent: true }).then(() =>
      wordHelper.explainWord(reader.getCurrentTargetWord(), { mode: 'spell', lang: settings.language })
    );
  } else if (key === 't') {
    e.preventDefault();
    flashButton(els.btnTheme);
    cycleTheme();
  } else if (key === 'h') {
    e.preventDefault();
    flashButton(els.btnHelp);
    speakHelp();
  } else if (key === 'o') {
    e.preventDefault();
    triggerOpenDocument();
  } else if (key === 'v') {
    e.preventDefault();
    flashButton(els.btnVoice);
    voice.toggle();
  }
});

// Drag & Drop support on the main window
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) handleSelectedFile(file);
});

// ============================================================================
// Service Worker Registration & Offline Readiness Announcement
// ============================================================================
async function registerOfflineServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    els.offlinePill.textContent = 'Offline: Unsupported';
    return;
  }

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'OFFLINE_READY') {
      els.offlinePill.textContent = 'Offline: Ready';
      els.offlinePill.classList.add('is-online');
      tts.announce('App is ready to use offline.');
    }
  });

  try {
    const reg = await navigator.serviceWorker.register('./service-worker.js');
    if (reg.active && navigator.serviceWorker.controller) {
      els.offlinePill.textContent = 'Offline: Ready';
      els.offlinePill.classList.add('is-online');
    } else {
      els.offlinePill.textContent = 'Offline: Caching…';
    }
  } catch (err) {
    console.warn('Service worker registration failed:', err);
    els.offlinePill.textContent = 'Offline: Unavailable';
  }
}

// Network status listeners
window.addEventListener('online', updateNetworkPill);
window.addEventListener('offline', updateNetworkPill);

// Boot application
applyVisualSettings();
updateNetworkPill();
renderReaderState({
  doc: null,
  index: 0,
  total: 0,
  state: 'idle',
  pauseRemainingMs: 0,
  pendingResumePrompt: null
});
registerOfflineServiceWorker();
// Preload offline dictionary silently in background
wordHelper.loadOfflineDictionary();
