# Padikkum Thunai — Offline-First Accessible Document Reader PWA

**Padikkum Thunai** ("Reading Companion") is a 100% free, zero-backend, offline-first Progressive Web App (PWA) designed for blind and low-vision users. Every status update and action is spoken aloud, controlled by voice commands, keyboard shortcuts, or an extra-large high-contrast dark button panel.

---

## Supported Document Formats

- **PDF (`.pdf`)** — Extracts text page-by-page using bundled `PDF.js`, detects embedded figures/charts, and automatically runs offline OCR on scanned image-only PDF pages.
- **Word Documents (`.docx`)** — Extracts paragraphs, structured tables, and embedded images using bundled `mammoth.js`.
- **Plain Text (`.txt`)** — Reads plain text and automatically detects pipe-delimited (`|`), tab-delimited, or column-aligned tables.
- **Images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.gif`)** — Runs offline OCR (English + Tamil) via bundled `Tesseract.js` and also attaches the image for chart/diagram Q&A.

---

## Local Setup & Testing

Because Service Workers, ES modules, and WebAssembly (Vosk & Tesseract) require HTTP/HTTPS (not `file://`), serve the folder with any static HTTP server:

```bash
# Using Node.js (e.g. npx serve)
npx serve .

# Or using Python 3
python -m http.server 8080
```

Then open `http://localhost:8080` (or the printed URL) in Chrome. Wait a few seconds on first load until the app announces: **"App is ready to use offline."**

---

## How to Host Free on GitHub Pages

1. Create a new public repository on GitHub (for example, `padikkum-thunai`).
2. Upload all files and folders from this project (`index.html`, `styles.css`, `app.js`, `manifest.json`, `service-worker.js`, `README.md`, `icons/`, `js/`, `libs/`).
   - Note: `libs/vosk/vosk-model-small-en-us-0.15.tar.gz` is ~39 MB and `libs/tessdata/eng.traineddata.gz` is ~10.6 MB, both well under GitHub's 100 MB per-file limit.
3. In your GitHub repository, open **Settings → Pages**.
4. Under **Source**, choose **Deploy from a branch**, select `main` and folder `/ (root)`, then click **Save**.
5. Wait 1–2 minutes and open `https://<your-username>.github.io/padikkum-thunai/`.
6. GitHub Pages automatically serves over **HTTPS**, which enables the Service Worker, offline caching, microphone access, and PWA installation.

---

## How to "Add to Home Screen" (Install as an App)

### Android (Google Chrome)
1. Open the hosted HTTPS URL in Chrome.
2. Wait until you hear **"App is ready to use offline."**
3. Tap the **Menu** button (three vertical dots at top-right).
4. Tap **Add to Home screen** → **Install** (or **Install app**).
5. Launch **Padikkum Thunai** from your home screen — it opens full-screen without browser bars and works offline.

### Desktop (Chrome / Edge)
1. Open the hosted URL in Chrome.
2. Click the **Install** icon in the right side of the address bar (or **Menu → Save and share → Install Padikkum Thunai**).

---

## How to Install the Tamil Voice (`ta-IN`)

If Tamil TTS is missing when switching to Tamil, the app speaks these steps aloud:

### Android
1. Open device **Settings**.
2. Go to **Accessibility → Text-to-speech output** (or search **Text-to-speech**).
3. Select **Speech Recognition and Synthesis from Google** (Preferred engine).
4. Tap the gear/settings icon → **Install voice data**.
5. Select **Tamil (India)** and download the offline voice pack.

### Windows / Desktop Chrome
- In Windows **Settings → Time & language → Speech**, add the **Tamil (India)** voice package, or use Chrome with local OS voices enabled.

---

## Offline vs. Online Modes

