import { Chess } from 'chess.js'
import { Chessground } from 'chessground'
import 'chessground/assets/chessground.base.css'
import 'chessground/assets/chessground.brown.css'
import 'chessground/assets/chessground.cburnett.css'

const $ = (id) => document.getElementById(id)
const statusEl = $('status')
const movesEl = $('moves')
const sideToggle = $('sideToggle')
const endBanner = $('endBanner')
const boardEl = $('board')
const kingFx = $('kingFx')
const promoEl = $('promo')
const botsEl = $('bots')
const tcEl = $('timeControls')
const clockTop = $('clockTop')
const clockBottom = $('clockBottom')

let game = new Chess()
let premove = null // [from, to] while a premove is queued
let playerColor = 'white' // 'white' | 'black'
let engineReady = false
let engineThinking = false // bot's turn is in progress (searching or waiting its "think" delay)
let endShown = false
let gameId = 0 // changes on every new game, used to drop stale bot moves
let inFlight = 0 // searches sent to the engine that haven't answered yet
let ignoreBest = 0 // stale answers to ignore after a new game
let searchStart = 0
let timeoutLoser = null // 'w' | 'b' | null

function isOver() {
  return game.isGameOver() || timeoutLoser !== null
}

// ---------------- Bots ----------------
const BOT_META = [
  ['👶', ' smitesh'], ['🧒', 'hariom'], ['👦', 'Sam'], ['👧', 'Mia'],
  ['🧑‍🎓', 'Leo'], ['👩‍🎓', 'Nina'], ['🧑‍🍳', 'Chef Raj'], ['👨‍🎨', 'vidit'],
  ['👩‍🏫', 'arjun'], ['🧑‍💻', 'pragg'], ['👨‍💼', 'sagar shah'], ['👩‍💼', 'samay'],
  ['🕵️', 'hikaru'], ['🧑‍🚀', 'gukesh'], ['🥷', 'magnus'], ['🤴', 'Rohit'],
]
const BOTS = BOT_META.map(([icon, name], i) => ({ icon, name, elo: 300 + i * 100 }))
let currentBot = BOTS[4] // default 700

function botConfig(elo) {
  // Stockfish's UCI_Elo only goes down to ~1320, so weaker bots are
  // simulated with a shallow search plus occasional random moves.
  if (elo >= 1400) {
    return { limit: true, elo, skill: 20, movetime: 600, depth: 0, randomChance: 0 }
  }
  return {
    limit: false,
    elo,
    skill: elo < 1000 ? 0 : 3,
    depth: elo < 700 ? 1 : elo < 1000 ? 2 : 3,
    movetime: 0,
    randomChance: Math.max(0.08, 0.75 - (elo - 300) * 0.00067),
  }
}

function applyBot() {
  const c = botConfig(currentBot.elo)
  engine.postMessage(`setoption name UCI_LimitStrength value ${c.limit}`)
  if (c.limit) engine.postMessage(`setoption name UCI_Elo value ${c.elo}`)
  else engine.postMessage(`setoption name Skill Level value ${c.skill}`)
}

function renderPlayers() {
  $('avTop').textContent = currentBot.icon
  $('nameTop').textContent = `${currentBot.name} (${currentBot.elo})`
}

function renderBots() {
  renderPlayers()
  botsEl.innerHTML = ''
  for (const b of BOTS) {
    const btn = document.createElement('button')
    btn.className = 'bot' + (b === currentBot ? ' active' : '')
    btn.innerHTML =
      `<span class="ico">${b.icon}</span>` +
      `<span class="elo">${b.elo}</span>` +
      `<span class="nm">${b.name}</span>`
    btn.onclick = () => {
      currentBot = b
      applyBot()
      renderBots()
      newGame()
    }
    botsEl.appendChild(btn)
  }
}

