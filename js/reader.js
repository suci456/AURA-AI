/**
 * reader.js — Core sentence-by-sentence Reading Engine.
 * Reads one sentence at a time, enforces configurable inter-sentence pause
 * ("Pausing" -> wait -> "Resuming" -> next sentence), speed limits [0.5x, 2.0x],
 * English/Tamil switching, and localStorage position persistence.
 */

import { saveSettings, saveDocumentPosition, getSavedPosition, makeDocumentKey } from './storage.js';

export class ReadingEngine {
  constructor({ tts, settings, onStateChange }) {
    this.tts = tts;
    this.settings = settings;
    this.onStateChange = onStateChange || (() => {});

    this.doc = null;
    this.docKey = null;
    this.index = 0;          // 0-based sentence index
    this.state = 'idle';     // 'idle' | 'reading' | 'pausing' | 'paused'
    this.lastSpokenWord = '';
    this.pendingResumePrompt = null; // { savedIndex } when asking "Continue from sentence N?"

    this._pauseTimerId = null;
    this._countdownIntervalId = null;
    this._pauseRemainingMs = 0;
    this._loopToken = 0;
  }

  /** Emit current state snapshot to UI. */
  _notify() {
    this.onStateChange({
      doc: this.doc,
      index: this.index,
      total: this.doc?.sentences?.length || 0,
      state: this.state,
      pauseRemainingMs: this._pauseRemainingMs,
      lastSpokenWord: this.lastSpokenWord,
      pendingResumePrompt: this.pendingResumePrompt,
      settings: this.settings
    });
  }

  /** Clear any active inter-sentence pause timers. */
  _clearPauseTimers() {
    if (this._pauseTimerId) {
      clearTimeout(this._pauseTimerId);
      this._pauseTimerId = null;
    }
    if (this._countdownIntervalId) {
      clearInterval(this._countdownIntervalId);
      this._countdownIntervalId = null;
    }
    this._pauseRemainingMs = 0;
  }

  /** Load a parsed document object into the reader and check saved position. */
  async loadDocument(parsedDoc) {
    this.stop({ silent: true });
    this.doc = parsedDoc;
    this.docKey = makeDocumentKey(parsedDoc.name, parsedDoc.size);
    this.index = 0;
    this.lastSpokenWord = '';
    this.pendingResumePrompt = null;

    if (parsedDoc.detectedTamil && this.settings.language !== 'ta-IN') {
      // Gently inform if Tamil script is detected
      if (!this.tts.hasTamilVoice()) {
        this._notify();
        await this.tts.announce(
          `Document ${parsedDoc.name} loaded with ${parsedDoc.sentences.length} sentences. ` +
          `Tamil text detected, but ${this.tts.getTamilMissingHelpText()}`
        );
        return;
      }
    }

    const saved = getSavedPosition(this.settings, this.docKey);
    const total = parsedDoc.sentences.length;

    if (saved && saved.index > 0 && saved.index < total) {
      this.index = saved.index;
      this.pendingResumePrompt = { savedIndex: saved.index };
      this._notify();
      const humanNum = saved.index + 1;
      await this.tts.announce(
        `Document loaded, ${total} sentences. Continue from sentence ${humanNum}? Say yes to continue, or no to start from beginning.`
      );
    } else {
      this._notify();
      await this.tts.announce(
        `Document loaded, ${total} sentences. Say start to begin.`
      );
    }
  }

  /** Handle user's answer to "Continue from sentence N?" */
  async answerResumePrompt(shouldContinue) {
    if (!this.pendingResumePrompt) return false;
    const savedIndex = this.pendingResumePrompt.savedIndex;
    this.pendingResumePrompt = null;
    if (shouldContinue) {
      this.index = savedIndex;
      this._notify();
      await this.start();
    } else {
      this.index = 0;
      saveDocumentPosition(this.settings, this.docKey, 0, this.doc?.sentences?.length || 0);
      this._notify();
      await this.start();
    }
    return true;
  }

  /** Ensure a document is loaded; announce clearly if not. */
  async _ensureDocument() {
    if (!this.doc || !this.doc.sentences || this.doc.sentences.length === 0) {
      await this.tts.announce('No document is loaded yet. Say open document or press Enter on Open Document.');
      return false;
    }
    return true;
  }

