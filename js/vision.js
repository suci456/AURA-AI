/**
 * vision.js — Diagrams, Charts, and Tables Engine.
 * - Online: Sends detected figure + user's spoken question to Gemini (free tier) or Claude API,
 *   keeping conversation history for follow-ups ("highest bar?", "value of March?", etc.).
 * - Offline: Speaks "Chart questions need internet. I can read the text inside the chart instead."
 *   and runs local Tesseract OCR to extract labels and numbers.
 * - Tables: Navigates extracted tables row-by-row and column-by-column.
 */

import { runOcrOnImage } from './documents.js';

export class VisionAndTableEngine {
  constructor({ tts, settings, onFigureUpdate, onTableUpdate }) {
    this.tts = tts;
    this.settings = settings;
    this.onFigureUpdate = onFigureUpdate || (() => {});
    this.onTableUpdate = onTableUpdate || (() => {});

    this.figures = [];
    this.activeFigureIndex = 0;
    this.figureHistory = []; // follow-up Q&A memory for current figure

    this.tables = [];
    this.activeTableIndex = 0;
    this.activeRowIndex = 0;
  }

  /** Load figures and tables from a newly parsed document. */
  setDocumentAssets({ figures = [], tables = [] }) {
    this.figures = figures;
    this.activeFigureIndex = 0;
    this.figureHistory = [];

    this.tables = tables;
    this.activeTableIndex = 0;
    this.activeRowIndex = 0;

    this.onFigureUpdate(this.getActiveFigure(), this.figures.length, this.activeFigureIndex);
    this.onTableUpdate(this.getActiveTable(), this.activeRowIndex, this.tables.length, this.activeTableIndex);
  }

  getActiveFigure() {
    return this.figures[this.activeFigureIndex] || null;
  }

  getActiveTable() {
    return this.tables[this.activeTableIndex] || null;
  }

  /** Split a data URL into { mimeType, base64 }. */
  _parseDataUrl(dataUrl) {
    const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    return { mimeType: match[1], base64: match[2] };
  }

  /** Ask a question about the current figure/chart/diagram. */
  async askFigureQuestion(question = 'Describe this figure in full detail: figure type, title, axes, categories, and all values.') {
    const figure = this.getActiveFigure();
    if (!figure) {
      await this.tts.announce('No chart or diagram was found in the current document.');
      return;
    }

    // Offline path: mandatory spoken message + local OCR fallback
    if (!navigator.onLine) {
      await this._runOfflineChartOcr(figure);
      return;
    }

    const apiKey = (this.settings.apiKey || '').trim();
    if (!apiKey) {
      await this.tts.announce(
        'No AI API key is set in Settings. I will read the text inside the chart offline instead.'
      );
      await this._runOfflineChartOcr(figure, { skipOfflineNotice: true });
      return;
    }

    await this.tts.announce('Analyzing chart. Please wait.');

    try {
      const answer =
        this.settings.aiProvider === 'claude'
          ? await this._callClaudeVision(figure, question, apiKey)
          : await this._callGeminiVision(figure, question, apiKey);

      this.figureHistory.push({ q: question, a: answer });
      this.onFigureUpdate(figure, this.figures.length, this.activeFigureIndex, answer);
      await this.tts.announce(answer);
    } catch (err) {
      console.warn('Vision AI error:', err);
      await this.tts.announce(
        `Could not reach the Vision AI service: ${err.message}. Reading text inside the chart instead.`
      );
      await this._runOfflineChartOcr(figure, { skipOfflineNotice: true });
    }
  }

  async _runOfflineChartOcr(figure, { skipOfflineNotice = false } = {}) {
    if (!skipOfflineNotice) {
      await this.tts.announce('Chart questions need internet. I can read the text inside the chart instead.');
    }
    try {
      const text = await runOcrOnImage(figure.dataUrl);
      if (!text) {
        const msg = 'No readable labels or numbers were found inside this figure.';
        this.onFigureUpdate(figure, this.figures.length, this.activeFigureIndex, msg);
        await this.tts.announce(msg);
        return;
      }
      const cleanLines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join('. ');
      const spoken = `Text and numbers found in ${figure.label}: ${cleanLines}`;
      this.onFigureUpdate(figure, this.figures.length, this.activeFigureIndex, spoken);
      await this.tts.announce(spoken);
    } catch (err) {
      console.warn('Offline chart OCR failed:', err);
      await this.tts.announce('Unable to read text from this chart.');
    }
  }

  _buildVisionSystemInstruction() {
    return (
      'You are helping a blind person understand a chart, diagram, or figure by voice. ' +
      'Be clear, direct, and avoid markdown symbols or asterisks. ' +
      'When describing a chart for the first time, always state: ' +
      '1) Figure type, 2) Title, 3) Axes and units, 4) All categories, and 5) ALL exact or estimated data values. ' +
      'For follow-up questions, answer accurately and concisely based on the figure.'
    );
  }