// ---------------- Time controls ----------------
const TIME_CONTROLS = [
  {
    group: 'Bullet',
    items: [
      { label: '1 min', min: 1, inc: 0 },
      { label: '1 + 1', min: 1, inc: 1 },
      { label: '2 + 1', min: 2, inc: 1 },
    ],
  },
  {
    group: 'Blitz',
    items: [
      { label: '3 min', min: 3, inc: 0 },
      { label: '3 + 2', min: 3, inc: 2 },
      { label: '5 min', min: 5, inc: 0 },
    ],
  },
  {
    group: 'Rapid',
    items: [
      { label: '10 min', min: 10, inc: 0 },
      { label: '10 + 5', min: 10, inc: 5 },
      { label: '15 + 10', min: 15, inc: 10 },
    ],
  },
  {
    group: 'Untimed',
    items: [{ label: 'No timer', min: 0, inc: 0 }],
  },
]
let currentTC = TIME_CONTROLS[2].items[0] // default: 10 min

function renderTC() {
  tcEl.innerHTML = ''
  for (const g of TIME_CONTROLS) {
    const row = document.createElement('div')
    row.className = 'tc-group'
    row.innerHTML = `<span class="tc-name">${g.group}</span>`
    const chips = document.createElement('div')
    chips.className = 'tc-chips'
    for (const t of g.items) {
      const btn = document.createElement('button')
      btn.className = 'tc-chip' + (t === currentTC ? ' active' : '') + (t.min === 0 ? ' wide' : '')
      btn.textContent = t.label
      btn.onclick = () => {
        currentTC = t
        renderTC()
        newGame()
      }
      chips.appendChild(btn)
    }
    row.appendChild(chips)
    tcEl.appendChild(row)
  }
}

// ---------------- Clock ----------------
const clock = { w: 0, b: 0, inc: 0, enabled: false, running: false, last: 0, timer: null }

function setupClock() {
  stopClock()
  timeoutLoser = null
  clock.enabled = currentTC.min > 0
  clock.w = clock.b = currentTC.min * 60000
  clock.inc = currentTC.inc * 1000
  clock.running = false
  $('undo').disabled = clock.enabled // no takebacks in timed games
  renderClocks()
}

function stopClock() {
  clearInterval(clock.timer)
  clock.timer = null
}

function startTicking() {
  if (!clock.enabled || clock.timer) return
  clock.last = performance.now()
  clock.timer = setInterval(tick, 100)
}

function tick() {
  if (isOver()) {
    stopClock()
    return
  }
  const now = performance.now()
  const side = game.turn()
  clock[side] -= now - clock.last
  clock.last = now
  if (clock[side] <= 0) {
    clock[side] = 0
    flag(side)
    return
  }
  renderClocks()
}

// call right after a move was played by `mover` ('w' | 'b')
function onMove(mover) {
  if (!clock.enabled) return
  if (clock.running) {
    const now = performance.now()
    clock[mover] -= now - clock.last
    if (clock[mover] <= 0) {
      clock[mover] = 0
      flag(mover)
      return
    }
    clock[mover] += clock.inc
    clock.last = now
  } else if (game.history().length >= 2) {
    // the clock starts once both sides have made their first move
    clock.running = true
    startTicking()
  }
  renderClocks()
}

function flag(side) {
  timeoutLoser = side
  stopClock()
  if (inFlight > 0) engine.postMessage('stop')
  sync()
}