  /** Start or resume reading from the current sentence index. */
  async start() {
    if (!(await this._ensureDocument())) return;

    if (this.pendingResumePrompt) {
      this.pendingResumePrompt = null;
    }

    if (this.state === 'pausing' || this.state === 'paused') {
      await this.continueReading();
      return;
    }

    if (this.index >= this.doc.sentences.length) {
      this.index = 0;
    }

    const token = ++this._loopToken;
    this._clearPauseTimers();
    this.state = 'reading';
    this._notify();
    await this._runReadingLoop(token);
  }

  /**
   * Core reading loop:
   * 1. Speak sentence[index] completely
   * 2. Save position
   * 3. If more sentences remain and pauseSeconds > 0:
   *    - state = 'pausing'
   *    - speak "Pausing"
   *    - wait pauseSeconds (skippable via continueReading())
   *    - speak "Resuming"
   * 4. Advance index and continue
   */
  async _runReadingLoop(token) {
    while (token === this._loopToken && this.doc && this.index < this.doc.sentences.length) {
      this.state = 'reading';
      this._notify();

      const sentence = this.doc.sentences[this.index];
      // Default fallback word for this sentence in case boundary events don't fire
      const words = sentence.match(/[\p{L}\p{N}'-]+/gu) || [];
      if (words.length > 0) {
        this.lastSpokenWord = words[words.length - 1];
      }

      saveDocumentPosition(this.settings, this.docKey, this.index, this.doc.sentences.length);
      this._notify();

      const res = await this.tts.speak(sentence, {
        lang: this.settings.language,
        rate: this.settings.speed,
        interrupt: true,
        updateStatus: false,
        onWordBoundary: (w) => {
          this.lastSpokenWord = w;
        }
      });

      if (res.interrupted || token !== this._loopToken) {
        return;
      }

      // Check if we reached the end of the document
      if (this.index >= this.doc.sentences.length - 1) {
        this.state = 'idle';
        saveDocumentPosition(this.settings, this.docKey, 0, this.doc.sentences.length);
        this._notify();
        await this.tts.announce('End of document reached. Say start from beginning to read again.');
        return;
      }

      // Advance index for next sentence
      this.index += 1;
      saveDocumentPosition(this.settings, this.docKey, this.index, this.doc.sentences.length);

      // Configurable inter-sentence pause
      const pauseSec = Number(this.settings.pauseSeconds) || 0;
      if (pauseSec > 0) {
        this.state = 'pausing';
        this._pauseRemainingMs = pauseSec * 1000;
        this._notify();

        const pauseAnnounce = await this.tts.speak('Pausing.', {
          lang: 'en-US',
          rate: this.settings.speed,
          interrupt: true,
          updateStatus: true
        });
        if (pauseAnnounce.interrupted || token !== this._loopToken) {
          return;
        }

        const completedWait = await this._waitForPause(token, pauseSec * 1000);
        if (!completedWait || token !== this._loopToken) {
          return;
        }

        const resumeAnnounce = await this.tts.speak('Resuming.', {
          lang: 'en-US',
          rate: this.settings.speed,
          interrupt: true,
          updateStatus: true
        });
        if (resumeAnnounce.interrupted || token !== this._loopToken) {
          return;
        }
      }
    }
  }

  /** Wait for pauseMs unless cancelled or skipped. Resolves true if wait finished naturally. */
  _waitForPause(token, pauseMs) {
    return new Promise((resolve) => {
      const startTime = Date.now();
      this._pauseRemainingMs = pauseMs;
      this._pauseResolve = resolve;

      this._countdownIntervalId = setInterval(() => {
        if (token !== this._loopToken) {
          this._clearPauseTimers();
          resolve(false);
          return;
        }
        const elapsed = Date.now() - startTime;
        this._pauseRemainingMs = Math.max(0, pauseMs - elapsed);
        this._notify();
      }, 250);

      this._pauseTimerId = setTimeout(() => {
        this._clearPauseTimers();
        this._pauseResolve = null;
        this._notify();
        resolve(token === this._loopToken);
      }, pauseMs);
    });
  }

  /** Manual pause (or confirm pausing). */
  async pause() {
    if (this.state === 'paused' || this.state === 'idle') {
      await this.tts.announce('Already paused.');
      return;
    }
    this._loopToken++;
    this._clearPauseTimers();
    if (this._pauseResolve) {
      const r = this._pauseResolve;
      this._pauseResolve = null;
      r(false);
    }
    this.tts.stop();
    this.state = 'paused';
    this._notify();
    await this.tts.announce('Paused. Say continue to resume.');
  }

  /** Skip remaining inter-sentence pause OR resume from manual pause. */
  async continueReading() {
    if (!(await this._ensureDocument())) return;

    if (this.pendingResumePrompt) {
      await this.answerResumePrompt(true);
      return;
    }

    if (this.state === 'pausing' || this.state === 'paused' || this.state === 'idle') {
      this._loopToken++;
      this._clearPauseTimers();
      if (this._pauseResolve) {
        const r = this._pauseResolve;
        this._pauseResolve = null;
        r(false);
      }
      const token = ++this._loopToken;
      this.state = 'reading';
      this._notify();
      const res = await this.tts.speak('Resuming.', {
        lang: 'en-US',
        rate: this.settings.speed,
        interrupt: true,
        updateStatus: true
      });
      if (res.interrupted || token !== this._loopToken) return;
      await this._runReadingLoop(token);
    }
  }

  /** Toggle between play/continue and pause. */
  async togglePlayPause() {
    if (this.state === 'reading') {
      await this.pause();
    } else if (this.state === 'pausing') {
      await this.continueReading();
    } else {
      await this.start();
    }
  }

  /** Stop reading completely and reset state to idle (keeps saved position). */
  async stop({ silent = false } = {}) {
    this._loopToken++;
    this._clearPauseTimers();
    if (this._pauseResolve) {
      const r = this._pauseResolve;
      this._pauseResolve = null;
      r(false);
    }
    this.tts.stop();
    this.state = 'idle';
    this._notify();
    if (!silent) {
      await this.tts.announce('Stopped.');
    }
  }

  /** Jump to sentence 1 and start reading. */
  async startFromBeginning() {
    if (!(await this._ensureDocument())) return;
    await this.stop({ silent: true });
    this.pendingResumePrompt = null;
    this.index = 0;
    saveDocumentPosition(this.settings, this.docKey, 0, this.doc.sentences.length);
    this._notify();
    await this.tts.announce('Starting from sentence 1.');
    await this.start();
  }

  /** Move to next sentence and read it (continuing playback loop). */
  async nextSentence() {
    if (!(await this._ensureDocument())) return;
    if (this.index >= this.doc.sentences.length - 1) {
      await this.tts.announce('Already at the last sentence.');
      return;
    }
    await this.stop({ silent: true });
    this.index += 1;
    this._notify();
    await this.start();
  }

  /** Move to previous sentence and read it. */
  async previousSentence() {
    if (!(await this._ensureDocument())) return;
    if (this.index <= 0) {
      await this.tts.announce('Already at sentence 1.');
      await this.start();
      return;
    }
    await this.stop({ silent: true });
    this.index -= 1;
    this._notify();
    await this.start();
  }

  /** Replay the current sentence (or previous if currently in inter-sentence pause). */
  async replaySentence() {
    if (!(await this._ensureDocument())) return;
    const wasPausing = this.state === 'pausing';
    await this.stop({ silent: true });
    if (wasPausing && this.index > 0) {
      // During inter-sentence pause, index was already incremented for the upcoming sentence
      this.index -= 1;
    }
    this._notify();
    await this.start();
  }

  /** Replay the last 2 sentences back-to-back, then continue. */
  async replayLastTwo() {
    if (!(await this._ensureDocument())) return;
    const wasPausing = this.state === 'pausing';
    await this.stop({ silent: true });
    const base = wasPausing && this.index > 0 ? this.index - 1 : this.index;
    this.index = Math.max(0, base - 1);
    this._notify();
    await this.tts.announce(`Replaying from sentence ${this.index + 1}.`);
    // Temporarily bypass pause between the two replayed sentences?
    // User expects to hear the last 2 sentences cleanly; read first without pause, then continue normal loop
    const token = ++this._loopToken;
    if (this.index < this.doc.sentences.length - 1) {
      this.state = 'reading';
      this._notify();
      const r1 = await this.tts.speak(this.doc.sentences[this.index], {
        lang: this.settings.language,
        rate: this.settings.speed,
        interrupt: true
      });
      if (r1.interrupted || token !== this._loopToken) return;
      this.index += 1;
    }
    await this._runReadingLoop(token);
  }

  /** Jump to 1-based sentence number N. */
  async goToSentence(oneBasedNum) {
    if (!(await this._ensureDocument())) return;
    const total = this.doc.sentences.length;
    const n = Math.round(Number(oneBasedNum));
    if (!Number.isFinite(n) || n < 1 || n > total) {
      await this.tts.announce(`Please choose a sentence number between 1 and ${total}.`);
      return;
    }
    await this.stop({ silent: true });
    this.pendingResumePrompt = null;
    this.index = n - 1;
    saveDocumentPosition(this.settings, this.docKey, this.index, total);
    this._notify();
    await this.tts.announce(`Going to sentence ${n}.`);
    await this.start();
  }

  /** Jump to question N, matching lines such as "2." "2)" "Q2" or "Question 2". */
  async goToQuestion(num) {
    if (!(await this._ensureDocument())) return;
    const n = Math.round(Number(num));
    const labelled = new RegExp(`^(?:question|q|கேள்வி)\\s*\\.?\\s*(?:no\\.?\\s*)?${n}(?!\\d)`, 'i');
    const numbered = new RegExp(`^${n}\\s*[.):](?!\\d)`);
    const { sentences } = this.doc;
    let found = sentences.findIndex((s) => labelled.test(s));
    if (found === -1) found = sentences.findIndex((s) => numbered.test(s));
    if (found === -1) {
      await this.tts.announce(`I could not find question ${n} in this document.`);
      return;
    }
    await this.goToSentence(found + 1);
  }

  /** Set playback speed within [0.5, 2.0] and announce. */
  async setSpeed(newSpeed) {
    const rounded = Math.round(Number(newSpeed) * 10) / 10;
    if (!Number.isFinite(rounded)) {
      await this.tts.announce('Please say a speed between 0.5 and 2.0.');
      return;
    }
    if (rounded > 2.0) {
      this.settings.speed = 2.0;
      saveSettings(this.settings);
      this._notify();
      await this.tts.announce('Speed is at maximum, 2.0.');
      return;
    }
    if (rounded < 0.5) {
      this.settings.speed = 0.5;
      saveSettings(this.settings);
      this._notify();
      await this.tts.announce('Speed is at minimum, 0.5.');
      return;
    }
    this.settings.speed = rounded;
    saveSettings(this.settings);
    this._notify();
    await this.tts.announce(`Speed ${rounded.toFixed(1)}.`);
  }

  async faster() {
    if (this.settings.speed >= 2.0) {
      await this.tts.announce('Speed is already at maximum, 2.0.');
      return;
    }
    await this.setSpeed(Math.min(2.0, this.settings.speed + 0.2));
  }

  async slower() {
    if (this.settings.speed <= 0.5) {
      await this.tts.announce('Speed is already at minimum, 0.5.');
      return;
    }
    await this.setSpeed(Math.max(0.5, this.settings.speed - 0.2));
  }

  /** Set inter-sentence pause in seconds (0 = no pause). */
  async setPauseSeconds(seconds) {
    const cleanSec = Math.max(0, Math.round(Number(seconds) || 0));
    this.settings.pauseSeconds = cleanSec;
    saveSettings(this.settings);
    this._notify();

    if (cleanSec === 0) {
      await this.tts.announce('No pause between sentences.');
    } else if (cleanSec % 60 === 0) {
      const mins = cleanSec / 60;
      await this.tts.announce(`Pause set to ${mins} ${mins === 1 ? 'minute' : 'minutes'}.`);
    } else {
      await this.tts.announce(`Pause set to ${cleanSec} ${cleanSec === 1 ? 'second' : 'seconds'}.`);
    }
  }

  /** Switch reading language between English ('en-US') and Tamil ('ta-IN'). */
  async setLanguage(lang) {
    if (lang === 'ta-IN') {
      if (!this.tts.hasTamilVoice()) {
        await this.tts.announce(this.tts.getTamilMissingHelpText());
        return false;
      }
      this.settings.language = 'ta-IN';
      saveSettings(this.settings);
      this._notify();
      await this.tts.announce('Reading language set to Tamil.');
      return true;
    }

    this.settings.language = 'en-US';
    saveSettings(this.settings);
    this._notify();
    await this.tts.announce('Reading language set to English.');
    return true;
  }

  /** Get the best word for "spell word" / "slow word" when no explicit word was spoken. */
  getCurrentTargetWord() {
    if (this.lastSpokenWord) return this.lastSpokenWord;
    if (this.doc && this.doc.sentences[this.index]) {
      const words = this.doc.sentences[this.index].match(/[\p{L}\p{N}'-]+/gu) || [];
      if (words.length > 0) return words[words.length - 1];
    }
    return '';
  }
}
