/**
 * documents.js — Offline-first document parsing for PDF, DOCX, TXT, and images.
 * Extracts:
 *  - Clean sentences split at . ? !
 *  - Structured tables (from DOCX HTML or delimited text)
 *  - Figures / images (from images, DOCX, and PDF pages with embedded graphics)
 *  - Offline OCR via Tesseract.js (eng + tam)
 */

let ocrWorkerPromise = null;
let pdfjsLibPromise = null;

/** Resolve a path relative to the current app root (safe for GitHub Pages subpaths and Workers). */
function resolveAssetUrl(relPath) {
  return new URL(relPath, window.location.href).href;
}

/** Lazy-load PDF.js ES module from /libs/pdfjs. */
async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('./../libs/pdfjs/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = resolveAssetUrl('./libs/pdfjs/pdf.worker.min.mjs');
      return lib;
    });
  }
  return pdfjsLibPromise;
}

/** Lazy-initialize a reusable offline Tesseract.js worker for English + Tamil. */
export async function getOcrWorker(onProgress) {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      if (!window.Tesseract) {
        throw new Error('Tesseract library is not loaded.');
      }
      const worker = await window.Tesseract.createWorker('eng+tam', 1, {
        workerPath: resolveAssetUrl('./libs/tesseract/worker.min.js'),
        corePath: resolveAssetUrl('./libs/tesseract/'),
        langPath: resolveAssetUrl('./libs/tessdata'),
        workerBlobURL: false,
        logger: (m) => {
          if (typeof onProgress === 'function' && m.status === 'recognizing text') {
            onProgress(Math.round((m.progress || 0) * 100));
          }
        }
      });
      return worker;
    })().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

/** Run offline Tesseract OCR (English + Tamil) on a data URL, Blob, or File. */
export async function runOcrOnImage(imageSource, onProgress) {
  const worker = await getOcrWorker(onProgress);
  const result = await worker.recognize(imageSource);
  return (result?.data?.text || '').trim();
}

/**
 * Split document text into clean sentences at . ? ! boundaries.
 * Preserves abbreviations (Mr., Mrs., Dr., e.g., i.e., vs.) and decimal numbers (1.2).
 */
export function splitIntoSentences(rawText) {
  const normalized = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();

  if (!normalized) return [];

  // Temporarily protect decimals (e.g., 1.2) and common abbreviations from splitting
  const protectedText = normalized
    .replace(/(\d)\.(\d)/g, '$1<DOT>$2')
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)\./gi, '$1<DOT>');

  // Split at sentence-ending punctuation (. ? ! or Tamil/Devanagari danda) followed by whitespace or end
  const chunks = [];
  const regex = /[^.!?।\n]+(?:[.!?।]+(?=\s|$)|\n|$)/g;
  let match;
  while ((match = regex.exec(protectedText)) !== null) {
    let sentence = match[0]
      .replace(/<DOT>/g, '.')
      .replace(/\s+/g, ' ')
      .trim();
    if (sentence) {
      chunks.push(sentence);
    }
  }

  return chunks;
}

/** Parse pipe-delimited or tab-delimited text blocks into structured tables. */
export function extractTablesFromPlainText(text) {
  const tables = [];
  const lines = String(text || '').split(/\r?\n/);
  let buffer = [];

  const flush = () => {
    if (buffer.length < 2) {
      buffer = [];
      return;
    }
    const parsedRows = buffer
      .filter((line) => !/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line)) // skip markdown separator lines
      .map((line) => {
        if (line.includes('|')) {
          return line
            .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
            .split('|')
            .map((c) => c.trim());
        }
        if (line.includes('\t')) {
          return line.split('\t').map((c) => c.trim());
        }
        return line.trim().split(/\s{2,}/).map((c) => c.trim());
      })
      .filter((row) => row.length >= 2);

    if (parsedRows.length >= 2) {
      tables.push({
        title: `Table ${tables.length + 1}`,
        headers: parsedRows[0],
        rows: parsedRows.slice(1)
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const looksLikeTableRow =
      (trimmed.includes('|') && trimmed.split('|').length >= 3) ||
      (trimmed.includes('\t') && trimmed.split('\t').length >= 2) ||
      (/\S+\s{3,}\S+/.test(trimmed) && trimmed.split(/\s{3,}/).length >= 3);

    if (looksLikeTableRow) {
      buffer.push(line);
    } else {
      flush();
    }
  }
  flush();
  return tables;
}

/** Parse HTML tables (from DOCX conversion) into structured { title, headers, rows }. */
function extractTablesFromHtml(htmlString) {
  const doc = new DOMParser().parseFromString(htmlString, 'text/html');
  const tableEls = Array.from(doc.querySelectorAll('table'));
  const tables = [];

  tableEls.forEach((tableEl, idx) => {
    const trList = Array.from(tableEl.querySelectorAll('tr'));
    if (trList.length === 0) return;

    const matrix = trList.map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) => cell.textContent.replace(/\s+/g, ' ').trim())
    ).filter((r) => r.length > 0);

    if (matrix.length === 0) return;
    const headers = matrix[0];
    const rows = matrix.length > 1 ? matrix.slice(1) : [];
    tables.push({
      title: `Table ${idx + 1}`,
      headers,
      rows
    });
  });

  // Extract clean body text without duplicating table markup awkwardly
  const figures = [];
  doc.querySelectorAll('img').forEach((img, idx) => {
    if (img.src) {
      figures.push({
        id: `fig-${idx + 1}`,
        label: img.alt || `Figure ${idx + 1}`,
        dataUrl: img.src,
        page: null
      });
    }
  });

  // Replace block tags with newlines so sentences separate cleanly
  doc.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, tr').forEach((el) => {
    el.insertAdjacentText('afterend', '\n');
  });
  const plainText = (doc.body.textContent || '').trim();

  return { plainText, tables, figures };
}

