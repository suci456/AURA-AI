/**
 * voice.js — Dual-mode Voice Command Engine + Natural Command Parser.
 * - Online: Web SpeechRecognition
 * - Offline: Automatic switch to Vosk-browser (WASM) with command grammar
 * - Echo guard: ignores incoming audio while TTS is actively speaking
 * - Speaks active mode ("Online voice mode" / "Offline voice mode")
 */

const NUMBER_WORDS = {
  zero: 0, oh: 0, one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4,
  five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100
};

/** Grammar phrases used by Vosk offline recognizer for fast, accurate command matching. */
export const VOSK_COMMAND_GRAMMAR = [
  'open document', 'start', 'play', 'stop', 'pause', 'continue', 'resume',
  'start from beginning', 'beginning', 'next sentence', 'next',
  'previous sentence', 'previous', 'replay sentence', 'replay',
  'replay last two sentences', 'replay last 2 sentences',
  'go to sentence number', 'sentence number',
  'go to question number', 'go to question', 'question number', 'faster', 'slower', 'speed',
  'no pause', 'pause seconds', 'pause minutes',
  'read in tamil', 'read in english', 'tamil', 'english',
  'spell word', 'spell words', 'spell sentence', 'slow word', 'repeat word', "i didn't understand", 'i did not understand',
  'read table', 'next row', 'previous row', 'read column',
  'describe chart', 'give summary', 'what is the highest bar',
  'dark', 'amber on black', 'amber', 'soft grey', 'soft gray',
  'bigger text', 'smaller text', 'bigger buttons', 'smaller buttons',
  'help', 'yes', 'no', 'point',
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'fifteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty',
  'second', 'seconds', 'minute', 'minutes',
  '[unk]'
];

/** Convert spoken English number expressions ("twelve", "one point two", "25") into a Number. */
export function parseSpokenNumber(text) {
  const cleaned = String(text || '').toLowerCase().trim();
  // Direct numeric match like "1.2" or "12"
  const digitMatch = cleaned.match(/\d+(?:\.\d+)?/);
  if (digitMatch) return Number(digitMatch[0]);

  // "one point two"
  const pointMatch = cleaned.match(/\b([a-z]+)\s+point\s+([a-z]+)\b/);
  if (pointMatch && pointMatch[1] in NUMBER_WORDS && pointMatch[2] in NUMBER_WORDS) {
    return Number(`${NUMBER_WORDS[pointMatch[1]]}.${NUMBER_WORDS[pointMatch[2]]}`);
  }

  // Compound number words e.g. "twenty five"
  const tokens = cleaned.split(/\s+/);
  let total = 0;
  let found = false;
  for (const tok of tokens) {
    if (tok in NUMBER_WORDS) {
      found = true;
      const val = NUMBER_WORDS[tok];
      if (val === 100) {
        total = (total || 1) * 100;
      } else {
        total += val;
      }
    }
  }
  return found ? total : NaN;
}

/**
 * Parse a transcript into a structured action object.
 * Returns { action, ...params } or null if unrecognized.
 */