function fmt(ms) {
  if (ms < 0) ms = 0
  if (ms < 10000) {
    const s = Math.floor(ms / 1000)
    const t = Math.floor((ms % 1000) / 100)
    return `0:0${s}.${t}`
  }
  const total = Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function renderClocks() {
  clockTop.hidden = clockBottom.hidden = !clock.enabled
  if (!clock.enabled) return
  const me = playerColor === 'white' ? 'w' : 'b'
  const op = me === 'w' ? 'b' : 'w'
  const active = isOver() ? null : game.turn()

  clockBottom.textContent = fmt(clock[me])
  clockTop.textContent = fmt(clock[op])
  clockBottom.classList.toggle('active', active === me)
  clockTop.classList.toggle('active', active === op)
  clockBottom.classList.toggle('low', clock[me] < 10000)
  clockTop.classList.toggle('low', clock[op] < 10000)
}

// small human-like pause so the bot doesn't move instantly in timed games
function botDelay() {
  if (!clock.enabled) return 0
  const base = currentTC.min <= 2 ? 150 : currentTC.min <= 5 ? 350 : 600
  return base + Math.random() * base * 1.5
}

// ---------------- Engine (Stockfish WASM in a Web Worker, UCI) ----------------
const engine = new Worker('/stockfish.js')

engine.onmessage = (e) => {
  const line = typeof e.data === 'string' ? e.data : String(e.data)

  if (line === 'uciok') {
    applyBot()
    engine.postMessage('isready')
  } else if (line === 'readyok') {
    if (!engineReady) {
      engineReady = true
      sync()
      maybeEngineMove()
    }
  } else if (line.startsWith('bestmove')) {
    inFlight = Math.max(0, inFlight - 1)
    if (ignoreBest > 0) {
      ignoreBest-- // answer to a search from an old game
      return
    }
    if (isOver()) {
      engineThinking = false
      return
    }

    let best = line.split(' ')[1]
    const c = botConfig(currentBot.elo)

    // weak bots sometimes play a random legal move
    if (Math.random() < c.randomChance) {
      const all = game.moves({ verbose: true })
      const r = all[Math.floor(Math.random() * all.length)]
      if (r) best = r.from + r.to + (r.promotion || '')
    }

    const token = gameId
    const wait = Math.max(0, botDelay() - (performance.now() - searchStart))
    setTimeout(() => playBotMove(best, token), wait)
  }
}

engine.postMessage('uci')

function playBotMove(best, token) {
  if (token !== gameId) return // a new game started meanwhile
  engineThinking = false
  if (isOver()) return
  if (best && best !== '(none)') {
    const mover = game.turn()
    game.move({
      from: best.slice(0, 2),
      to: best.slice(2, 4),
      promotion: best[4],
    })
    onMove(mover)
  }
  sync()
}

function engineColorChar() {
  return playerColor === 'white' ? 'b' : 'w'
}

function maybeEngineMove() {
  if (!engineReady || engineThinking || isOver()) return
  if (game.turn() !== engineColorChar()) return
  engineThinking = true
  sync()
  const c = botConfig(currentBot.elo)
  searchStart = performance.now()
  inFlight++
  engine.postMessage('position fen ' + game.fen())
  engine.postMessage(c.depth ? `go depth ${c.depth}` : `go movetime ${c.movetime}`)
}

// ---------------- Board (chessground) ----------------
function legalDests() {
  const dests = new Map()
  for (const m of game.moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, [])
    dests.get(m.from).push(m.to)
  }
  return dests
}

// PREMOVE: premovable is now enabled, with events that track the queued move
const cg = Chessground(boardEl, {
  orientation: 'white',
  movable: { free: false, color: 'white', events: { after: onUserMove } },
  premovable: {
    enabled: true,
    showDests: true,
    castle: true,
    events: {
      set: (from, to) => {
        premove = [from, to]
        refreshStatus()
      },
      unset: () => {
        premove = null
        refreshStatus()
      },
    },
  },
})

function isPromotion(from, to) {
  const piece = game.get(from)
  if (!piece || piece.type !== 'p') return false
  return to[1] === '8' || to[1] === '1'
}

// PREMOVE: third argument tells us if the move was a premove (auto-queen then)
function onUserMove(from, to, meta) {
  if (isPromotion(from, to)) {
    if (meta && meta.premove) finishUserMove(from, to, 'q')
    else askPromotion((p) => finishUserMove(from, to, p))
  } else {
    finishUserMove(from, to, undefined)
  }
}

function finishUserMove(from, to, promotion) {
  if (!isOver()) {
    const mover = game.turn()
    try {
      game.move({ from, to, promotion })
      onMove(mover)
    } catch {
      // illegal move: just resync the board
    }
  }
  sync()
  maybeEngineMove()
}

function askPromotion(cb) {
  promoEl.classList.remove('hidden')
  const handler = (ev) => {
    const p = ev.target.dataset && ev.target.dataset.p
    if (!p) return
    promoEl.classList.add('hidden')
    promoEl.removeEventListener('click', handler)
    cb(p)
  }
  promoEl.addEventListener('click', handler)
}