/** Read a File object as Data URL. */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Load and parse any supported file (.txt, .docx, .pdf, or image).
 * Returns { name, size, type, rawText, sentences, tables, figures, detectedTamil }.
 */
export async function parseDocumentFile(file, onProgress) {
  const name = file.name || 'document';
  const lower = name.toLowerCase();
  const size = file.size || 0;

  let rawText = '';
  let tables = [];
  let figures = [];
  let docType = 'txt';

  if (lower.endsWith('.txt') || file.type === 'text/plain') {
    docType = 'txt';
    rawText = await file.text();
    tables = extractTablesFromPlainText(rawText);
  } else if (lower.endsWith('.docx')) {
    docType = 'docx';
    if (!window.mammoth) {
      throw new Error('DOCX reader library is not loaded.');
    }
    const arrayBuffer = await file.arrayBuffer();
    const result = await window.mammoth.convertToHtml({
      arrayBuffer
    }, {
      convertImage: window.mammoth.images.imgElement((image) =>
        image.read('base64').then((imageBuffer) => ({
          src: `data:${image.contentType};base64,${imageBuffer}`
        }))
      )
    });
    const parsed = extractTablesFromHtml(result.value || '');
    rawText = parsed.plainText;
    tables = parsed.tables;
    figures = parsed.figures;
    if (tables.length === 0) {
      tables = extractTablesFromPlainText(rawText);
    }
  } else if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    docType = 'pdf';
    const pdfjs = await getPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
    const pageTexts = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      if (typeof onProgress === 'function') {
        onProgress(`Reading PDF page ${pageNum} of ${pdf.numPages}`);
      }
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();

      // Reconstruct lines using y-coordinate grouping so tables & sentences stay ordered
      const lineMap = new Map();
      for (const item of textContent.items) {
        if (!item.str) continue;
        const y = Math.round((item.transform?.[5] || 0) / 4) * 4;
        if (!lineMap.has(y)) lineMap.set(y, []);
        lineMap.get(y).push({ x: item.transform?.[4] || 0, str: item.str });
      }
      const sortedYs = Array.from(lineMap.keys()).sort((a, b) => b - a);
      const lines = sortedYs.map((y) => {
        const items = lineMap.get(y).sort((a, b) => a.x - b.x);
        let lineStr = '';
        let prevEnd = null;
        for (const it of items) {
          if (prevEnd !== null && it.x - prevEnd > 14) {
            lineStr += '   '; // preserve wide column gaps for table extraction
          } else if (lineStr && !lineStr.endsWith(' ') && !it.str.startsWith(' ')) {
            lineStr += ' ';
          }
          lineStr += it.str;
          prevEnd = it.x + it.str.length * 4;
        }
        return lineStr.trim();
      });

      let pageText = lines.join('\n').trim();

      // Detect embedded images / figures on this page via operator list
      let hasGraphics = false;
      try {
        const ops = await page.getOperatorList();
        const paintImg = pdfjs.OPS.paintImageXObject;
        const paintInline = pdfjs.OPS.paintInlineImageXObject;
        const paintMask = pdfjs.OPS.paintImageMaskXObject;
        hasGraphics = ops.fnArray.some((fn) => fn === paintImg || fn === paintInline || fn === paintMask);
      } catch {
        hasGraphics = false;
      }

      // Render page canvas if it has embedded figures OR needs OCR (scanned page)
      const needsOcr = pageText.replace(/\s+/g, '').length < 15;
      if (hasGraphics || needsOcr) {
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL('image/png');

        if (hasGraphics) {
          figures.push({
            id: `pdf-page-${pageNum}`,
            label: `Figure on page ${pageNum}`,
            dataUrl,
            page: pageNum
          });
        }

        if (needsOcr) {
          if (typeof onProgress === 'function') {
            onProgress(`Running offline OCR on PDF page ${pageNum}`);
          }
          try {
            const ocrText = await runOcrOnImage(dataUrl);
            if (ocrText) pageText = ocrText;
          } catch (ocrErr) {
            console.warn('OCR failed on scanned PDF page:', ocrErr);
          }
        }
      }

      if (pageText) pageTexts.push(pageText);
    }

    rawText = pageTexts.join('\n\n');
    tables = extractTablesFromPlainText(rawText);
  } else if (
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|bmp|gif)$/i.test(lower)
  ) {
    docType = 'image';
    const dataUrl = await readFileAsDataUrl(file);
    figures.push({
      id: 'fig-1',
      label: `Image ${name}`,
      dataUrl,
      page: 1
    });
    if (typeof onProgress === 'function') {
      onProgress('Running offline OCR on image');
    }
    rawText = await runOcrOnImage(dataUrl, (pct) => {
      if (typeof onProgress === 'function') onProgress(`Scanning image text: ${pct}%`);
    });
    if (!rawText) {
      rawText = 'No readable text was detected in this image. You can ask a chart or diagram question about the image.';
    }
    tables = extractTablesFromPlainText(rawText);
  } else {
    throw new Error('Unsupported file type. Please choose a PDF, DOCX, TXT, or image file.');
  }

  const sentences = splitIntoSentences(rawText);
  const detectedTamil = /[\u0B80-\u0BFF]/.test(rawText);

  return {
    name,
    size,
    type: docType,
    rawText,
    sentences,
    tables,
    figures,
    detectedTamil
  };
}