- **Offline Voice Mode**: When offline, the app automatically switches from Web `SpeechRecognition` to **Vosk (WASM)** with an offline English command grammar and speaks **"Offline voice mode."**
- **Online Voice Mode**: When online, the app uses Chrome Web `SpeechRecognition` and speaks **"Online voice mode."**
- **Offline TTS**: When offline, the app restricts `speechSynthesis` strictly to local on-device voices (`voice.localService = true`).
- **Diagrams & Charts**:
  - **Online**: Configure **Google Gemini (Free Tier)** or **Anthropic Claude API** + your API key in **Settings** (stored only in your browser's `localStorage`). Ask questions to hear figure type, title, axes, categories, and all values.
  - **Offline**: Speaks *"Chart questions need internet. I can read the text inside the chart instead."* and runs local Tesseract OCR on the figure to read labels and numbers.

---

## Voice Commands Reference

Say commands clearly in English after pressing **Voice Mic** (or shortcut `V`):

### Document & Playback
| Voice Command | Action |
|---|---|
| `open document` | Opens file chooser (PDF, DOCX, TXT, image) |
| `start` / `play` | Starts or resumes reading sentence by sentence |
| `stop` | Stops reading |
| `pause` | Pauses reading immediately |
| `continue` / `resume` | Skips remaining pause time or resumes reading |
| `start from beginning` | Jumps to sentence 1 and starts reading |
| `next sentence` | Moves to and reads the next sentence |
| `previous sentence` | Moves to and reads the previous sentence |
| `replay sentence` | Replays the current sentence |
| `replay last 2 sentences` | Replays the previous and current sentence |
| `go to sentence number <N>` | Jumps to sentence number `N` (e.g. `go to sentence number 5`) |
| `yes` / `no` | Answers the *"Continue from sentence N?"* prompt on reopen |

### Pause Time, Speed & Language
| Voice Command | Action |
|---|---|
| `pause <N> seconds` | Sets inter-sentence pause (e.g. `pause 10 seconds`) |
| `pause <N> minutes` | Sets inter-sentence pause (e.g. `pause 5 minutes`, default) |
| `no pause` | Disables waiting between sentences |
| `faster` / `slower` | Adjusts reading speed within `0.5x` – `2.0x` |
| `speed <value>` | Sets exact speed (e.g. `speed 1.2`) |
| `read in Tamil` / `read in English` | Switches TTS reading language |

### Word Helper ("I Didn't Understand That Word")
| Voice Command | Action |
|---|---|
| `spell word` | Slowly pronounces & spells the last spoken word with everyday examples (e.g. *"E as in Eye, B as in Boy, M as in Mango, A as in Apple"*), plus meaning and sample sentence |
| `I didn't understand <word>` | Explains, spells, and defines `<word>` |
| `repeat word <word>` | Repeats and spells `<word>` |
| `slow word` | Speaks the target word very slowly |

### Tables & Charts
| Voice Command | Action |
|---|---|
| `read table` | Summarizes table and reads Row 1 (`"Row 1: Name Ravi, Age 20."`) |
| `next row` / `previous row` | Navigates rows one by one |
| `read column <name>` | Reads every value in column `<name>` (e.g. `read column Age`) |
| `describe chart` / `give summary` | Describes the detected chart or diagram |
| `what is the highest bar?` / `value of March?` / `compare January and February` | Asks follow-up Vision AI questions (online) or runs OCR fallback (offline) |

### Theme, Size & Help
| Voice Command | Action |
|---|---|
| `dark` | Default eye-comfort dark theme (`#121212` background, `#E8E8E8` text) |
| `amber on black` | Amber text (`#FFC857`) on `#121212` background |
| `soft grey` | Soft dark grey theme |
| `bigger text` / `smaller text` | Increases or decreases font size (min `22px`) |
| `bigger buttons` / `smaller buttons` | Adjusts button heights (`72px`–`112px` / `120px`–`168px`) |
| `help` | Reads all commands and shortcuts aloud |

---

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `Space` | Play / Pause (or skip current pause) |
| `S` | Stop reading |
| `N` | Next sentence |
| `P` | Previous sentence |
| `R` | Replay current sentence |
| `B` | Start from beginning |
| `+` / `=` | Faster (`+0.2x`, max `2.0x`) |
| `-` / `_` | Slower (`-0.2x`, min `0.5x`) |
| `W` | Spell last word with everyday examples & definition |
| `T` | Cycle color theme (`Dark` → `Amber on Black` → `Soft Grey`) |
| `O` | Open document |
| `V` | Toggle voice commands microphone |
| `H` | Help (reads all commands aloud) |
