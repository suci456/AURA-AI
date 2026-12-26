/**
 * wordhelp.js — "I didn't understand that word" helper.
 * Provides slow pronunciation, everyday phonetic spelling (e.g. "E as in Eye"),
 * offline 5000-word dictionary lookup, and online Dictionary API fallback.
 */

export const PHONETIC_MAP = {
  A: 'Apple',
  B: 'Boy',
  C: 'Cat',
  D: 'Dog',
  E: 'Eye',
  F: 'Fish',
  G: 'Goat',
  H: 'Hat',
  I: 'Ice',
  J: 'Jug',
  K: 'Kite',
  L: 'Lion',
  M: 'Mango',
  N: 'Nest',
  O: 'Orange',
  P: 'Pen',
  Q: 'Queen',
  R: 'Rose',
  S: 'Sun',
  T: 'Tree',
  U: 'Umbrella',
  V: 'Van',
  W: 'Water',
  X: 'X-ray',
  Y: 'Yellow',
  Z: 'Zebra',
  '0': 'Zero',
  '1': 'One',
  '2': 'Two',
  '3': 'Three',
  '4': 'Four',
  '5': 'Five',
  '6': 'Six',
  '7': 'Seven',
  '8': 'Eight',
  '9': 'Nine'
};

export class WordHelper {
  constructor({ tts, onWordPanelUpdate }) {
    this.tts = tts;
    this.onWordPanelUpdate = onWordPanelUpdate || (() => {});
    this.dictionary = null;
    this._loadingPromise = null;
  }

  /** Lazy-load the bundled offline ~5,000-word dictionary JSON. */
  async loadOfflineDictionary() {
    if (this.dictionary) return this.dictionary;
    if (this._loadingPromise) return this._loadingPromise;

    this._loadingPromise = fetch('./libs/dictionary.json')
      .then((res) => (res.ok ? res.json() : {}))
      .then((data) => {
        this.dictionary = data || {};
        return this.dictionary;
      })
      .catch((err) => {
        console.warn('Could not load offline dictionary:', err);
        this.dictionary = {};
        return this.dictionary;
      });

    return this._loadingPromise;
  }

  /** Normalize a token down to clean lookup form. */
  cleanWord(raw) {
    return String(raw || '')
      .trim()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  }

  /** Build letter-by-letter string and everyday-word phonetic string. */
  buildSpelling(word) {
    const clean = this.cleanWord(word);
    const chars = Array.from(clean);
    const letters = [];
    const phrases = [];

    for (const ch of chars) {
      const upper = ch.toUpperCase();
      if (PHONETIC_MAP[upper]) {
        letters.push(upper);
        phrases.push(`${upper} as in ${PHONETIC_MAP[upper]}`);
      } else if (/[\p{L}\p{N}]/u.test(ch)) {
        letters.push(ch);
        phrases.push(ch);
      }
    }
    return {
      lettersText: letters.join('. '),
      phoneticText: phrases.join(', '),
      phrases
    };
  }