// ---------------- UI sync ----------------
function sync() {
  const myTurn = game.turn() === (playerColor === 'white' ? 'w' : 'b')
  const canMove = engineReady && myTurn && !isOver()

  cg.set({
    fen: game.fen(),
    orientation: playerColor,
    turnColor: game.turn() === 'w' ? 'white' : 'black',
    check: game.inCheck(),
    movable: {
      // PREMOVE: keep your colour active on the bot's turn so you can queue a premove
      color: engineReady && !isOver() ? playerColor : undefined,
      dests: canMove ? legalDests() : new Map(),
    },
  })

  if (isOver()) {
    stopClock()
    cg.cancelPremove() // PREMOVE: drop any queued move when the game ends
  }
  statusEl.textContent = statusText(myTurn)
  renderMoves()
  renderClocks()
  showEnd()

  // PREMOVE: the bot just moved, so play the queued premove if it is still legal
  if (canMove) cg.playPremove()
}

// PREMOVE: refresh only the status line (used by the premove set/unset events)
function refreshStatus() {
  const myTurn = game.turn() === (playerColor === 'white' ? 'w' : 'b')
  statusEl.textContent = statusText(myTurn)
}

// PREMOVE: click the status text to cancel a queued premove (useful on phones)
statusEl.addEventListener('click', () => {
  if (premove) cg.cancelPremove()
})

function statusText(myTurn) {
  if (!engineReady) return 'Loading engine...'
  if (timeoutLoser) {
    const winner = timeoutLoser === 'w' ? 'Black' : 'White'
    return `${winner} wins on time.`
  }
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'Black' : 'White'
    return `Checkmate! ${winner} wins.`
  }
  if (game.isStalemate()) return 'Draw by stalemate.'
  if (game.isThreefoldRepetition()) return 'Draw by repetition.'
  if (game.isInsufficientMaterial()) return 'Draw: insufficient material.'
  if (game.isDraw()) return 'Draw.'
  // PREMOVE: show the queued move in the status line
  const pm =
    premove && !myTurn ? `  ·  Premove: ${premove[0]} → ${premove[1]} (click here to cancel)` : ''
  if (engineThinking) return `${currentBot.name} (${currentBot.elo}) is thinking...${pm}`
  return myTurn ? (game.inCheck() ? 'Your move (check!)' : 'Your move') : 'Waiting...' + pm
}

function renderMoves() {
  const hist = game.history()
  movesEl.innerHTML = ''
  for (let i = 0; i < hist.length; i += 2) {
    const li = document.createElement('li')
    li.textContent = hist[i] + (hist[i + 1] ? '  ' + hist[i + 1] : '')
    movesEl.appendChild(li)
  }
  movesEl.scrollTop = movesEl.scrollHeight
}

// ---------------- Game over / checkmate animation ----------------
function hideEnd() {
  endShown = false
  endBanner.classList.remove('show')
  endBanner.innerHTML = ''
  kingFx.innerHTML = ''
  boardEl.classList.remove('mate', 'shake', 'loser-white', 'loser-black')
}

function showEnd() {
  if (!isOver()) {
    if (endShown) hideEnd()
    return
  }
  if (endShown) return
  endShown = true

  let title = 'Draw'
  let sub = 'The game ended in a draw'
  let cls = 'draw'
  let delay = 600

  if (timeoutLoser) {
    const whiteWon = timeoutLoser === 'b'
    const playerWon = whiteWon === (playerColor === 'white')
    title = 'Time out'
    sub = playerWon ? 'You win on time! ⏱️' : `${currentBot.name} wins on time`
    cls = playerWon ? 'win' : 'loss'
  } else if (game.isCheckmate()) {
    const whiteWon = game.turn() === 'b'
    const playerWon = whiteWon === (playerColor === 'white')
    title = 'Checkmate!'
    sub = playerWon ? 'You win! 🎉' : `${currentBot.name} wins`
    cls = playerWon ? 'win' : 'loss'
    delay = 1600 // let the king animation play first
    boardEl.classList.add('mate', 'shake')
    showKingFx()
  } else if (game.isStalemate()) {
    sub = 'Stalemate'
  } else if (game.isThreefoldRepetition()) {
    sub = 'Draw by repetition'
  } else if (game.isInsufficientMaterial()) {
    sub = 'Insufficient material'
  }

  setTimeout(() => {
    if (!isOver() || !endShown) return
    endBanner.className = 'end-banner show ' + cls
    endBanner.innerHTML =
      `<div class="end-card">` +
      `<div class="end-title">${title}</div>` +
      `<div class="end-sub">${sub}</div>` +
      `<button id="playAgain">Play again</button>` +
      `</div>`
    $('playAgain').onclick = newGame
    if (cls === 'win') confetti()
  }, delay)
}

