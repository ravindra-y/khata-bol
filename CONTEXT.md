# Khata Bol: context (read first, obey always)
Voice-first ledger for Indian kirana shopkeepers. Hackathon prototype, ONE core flow end to end.

HARD RULES (a bot checks these)
- Public GitHub repo. No secrets in code. App must start and show main screen with NO .env and NO keys.
- docker-compose.yml: service builds from ./Dockerfile, ports "3000:80". localhost:3000 must show THIS app, never the nginx default page.
- Dockerfile: multi-stage (node:22-alpine builds with npm ci && npm run build; nginx:alpine serves dist with SPA fallback config). Commit package-lock.json.
- 300+ lines of original logic. No template left in place (delete Vite demo files).
- Optional AI fallback needs a key: show "key not set" instead, never crash.

STACK: Vite + React + TypeScript, plain CSS (no Tailwind, no UI library, no icon library, no external fonts or network requests), Dexie (IndexedDB), Vitest.

VOICE: browser Web Speech API (SpeechRecognition hi-IN/en-IN toggle, speechSynthesis). hi-IN returns DEVANAGARI text, so everything must handle Devanagari AND Roman Hinglish AND digits. If unsupported or mic denied: clear message + typed input using the exact same pipeline.

CORE FLOW (state machine IDLE -> LISTENING -> CONFIRM -> SAVED)
Speak a sale -> parsed slip shown + spoken back -> confirm or correct by voice or big buttons -> save -> speak customer's new balance. NEVER save without confirmation.

DESIGN: Wispr-Flow-inspired: calm, warm, editorial. DESIGN.md is the single source of truth for tokens (colors, type, spacing, radius, shadow, motion). Never hardcode values outside the CSS variables defined from it. Plain CSS only, no Tailwind, no UI library, no icon library (inline SVG for the few icons), no emoji, no external network requests (fonts come from bundled @fontsource npm packages so the app works offline). Must render Devanagari well. Mobile-first at 360px, AA contrast, visible focus rings, respect prefers-reduced-motion. Must not look AI-generated: no purple gradients, no glassmorphism, no generic three-card feature grid, no centered stock hero.

WORKING STYLE: plan briefly, write files, run tests once, stop. No extra features, no refactors after it works, do not re-read files you just wrote.