  /** Spell every word of a sentence. One-letter words get an example, e.g. "A, Apple". */
  async spellSentence(sentence, { lang = 'en-US' } = {}) {
    const words = String(sentence || '').match(/[\p{L}\p{M}\p{N}'’]+/gu) || [];
    if (!words.length) {
      await this.tts.announce('No sentence selected yet. Open a document and start reading first.');
      return;
    }
    const segmenter = new Intl.Segmenter(lang, { granularity: 'grapheme' });
    let interrupt = true;
    for (const word of words) {
      const chars = Array.from(segmenter.segment(word), (s) => s.segment)
        .filter((ch) => /[\p{L}\p{N}]/u.test(ch))
        .map((ch) => ch.toUpperCase());
      if (!chars.length) continue;
      const example = chars.length === 1 ? PHONETIC_MAP[chars[0]] : null;
      const text = example
        ? `${chars[0]}, ${example}.`
        : chars.length === 1 ? `${word}.` : `${word}. ${chars.join('. ')}.`;
      const result = await this.tts.speak(text, { lang, rate: 0.65, interrupt, updateStatus: true });
      if (result.interrupted) return;
      interrupt = false;
    }
  }

  /**
   * Look up word meaning and sample sentence:
   * 1. Check bundled offline dictionary.json (exact, then simple inflection stems)
   * 2. If missing and online, fall back to Free Dictionary API
   */
  async lookupDefinition(rawWord) {
    const clean = this.cleanWord(rawWord).toLowerCase();
    if (!clean) return null;

    const dict = await this.loadOfflineDictionary();
    const candidates = [clean];
    if (clean.endsWith('ies') && clean.length > 4) candidates.push(clean.slice(0, -3) + 'y');
    if (clean.endsWith('es') && clean.length > 3) candidates.push(clean.slice(0, -2));
    if (clean.endsWith('s') && clean.length > 3) candidates.push(clean.slice(0, -1));
    if (clean.endsWith('ed') && clean.length > 4) {
      candidates.push(clean.slice(0, -2));
      candidates.push(clean.slice(0, -1));
    }
    if (clean.endsWith('ing') && clean.length > 5) {
      candidates.push(clean.slice(0, -3));
      candidates.push(clean.slice(0, -3) + 'e');
    }

    for (const candidate of candidates) {
      if (dict[candidate]) {
        return {
          word: candidate,
          meaning: dict[candidate].m || dict[candidate].meaning || '',
          example: dict[candidate].e || dict[candidate].example || '',
          source: 'offline'
        };
      }
    }

    // Online fallback when internet is available
    if (navigator.onLine) {
      try {
        const resp = await fetch(
          `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (resp.ok) {
          const json = await resp.json();
          const first = Array.isArray(json) ? json[0] : null;
          const meanings = first?.meanings || [];
          for (const m of meanings) {
            const def = m.definitions?.[0];
            if (def?.definition) {
              return {
                word: first.word || clean,
                meaning: def.definition,
                example: def.example || '',
                source: 'online'
              };
            }
          }
        }
      } catch (err) {
        console.warn('Online dictionary fallback failed:', err);
      }
    }

    return null;
  }

  /**
   * Perform full word assistance:
   * - Speak word slowly
   * - Spell slowly letter by letter + everyday examples
   * - Speak meaning and sample sentence (when available)
   */
  async explainWord(rawWord, { mode = 'spell', lang = 'en-US' } = {}) {
    const word = this.cleanWord(rawWord);
    if (!word) {
      await this.tts.announce('No word selected yet. Start reading a document or say I didn\'t understand followed by a word.');
      return;
    }

    const { lettersText, phoneticText, phrases } = this.buildSpelling(word);
    const entry = await this.lookupDefinition(word);

    this.onWordPanelUpdate({
      word,
      lettersText,
      phoneticText,
      phrases,
      meaning: entry?.meaning || '',
      example: entry?.example || '',
      source: entry?.source || (navigator.onLine ? 'none' : 'offline-missing')
    });

    if (mode === 'slow') {
      const r1 = await this.tts.speak(`Slow word: ${word}.`, { lang, rate: 0.5, updateStatus: true });
      if (r1.interrupted) return;
      await this.tts.speak(word, { lang, rate: 0.5, interrupt: false });
      return;
    }

    // Read the word very slowly first
    const rWord = await this.tts.speak(`Word: ${word}.`, { lang, rate: 0.55, updateStatus: true });
    if (rWord.interrupted) return;

    if (lettersText) {
      const rLetters = await this.tts.speak(`Spelled: ${lettersText}.`, { lang: 'en-US', rate: 0.65, interrupt: false });
      if (rLetters.interrupted) return;
      const rPhon = await this.tts.speak(phoneticText, { lang: 'en-US', rate: 0.85, interrupt: false });
      if (rPhon.interrupted) return;
    }

    if (entry?.meaning) {
      const rMean = await this.tts.speak(`Meaning: ${entry.meaning}`, { lang: 'en-US', rate: 0.95, interrupt: false });
      if (rMean.interrupted) return;
      if (entry.example) {
        await this.tts.speak(`Sample sentence: ${entry.example}`, { lang: 'en-US', rate: 0.95, interrupt: false });
      }
    } else if (!navigator.onLine) {
      await this.tts.speak(
        `Meaning for ${word} is not in the offline dictionary, and internet is off.`,
        { lang: 'en-US', rate: 0.95, interrupt: false }
      );
    } else {
      await this.tts.speak(
        `No dictionary definition was found for ${word}.`,
        { lang: 'en-US', rate: 0.95, interrupt: false }
      );
    }
  }
}