endBanner.addEventListener('click', (e) => {
  if (e.target === endBanner) endBanner.classList.remove('show') // click backdrop to view board
})

function confetti() {
  const colors = ['#81b64c', '#f7c631', '#e8554e', '#4aa3ff', '#c77dff']
  for (let i = 0; i < 60; i++) {
    const d = document.createElement('i')
    d.className = 'confetti'
    d.style.left = Math.random() * 100 + '%'
    d.style.background = colors[i % colors.length]
    d.style.animationDelay = Math.random() * 0.6 + 's'
    d.style.animationDuration = 1.8 + Math.random() * 1.5 + 's'
    endBanner.appendChild(d)
  }
}

// ---------------- Crown + fallen king ----------------
const CROWN_SVG =
  '<svg viewBox="0 0 24 24" width="62%" height="62%" fill="#fff">' +
  '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-1.8 10H4.8z"/>' +
  '<rect x="5" y="19" width="14" height="2" rx="1"/></svg>'

const MATE_SVG =
  '<svg viewBox="0 0 24 24" width="62%" height="62%" fill="none" stroke="#fff" ' +
  'stroke-width="3" stroke-linecap="round">' +
  '<path d="M9 4L7 20M17 4l-2 16M4 9h17M3 15h17"/></svg>'

function findKing(color) {
  for (const row of game.board()) {
    for (const p of row) {
      if (p && p.type === 'k' && p.color === color) return p.square
    }
  }
}

// square name -> position in % of the board, respecting board orientation
function sqPos(sq) {
  const f = 'abcdefgh'.indexOf(sq[0])
  const r = Number(sq[1]) - 1
  const white = playerColor === 'white'
  return { left: (white ? f : 7 - f) * 12.5, top: (white ? 7 - r : r) * 12.5 }
}

function badge(p, kind, inner) {
  const inside = p.top < 1 ? ' inside' : '' // top row: keep the badge on the board
  return (
    `<div class="k-badge ${kind}${inside}" ` +
    `style="left:${p.left + 6.25}%;top:${p.top}%">${inner}</div>`
  )
}

function showKingFx() {
  const loserColor = game.turn() // the side to move is the one checkmated
  const winnerColor = loserColor === 'w' ? 'b' : 'w'
  const name = { w: 'white', b: 'black' }
  const lp = sqPos(findKing(loserColor))
  const wp = sqPos(findKing(winnerColor))
  const dir = Math.random() < 0.5 ? 1 : -1 // which way the king falls

  boardEl.classList.add('loser-' + name[loserColor]) // hides the real king

  kingFx.innerHTML =
    `<div class="sq-glow" style="left:${wp.left}%;top:${wp.top}%"></div>` +
    `<piece class="king ${name[loserColor]} fallen" ` +
    `style="left:${lp.left}%;top:${lp.top}%;--dir:${dir}"></piece>` +
    badge(wp, 'win', CROWN_SVG) +
    badge(lp, 'lose', MATE_SVG)
}

// ---------------- Controls ----------------
function newGame() {
  gameId++
  if (inFlight > 0) {
    engine.postMessage('stop')
    ignoreBest = inFlight // every search still running belongs to the old game
  }
  engine.postMessage('ucinewgame')
  engineThinking = false
  cg.cancelPremove() // PREMOVE: clear any queued move from the old game
  game = new Chess()
  setupClock()
  hideEnd()
  sync()
  maybeEngineMove()
}

$('newGame').addEventListener('click', newGame)

sideToggle.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-side]')
  if (!b) return
  playerColor = b.dataset.side
  sideToggle.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b))
  newGame()
})

$('undo').addEventListener('click', () => {
  if (clock.enabled || engineThinking) return
  // undo the engine reply and the player's move, so it's the player's turn again
  const myTurn = game.turn() === (playerColor === 'white' ? 'w' : 'b')
  if (!myTurn) game.undo()
  else {
    game.undo()
    game.undo()
  }
  sync()
  maybeEngineMove()
})

renderBots()
renderTC()
setupClock()
sync()