  async _callGeminiVision(figure, question, apiKey) {
    const parsed = this._parseDataUrl(figure.dataUrl);
    if (!parsed) throw new Error('Invalid image data.');

    const contents = [
      {
        role: 'user',
        parts: [
          {
            text:
              `${this._buildVisionSystemInstruction()}\n\n` +
              (this.figureHistory.length
                ? 'Previous Q&A on this figure:\n' +
                  this.figureHistory.map((h) => `User: ${h.q}\nAssistant: ${h.a}`).join('\n') +
                  '\n\n'
                : '') +
              `Question: ${question}`
          },
          {
            inline_data: {
              mime_type: parsed.mimeType,
              data: parsed.base64
            }
          }
        ]
      }
    ];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents }),
      signal: AbortSignal.timeout(20000)
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Gemini error ${resp.status}: ${errText.slice(0, 120)}`);
    }
    const data = await resp.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join(' ').trim();
    if (!text) throw new Error('Empty response from Gemini.');
    return text.replace(/[*#`_]/g, '');
  }

  async _callClaudeVision(figure, question, apiKey) {
    const parsed = this._parseDataUrl(figure.dataUrl);
    if (!parsed) throw new Error('Invalid image data.');

    const historyText = this.figureHistory.length
      ? 'Previous Q&A on this figure:\n' +
        this.figureHistory.map((h) => `User: ${h.q}\nAssistant: ${h.a}`).join('\n') +
        '\n\n'
      : '';

    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 800,
        system: this._buildVisionSystemInstruction(),
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: parsed.mimeType,
                  data: parsed.base64
                }
              },
              {
                type: 'text',
                text: `${historyText}Question: ${question}`
              }
            ]
          }
        ]
      }),
      signal: AbortSignal.timeout(20000)
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Claude error ${resp.status}: ${errText.slice(0, 120)}`);
    }
    const data = await resp.json();
    const text = data?.content?.map((c) => c.text).join(' ').trim();
    if (!text) throw new Error('Empty response from Claude.');
    return text.replace(/[*#`_]/g, '');
  }

  /** Format one table row as "Row 1: Name Ravi, Age 20". */
  formatTableRow(table, rowIdx) {
    const row = table.rows[rowIdx];
    if (!row) return '';
    const pairs = row.map((val, colIdx) => {
      const header = table.headers[colIdx] || `Column ${colIdx + 1}`;
      return `${header} ${val}`;
    });
    return `Row ${rowIdx + 1}: ${pairs.join(', ')}.`;
  }

  /** Command: "read table" */
  async readTable() {
    const table = this.getActiveTable();
    if (!table) {
      await this.tts.announce('No table was found in this document.');
      return;
    }
    this.activeRowIndex = 0;
    this.onTableUpdate(table, this.activeRowIndex, this.tables.length, this.activeTableIndex);

    const headerSummary = `${table.title}, ${table.rows.length} rows. Columns: ${table.headers.join(', ')}.`;
    const firstRow = table.rows.length > 0 ? this.formatTableRow(table, 0) : 'This table has no data rows.';
    await this.tts.announce(`${headerSummary} ${firstRow}`);
  }

  /** Command: "next row" */
  async nextRow() {
    const table = this.getActiveTable();
    if (!table || table.rows.length === 0) {
      await this.tts.announce('No table rows available.');
      return;
    }
    if (this.activeRowIndex >= table.rows.length - 1) {
      await this.tts.announce(`Already at the last row, row ${table.rows.length}.`);
      return;
    }
    this.activeRowIndex += 1;
    this.onTableUpdate(table, this.activeRowIndex, this.tables.length, this.activeTableIndex);
    await this.tts.announce(this.formatTableRow(table, this.activeRowIndex));
  }

  /** Command: "previous row" */
  async previousRow() {
    const table = this.getActiveTable();
    if (!table || table.rows.length === 0) {
      await this.tts.announce('No table rows available.');
      return;
    }
    if (this.activeRowIndex <= 0) {
      await this.tts.announce(`Already at row 1. ${this.formatTableRow(table, 0)}`);
      return;
    }
    this.activeRowIndex -= 1;
    this.onTableUpdate(table, this.activeRowIndex, this.tables.length, this.activeTableIndex);
    await this.tts.announce(this.formatTableRow(table, this.activeRowIndex));
  }

  /** Command: "read column <Name>" */
  async readColumn(columnQuery) {
    const table = this.getActiveTable();
    if (!table) {
      await this.tts.announce('No table was found in this document.');
      return;
    }
    const query = String(columnQuery || '').trim().toLowerCase();
    const colIdx = table.headers.findIndex((h) => h.toLowerCase() === query) !== -1
      ? table.headers.findIndex((h) => h.toLowerCase() === query)
      : table.headers.findIndex((h) => h.toLowerCase().includes(query));

    if (colIdx === -1) {
      await this.tts.announce(
        `Column ${columnQuery} was not found. Available columns are: ${table.headers.join(', ')}.`
      );
      return;
    }

    const colName = table.headers[colIdx];
    const values = table.rows.map((r, i) => `Row ${i + 1}, ${r[colIdx] ?? 'empty'}`);
    this.onTableUpdate(table, this.activeRowIndex, this.tables.length, this.activeTableIndex);
    await this.tts.announce(`Column ${colName}: ${values.join('. ')}.`);
  }
}
