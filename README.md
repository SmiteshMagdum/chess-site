# Play Stockfish (browser chess site)

Stockfish 19 (WebAssembly) runs in a Web Worker in the browser.
Rules: chess.js. Board: chessground.

## Run locally

    npm install
    npm run dev

Open the URL it prints (usually http://localhost:5173).

## Build and deploy

    npm run build

Upload the `dist/` folder to Netlify, Vercel or GitHub Pages.

## Notes

- `public/stockfish.js` and `public/stockfish.wasm` are the single-threaded
  lite build copied from `node_modules/stockfish/bin/`. The two filenames must
  match (the engine looks for `stockfish.wasm` next to `stockfish.js`).
- Engine strength: the slider sends `Skill Level` (0-20) to Stockfish.
- Think time per move is set in `main.js` (`go movetime 800`).
