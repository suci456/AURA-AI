/**
 * tts.js — Offline-first SpeechSynthesis wrapper with local-voice enforcement,
 * Tamil voice diagnostics, aria-live screen-reader synchronization, and echo-safe state hooks.
 */

export class TTSEngine {
  constructor({ onSpeakingChange, onStatusMessage } = {}) {
    this.synth = window.speechSynthesis || null;
    this.onSpeakingChange = onSpeakingChange || (() => {});
    this.onStatusMessage = onStatusMessage || (() => {});
    this.voices = [];
    this.speaking = false;
    this._currentToken = 0;
    this._activeResolve = null;

    if (this.synth) {
      this._refreshVoices();
      if (typeof this.synth.onvoiceschanged !== 'undefined') {
        this.synth.onvoiceschanged = () => this._refreshVoices();
      }
    }
  }

  /** Refresh available voices from the browser. */
  _refreshVoices() {
    if (!this.synth) return [];
    this.voices = this.synth.getVoices() || [];
    return this.voices;
  }

  /** Return voices allowed under the current network state. */
  getAvailableVoices() {
    const all = this.voices.length ? this.voices : this._refreshVoices();
    if (!navigator.onLine) {
      // Offline requirement: strictly localService voices only
      return all.filter((v) => v.localService === true);
    }
    return all;
  }

  /** Find the best matching voice for a given BCP-47 language tag (e.g. 'en-US', 'ta-IN'). */
  findVoice(lang = 'en-US') {
    const pool = this.getAvailableVoices();
    const base = lang.toLowerCase().split('-')[0];
    const exact = lang.toLowerCase();

    // Prefer exact match, preferring localService even when online for low latency
    const exactLocal = pool.find((v) => v.lang.toLowerCase() === exact && v.localService);
    if (exactLocal) return exactLocal;

    const exactAny = pool.find((v) => v.lang.toLowerCase() === exact);
    if (exactAny) return exactAny;

    const baseLocal = pool.find((v) => v.lang.toLowerCase().startsWith(base) && v.localService);
    if (baseLocal) return baseLocal;

    const baseAny = pool.find((v) => v.lang.toLowerCase().startsWith(base));
    if (baseAny) return baseAny;

    // Fallback to default English or first available local voice
    return pool.find((v) => v.default) || pool[0] || null;
  }

  /** Check whether a Tamil voice (ta-IN / ta) is available right now. */
  hasTamilVoice() {
    const pool = this.getAvailableVoices();
    return pool.some((v) => v.lang.toLowerCase().startsWith('ta'));
  }

  /** Spoken instructions when Tamil voice data is missing. */
  getTamilMissingHelpText() {
    return (
      'Tamil voice is missing on this device. ' +
      'To install it on Android, open Settings, go to Text to speech, choose Google, ' +
      'tap Install voice data, and download Tamil.'
    );
  }

  /**
   * Stop any ongoing speech immediately and resolve pending promises cleanly.
   */
  stop() {
    this._currentToken++;
    if (this._activeResolve) {
      const resolve = this._activeResolve;
      this._activeResolve = null;
      resolve({ interrupted: true });
    }
    if (this.synth) {
      try {
        this.synth.cancel();
      } catch (err) {
        console.warn('speechSynthesis.cancel error:', err);
      }
    }
    this._setSpeaking(false);
  }

  _setSpeaking(flag) {
    if (this.speaking !== flag) {
      this.speaking = flag;
      this.onSpeakingChange(flag);
    }
  }

  /**
   * Speak text aloud. Cancels previous speech unless queue=true.
   * Returns a Promise resolving to { interrupted: boolean }.
   */
  speak(text, { lang = 'en-US', rate = 1.0, pitch = 1.0, interrupt = true, updateStatus = false, onWordBoundary = null } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve({ interrupted: false });

    if (updateStatus) {
      this.onStatusMessage(clean);
    }

    if (!this.synth) {
      // Fallback for environments without SpeechSynthesis: still update aria-live
      this.onStatusMessage(clean);
      return Promise.resolve({ interrupted: false });
    }

    if (interrupt) {
      this.stop();
    }

    const token = ++this._currentToken;
    const clampedRate = Math.max(0.5, Math.min(2.0, Number(rate) || 1.0));

    return new Promise((resolve) => {
      // Small delay after cancel() avoids Chrome Android skipping utterances
      const delay = interrupt ? 35 : 0;
      setTimeout(() => {
        if (token !== this._currentToken) {
          resolve({ interrupted: true });
          return;
        }

        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = lang;
        utterance.rate = clampedRate;
        utterance.pitch = pitch;

        const voice = this.findVoice(lang);
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        }

        this._activeResolve = resolve;
        this._setSpeaking(true);

        let finished = false;
        let watchdogId = null;
        const finish = (interrupted) => {
          if (finished) return;
          finished = true;
          if (watchdogId) {
            clearInterval(watchdogId);
            watchdogId = null;
          }
          if (this._activeResolve === resolve) {
            this._activeResolve = null;
          }
          if (token === this._currentToken) {
            this._setSpeaking(false);
          }
          resolve({ interrupted });
        };

        utterance.onend = () => finish(token !== this._currentToken);
        if (typeof onWordBoundary === 'function') {
          utterance.onboundary = (ev) => {
            if (ev.name === 'word' && typeof ev.charIndex === 'number') {
              const tail = clean.slice(ev.charIndex);
              const m = tail.match(/^[\p{L}\p{N}'-]+/u);
              if (m && m[0]) onWordBoundary(m[0]);
            }
          };
        }
        utterance.onerror = (ev) => {
          // 'interrupted' and 'canceled' are normal when user stops or skips
          if (ev.error !== 'interrupted' && ev.error !== 'canceled') {
            console.warn('TTS utterance error:', ev.error);
          }
          finish(true);
        };

        try {
          this.synth.speak(utterance);
          // Watchdog: if the browser TTS engine silently drops speech (e.g. no voices installed)
          // or stalls, avoid hanging the reading loop indefinitely.
          const startedAt = Date.now();
          watchdogId = setInterval(() => {
            if (finished || token !== this._currentToken) {
              clearInterval(watchdogId);
              watchdogId = null;
              return;
            }
            const elapsed = Date.now() - startedAt;
            if (this.synth.speaking && this.synth.paused) {
              this.synth.resume();
            } else if (elapsed > 1500 && !this.synth.speaking && !this.synth.pending) {
              finish(false);
            }
          }, 500);
        } catch (err) {
          console.warn('speechSynthesis.speak error:', err);
          finish(true);
        }
      }, delay);
    });
  }

  /** Speak a system status message aloud and update the aria-live status region. */
  announce(text, { lang = 'en-US', rate = 1.0 } = {}) {
    return this.speak(text, { lang, rate, interrupt: true, updateStatus: true });
  }
}
