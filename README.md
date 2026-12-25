# Rummy 500 Classic

Live site (pending initial publish): `https://peterkuo.github.io/rummy-500/`
Public catalog: [TaiOne Web Apps](https://peterkuo.github.io/webApps/)

Minimalist 2–4 player **Rummy 500 (500 Rum)** built with zero external dependencies, pure SVG playing cards, zero-trust Mental Poker encryption, and an Lv.1–6 AI tuned strictly on visible information.

## Features

- **Dynamic 2–4 Player Table**: Default 4 players (7 cards each), 3 players (7 cards each), or 2-player duel (13 cards each). Fill any seat with Human or AI (Lv.1–6) across Solo, Pass & Play (with full-screen anti-peek curtain), and Online P2P.
- **Iconic Fan-Spread Deep Discard Pickup**: Every discard lies face-up in a scrollable fan. Draw 1 card from the stock, or click any card in the fan (even near the bottom) to scoop that card and every card above it. The deepest scooped card **must be used immediately this turn** in a new meld or layoff (with live validation and anti-strand deadlock protection).
- **Layoff Scoring Attribution**: Lay off cards onto **your own or opponents' table melds**. Points always belong to the player who laid off the card, clearly marked with seat badges.
- **Rule Variants (synced across records, links, P2P & AI)**:
  - Standard 5/10/15 scoring (default) or face-value scoring (2–9 = pip).
  - Ace in A-2-3 low run = 1 pt (default) or 15 pts.
  - Target score: 500 (default) / 300 / 200.
  - Ace High & Low (`A-2-3` and `Q-K-A`, never `K-A-2` wrap) or Ace High only.
  - Optional 2 Jokers (54-card deck: `52 = JB`, `53 = JR`).
  - Empty stock: End round immediately (default) or reshuffle discard fan.
  - Optional “must discard last card”.
- **Card Tracker & ◎ Evaluation**: 4×13 matrix highlighting cards opponents publicly scooped from the discard fan. Live `◎ Eval` compares stock draw vs legal deep cuts, recommends melds/layoffs, and flags unsafe discards without peeking at hidden cards.
- **Undo Rule**: Instant unconditional undo against AI (including backing out of a pickup). Human-to-human games require opponent consent. Controls use `↶ Undo │ ↷ Forward`.
- **Zero-Trust Online P2P**: 4-character room codes, QR code invite, up to 8 read-only spectators, 90-second reconnect window, voluntary AI key handover, and 257-bit commutative **Mental Poker (SRA)** encryption (Mode A hand deal + Mode B progressive stock flips + post-round proof verification). AI seats run transparently on the host device.
- **Records, Replay & 10 Puzzles**: Save/load `RUMMY500-RECORD v1` text (copy, `.txt` download, or paste directly to restore) plus 10 classic Rummy 500 puzzles covering deep comebacks, greedy traps, layoff stealing, Ace dual-use, and 500-point finishes.
- **Offline & 18 Languages**: Single portable `offline.html` (`Ctrl+S` / `⌘S`), 4-color suit option, 4 table felt themes, and full local-only storage (zero ads, zero real money, zero gambling).

## Install to Home Screen

- **iPhone / iPad (Safari)**: Open the live URL → tap **Share** → **Add to Home Screen**.
- **Android (Chrome)**: Open the live URL → open the menu → **Install app** / **Add to Home screen**.

## Privacy & Analytics

All game state, preferences, and separated solo/multiplayer scores remain in your browser. When hosted on the official GitHub Pages origin, online page views are counted once via GoatCounter without sending URL parameters, room codes, or card data. Offline files make zero background network requests.

## Development & Verification

```sh
node tools/preview.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
```

## License

[MIT License](./LICENSE) — © 2026 TaiOne.
I write under the pen name TaiOne, which sounds like Taiwan. Hope you enjoy these little tools.