export function parseVoiceCommand(rawTranscript, { hasFigure = false } = {}) {
  const original = String(rawTranscript || '').trim();
  if (!original || original === '[unk]') return null;
  const text = original
    .toLowerCase()
    .replace(/[.,!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Resume prompt yes / no
  if (/^(yes|yeah|yep|continue reading|resume reading)$/.test(text)) return { action: 'yes' };
  if (/^(no|nope|from beginning)$/.test(text)) return { action: 'no' };

  // Document open
  if (/^(open document|open file|load document|choose document)$/.test(text)) {
    return { action: 'open_document' };
  }

  // Reading navigation & playback
  if (/^(start from beginning|from the beginning|beginning|restart)$/.test(text)) {
    return { action: 'beginning' };
  }
  if (/^(replay last (?:2|two) sentences|last (?:2|two) sentences)$/.test(text)) {
    return { action: 'replay_two' };
  }
  if (/^(replay sentence|replay|repeat sentence)$/.test(text)) {
    return { action: 'replay' };
  }
  if (/^(next sentence|next)$/.test(text)) {
    return { action: 'next' };
  }
  if (/^(previous sentence|previous|back)$/.test(text)) {
    return { action: 'previous' };
  }
  if (/^(start|play|read)$/.test(text)) {
    return { action: 'start' };
  }
  if (/^(continue|resume)$/.test(text)) {
    return { action: 'continue' };
  }
  if (/^(stop|stop reading)$/.test(text)) {
    return { action: 'stop' };
  }

  // Pause configuration vs immediate pause
  if (/^(no pause|zero pause|disable pause)$/.test(text)) {
    return { action: 'set_pause', seconds: 0 };
  }
  const pauseMinMatch = text.match(/^pause\s+(.+?)\s+minutes?$/);
  if (pauseMinMatch) {
    const n = parseSpokenNumber(pauseMinMatch[1]);
    if (Number.isFinite(n)) return { action: 'set_pause', seconds: Math.round(n * 60) };
  }
  const pauseSecMatch = text.match(/^pause\s+(.+?)\s+seconds?$/);
  if (pauseSecMatch) {
    const n = parseSpokenNumber(pauseSecMatch[1]);
    if (Number.isFinite(n)) return { action: 'set_pause', seconds: Math.round(n) };
  }
  if (/^(pause|pause reading)$/.test(text)) {
    return { action: 'pause' };
  }

  // Go to sentence number N
  const gotoMatch = text.match(/^(?:go to )?sentence(?: number)?\s+(.+)$/);
  if (gotoMatch) {
    const n = parseSpokenNumber(gotoMatch[1]);
    if (Number.isFinite(n)) return { action: 'goto_sentence', number: n };
  }

  // Go to question number N
  const questionMatch = text.match(/^(?:go to |goto )?(?:the )?question(?: number| no\.?)?\s+(.+)$/);
  if (questionMatch) {
    const n = parseSpokenNumber(questionMatch[1]);
    if (Number.isFinite(n)) return { action: 'goto_question', number: n };
  }

  // Speed commands
  if (/^(faster|speed up|increase speed)$/.test(text)) return { action: 'faster' };
  if (/^(slower|slow down|decrease speed)$/.test(text)) return { action: 'slower' };
  const speedMatch = text.match(/^(?:set )?speed(?:\s+to)?\s+(.+)$/);
  if (speedMatch) {
    const n = parseSpokenNumber(speedMatch[1]);
    if (Number.isFinite(n)) return { action: 'set_speed', speed: n };
  }

  // Language switching
  if (/\bread in tamil\b|^tamil$/.test(text)) return { action: 'lang_tamil' };
  if (/\bread in english\b|^english$/.test(text)) return { action: 'lang_english' };

  // Spell every word of the current sentence
  if (/^(spell words|spell (?:the |this )?sentence|spell all(?: the)? words)$/.test(text)) {
    return { action: 'spell_sentence' };
  }

  // Word assistance ("I didn't understand <word>", "spell word", "repeat word <word>", "slow word")
  if (/^(spell word|spell last word|spell that word)$/.test(text)) {
    return { action: 'spell_word', word: '' };
  }
  if (/^(slow word|slowly|say word slowly)$/.test(text)) {
    return { action: 'slow_word', word: '' };
  }
  const didntUnderstandMatch = text.match(/^(?:i )?(?:didn't|did not) understand(?: the word)?\s+(.+)$/);
  if (didntUnderstandMatch) {
    return { action: 'spell_word', word: didntUnderstandMatch[1].trim() };
  }
  const repeatWordMatch = text.match(/^(?:repeat|spell)(?: the)? word\s+(.+)$/);
  if (repeatWordMatch) {
    return { action: 'spell_word', word: repeatWordMatch[1].trim() };
  }

  // Tables
  if (/^(read table|table)$/.test(text)) return { action: 'read_table' };
  if (/^(next row)$/.test(text)) return { action: 'next_row' };
  if (/^(previous row)$/.test(text)) return { action: 'previous_row' };
  const colMatch = text.match(/^read column\s+(.+)$/);
  if (colMatch) return { action: 'read_column', column: colMatch[1].trim() };

  // Theme & UI sizing
  if (/^(amber on black|amber theme|amber)$/.test(text)) return { action: 'theme', theme: 'amber' };
  if (/^(soft grey|soft gray|grey theme|gray theme)$/.test(text)) return { action: 'theme', theme: 'grey' };
  if (/^(dark|dark theme|default theme)$/.test(text)) return { action: 'theme', theme: 'dark' };
  if (/^(bigger text|larger text|increase text)$/.test(text)) return { action: 'bigger_text' };
  if (/^(smaller text|decrease text)$/.test(text)) return { action: 'smaller_text' };
  if (/^(bigger buttons|larger buttons)$/.test(text)) return { action: 'bigger_buttons' };
  if (/^(smaller buttons)$/.test(text)) return { action: 'smaller_buttons' };

  // Help
  if (/^(help|commands|what can i say)$/.test(text)) return { action: 'help' };

  // Chart / Diagram questions
  if (
    /^(describe chart|describe figure|describe diagram|read chart|give summary|summarize chart)/.test(text) ||
    (hasFigure && /^(what|which|how|compare|value|tell|explain|show|describe|is there|highest|lowest|total)/.test(text))
  ) {
    return { action: 'chart_question', question: original };
  }

  return null;
}

export class VoiceController {
  constructor({ tts, onCommand, onModeChange, onTranscript }) {
    this.tts = tts;
    this.onCommand = onCommand || (() => {});
    this.onModeChange = onModeChange || (() => {});
    this.onTranscript = onTranscript || (() => {});

    this.enabled = false;
    this.mode = navigator.onLine ? 'online' : 'offline'; // 'online' | 'offline'
    this.isMutedByTts = false;

    // Online Web SpeechRecognition state
    this._recognition = null;
    this._restartTimer = null;

    // Offline Vosk state
    this._voskModel = null;
    this._voskRecognizer = null;
    this._audioCtx = null;
    this._mediaStream = null;
    this._processorNode = null;
    this._sourceNode = null;
    this._voskLoading = false;

    window.addEventListener('online', () => this._handleConnectivityChange(true));
    window.addEventListener('offline', () => this._handleConnectivityChange(false));
  }

  /** Pause recognition temporarily while TTS speaks so we don't hear ourselves. */
  setTtsSpeaking(speaking) {
    this.isMutedByTts = speaking;
  }

  async _handleConnectivityChange(isOnline) {
    const nextMode = isOnline && this._hasSpeechRecognition() ? 'online' : 'offline';
    if (nextMode === this.mode) return;
    this.mode = nextMode;
    this.onModeChange(this.mode, this.enabled);

    if (this.enabled) {
      await this._stopCurrentRecognizer();
      await this._startCurrentRecognizer({ announceMode: true });
    } else {
      await this.tts.announce(this.mode === 'online' ? 'Online voice mode.' : 'Offline voice mode.');
    }
  }

  _hasSpeechRecognition() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  /** Toggle continuous voice command listening on or off. */
  async toggle() {
    if (this.enabled) {
      await this.stopListening();
    } else {
      await this.startListening();
    }
  }

  async startListening() {
    if (this.enabled) return;
    this.enabled = true;
    this.mode = navigator.onLine && this._hasSpeechRecognition() ? 'online' : 'offline';
    this.onModeChange(this.mode, true);
    await this._startCurrentRecognizer({ announceMode: true });
  }

  async stopListening() {
    this.enabled = false;
    await this._stopCurrentRecognizer();
    this.onModeChange(this.mode, false);
    await this.tts.announce('Voice microphone off.');
  }

  async _startCurrentRecognizer({ announceMode = false } = {}) {
    if (!this.enabled) return;
    if (this.mode === 'online' && this._hasSpeechRecognition()) {
      if (announceMode) {
        await this.tts.announce('Online voice mode.');
      }
      this._startWebSpeech();
    } else {
      this.mode = 'offline';
      this.onModeChange('offline', this.enabled);
      if (announceMode) {
        await this.tts.announce('Offline voice mode. Loading offline speech recognizer.');
      }
      await this._startVoskOffline();
    }
  }

  async _stopCurrentRecognizer() {
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
    if (this._recognition) {
      try {
        this._recognition.onend = null;
        this._recognition.onerror = null;
        this._recognition.onresult = null;
        this._recognition.stop();
      } catch {
        // ignore
      }
      this._recognition = null;
    }

    if (this._processorNode) {
      try {
        this._processorNode.disconnect();
      } catch {}
      this._processorNode = null;
    }
    if (this._sourceNode) {
      try {
        this._sourceNode.disconnect();
      } catch {}
      this._sourceNode = null;
    }
    if (this._mediaStream) {
      try {
        this._mediaStream.getTracks().forEach((t) => t.stop());
      } catch {}
      this._mediaStream = null;
    }
    if (this._audioCtx) {
      try {
        await this._audioCtx.close();
      } catch {}
      this._audioCtx = null;
    }
    if (this._voskRecognizer) {
      try {
        this._voskRecognizer.remove();
      } catch {}
      this._voskRecognizer = null;
    }
  }

  _startWebSpeech() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      this.mode = 'offline';
      this._startVoskOffline();
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      if (this.isMutedByTts) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          const transcript = event.results[i][0]?.transcript || '';
          this._dispatchTranscript(transcript);
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.enabled = false;
        this.onModeChange(this.mode, false);
        this.tts.announce('Microphone permission was denied. Please use keyboard shortcuts or big buttons.');
        return;
      }
      if (ev.error === 'network' && this.enabled) {
        // Fallback smoothly to offline Vosk if speech server is unreachable
        this.mode = 'offline';
        this.onModeChange('offline', true);
        this._stopCurrentRecognizer().then(() => this._startVoskOffline());
      }
    };

    rec.onend = () => {
      if (this.enabled && this.mode === 'online') {
        this._restartTimer = setTimeout(() => {
          if (this.enabled && this.mode === 'online') {
            this._startWebSpeech();
          }
        }, 250);
      }
    };

    try {
      rec.start();
      this._recognition = rec;
    } catch (err) {
      console.warn('SpeechRecognition start failed:', err);
    }
  }

  async _startVoskOffline() {
    if (this._voskLoading || !this.enabled) return;
    if (!window.Vosk || typeof window.Vosk.createModel !== 'function') {
      await this.tts.announce('Offline voice library is not available. Please use keyboard shortcuts or buttons.');
      this.enabled = false;
      this.onModeChange(this.mode, false);
      return;
    }

    this._voskLoading = true;
    try {
      if (!this._voskModel) {
        const modelUrl = new URL('./libs/vosk/vosk-model-small-en-us-0.15.tar.gz', window.location.href).href;
        this._voskModel = await window.Vosk.createModel(modelUrl);
      }

      if (!this.enabled || this.mode !== 'offline') {
        this._voskLoading = false;
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1,
          sampleRate: 16000
        }
      });

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audioCtx = new AudioCtx({ sampleRate: 16000 });
      const sampleRate = audioCtx.sampleRate;

      const recognizer = new this._voskModel.KaldiRecognizer(
        sampleRate,
        JSON.stringify(VOSK_COMMAND_GRAMMAR)
      );

      recognizer.on('result', (message) => {
        if (this.isMutedByTts) return;
        const txt = message?.result?.text || '';
        if (txt && txt !== '[unk]') {
          this._dispatchTranscript(txt);
        }
      });

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        if (!this.enabled || this.isMutedByTts) return;
        try {
          const channelData = event.inputBuffer.getChannelData(0);
          recognizer.acceptWaveformFloat(channelData, sampleRate);
        } catch (err) {
          console.warn('Vosk audio process error:', err);
        }
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);

      this._mediaStream = stream;
      this._audioCtx = audioCtx;
      this._sourceNode = source;
      this._processorNode = processor;
      this._voskRecognizer = recognizer;

      await this.tts.announce('Offline voice mode ready.');
    } catch (err) {
      console.warn('Vosk offline initialization failed:', err);
      this.enabled = false;
      this.onModeChange(this.mode, false);
      await this.tts.announce('Could not start offline voice microphone. Keyboard shortcuts and buttons are always ready.');
    } finally {
      this._voskLoading = false;
    }
  }

  _dispatchTranscript(transcript) {
    const clean = String(transcript || '').trim();
    if (!clean) return;
    this.onTranscript(clean);
    this.onCommand(clean);
  }
}
