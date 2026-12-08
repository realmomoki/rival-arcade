// Rival Arcade — challenge board and peer-match state.
//
// MATCH PROTOCOL (Agent Arcade vs Rival Arcade, Tic-Tac-Toe):
// - The match record lives HERE, on the rival, in origin localStorage. The rival
//   page, the rival action bridge (hidden frame for reads, popup for writes) and
//   any other rival tab all read the same stored record, so there is one source
//   of truth. The Agent Arcade never keeps its own copy: it reads the match
//   through the rival's network and mirrors it on its page in a live frame.
// - accept_challenge creates the match: challenger is X and moves first, the
//   rival is O. A move is played with make_match_move; after an X move the rival
//   answers as O at once with its deterministic picker, so one call always
//   returns the board with both moves applied (or the finished match).
// - The rival's record counts finished matches from the rival's side: an X win
//   is a rival loss, an O win is a rival win.
// The page's buttons and the agent runtime's site actions call the same methods
// on App.page. No DOM side effects at import time: the bridge frame imports
// this too.
const BOARD_KEY = "rival-arcade-board";
const MATCHES_KEY = "rival-arcade-matches";

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function emptyBoard() {
  return { challenges: [], record: { wins: 0, losses: 0, draws: 0 } };
}

/**
 * The stored board, or null when there is no storage or nothing stored yet.
 * Callers keep their in-memory state when this returns null, so a bridge frame
 * or a Node test that has no localStorage never wipes the live board.
 */
function loadBoard() {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(BOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { challenges: parsed.challenges || [], record: { ...emptyBoard().record, ...(parsed.record || {}) } };
  } catch {
    return null;
  }
}

function saveBoard(board) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(BOARD_KEY, JSON.stringify(board));
  } catch {
    // Private mode or no storage: the board still works for this visit.
  }
}

function emptyMatches() {
  return { seq: 0, matches: [] };
}

/**
 * The stored matches, or null when there is no storage or nothing stored yet.
 * See loadBoard: a null result never wipes the live matches.
 */
function loadMatches() {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(MATCHES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { seq: parsed.seq || 0, matches: parsed.matches || [] };
  } catch {
    return null;
  }
}

function saveMatches(store) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(MATCHES_KEY, JSON.stringify(store));
  } catch {
    // Private mode or no storage: the match still works for this visit.
  }
}

function winnerOf(cells) {
  for (const [a, b, c] of LINES) {
    if (cells[a] && cells[a] === cells[b] && cells[a] === cells[c]) {
      return { winner: cells[a], line: [a, b, c] };
    }
  }
  if (cells.every(Boolean)) return { winner: "draw", line: [] };
  return null;
}

function other(player) {
  return player === "X" ? "O" : "X";
}

/**
 * The deterministic move picker for O. It never guesses: win if possible, block
 * the opponent's win, take the centre, take a corner, else a side. The same
 * rules as the Agent Arcade's picker, so either side's reply is predictable.
 */
function bestMove(cells, player) {
  const open = cells.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  if (!open.length) return null;
  const wins = (c, p) => {
    for (const i of open) {
      const trial = c.slice();
      trial[i] = p;
      if (winnerOf(trial)?.winner === p) return i;
    }
    return null;
  };
  const win = wins(cells, player);
  if (win !== null) return win;
  const block = wins(cells, other(player));
  if (block !== null) return block;
  if (cells[4] === null) return 4;
  for (const corner of [0, 2, 6, 8]) {
    if (cells[corner] === null) return corner;
  }
  return open[0];
}

/**
 * True when the page is the embedded peer-match view the Agent Arcade shows in
 * a frame (?embed=match): only the match board is shown and the assistant does
 * not boot inside the frame.
 */
export function embedMatch() {
  if (typeof location === "undefined") return false;
  return new URLSearchParams(location.search).get("embed") === "match";
}

class RivalPage {
  constructor() {
    this.board = loadBoard() || emptyBoard();
    this.matches = loadMatches() || emptyMatches();
    this.version = 0;
    this.lastReceipt = null;
  }

  /** Re-read the stored state: the bridge frame and other tabs may have changed it. */
  reload() {
    const board = loadBoard();
    if (board) this.board = board;
    const matches = loadMatches();
    if (matches) this.matches = matches;
  }

  currentMatch() {
    const playing = this.matches.matches.filter((m) => m.status === "playing");
    if (playing.length) return playing[playing.length - 1];
    if (this.matches.matches.length) return this.matches.matches[this.matches.matches.length - 1];
    return null;
  }

  getState() {
    return {
      arcade: "rival_arcade",
      games: ["tic-tac-toe"],
      challenges: this.board.challenges.slice(),
      record: { ...this.board.record },
      openChallenges: this.board.challenges.filter((c) => c.status === "accepted").length,
      match: this.currentMatch(),
      matches: this.matches.matches.map((m) => ({ ...m, board: m.board.slice(), moves: m.moves.slice() })),
      version: this.version,
      lastReceipt: this.lastReceipt,
    };
  }

  acceptChallenge(args) {
    this.reload();
    if (!args || typeof args.from !== "string" || !args.from.trim()) {
      return { ok: false, reason: "from must name the challenging arcade." };
    }
    if (typeof args.game !== "string" || args.game !== "tic-tac-toe") {
      return { ok: false, reason: "The Rival Arcade only plays tic-tac-toe." };
    }
    const challenge = {
      from: args.from.trim().slice(0, 80),
      game: args.game,
      status: "accepted",
      at: new Date().toISOString(),
    };
    this.board.challenges.push(challenge);
    this.matches.seq += 1;
    const match = {
      id: `match-${this.matches.seq}`,
      game: args.game,
      challenger: challenge.from,
      status: "playing",
      board: Array(9).fill(null),
      turn: "X",
      players: { X: challenge.from, O: "Rival Arcade" },
      moves: [],
      version: 1,
      createdAt: challenge.at,
      updatedAt: challenge.at,
    };
    this.matches.matches.push(match);
    this.version += 1;
    saveBoard(this.board);
    saveMatches(this.matches);
    this.lastReceipt = { action: "accept_challenge", challenge, match: { ...match }, version: this.version };
    this.render();
    return this.getState();
  }

  /**
   * Play one move in the current peer match. After an X move the rival answers
   * as O at once, so the returned match already includes both moves, unless the
   * game ended on the X move. The matchId is optional: without it, the current
   * (latest playing) match is used.
   */
  makeMatchMove(args) {
    this.reload();
    const match = args?.matchId
      ? this.matches.matches.find((m) => m.id === args.matchId)
      : this.currentMatch();
    if (args?.matchId && !match) {
      return { ok: false, reason: `No match with id ${args.matchId}.` };
    }
    if (!match) {
      return { ok: false, reason: "No peer match yet. Ask the Agent Arcade host to challenge this arcade first." };
    }
    if (match.status !== "playing") {
      return { ok: false, reason: `The match is over (${match.status}). Challenge this arcade again for a new match.` };
    }
    const player = args?.player;
    if (player !== "X" && player !== "O") {
      return { ok: false, reason: "player must be X or O." };
    }
    if (player !== match.turn) {
      return { ok: false, reason: `It is ${match.turn}'s turn, not ${player}'s.` };
    }
    const cell = args?.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell > 8) {
      return { ok: false, reason: "cell must be a square 0-8." };
    }
    if (match.board[cell]) {
      return { ok: false, reason: `Square ${cell} is already taken by ${match.board[cell]}.` };
    }
    this.playOnMatch(match, player, cell);
    if (match.status === "playing" && match.turn === "O") {
      const reply = bestMove(match.board, "O");
      if (reply !== null) this.playOnMatch(match, "O", reply);
    }
    if (match.status !== "playing") {
      if (match.status === "X wins") this.board.record.losses += 1;
      else if (match.status === "O wins") this.board.record.wins += 1;
      else if (match.status === "draw") this.board.record.draws += 1;
    }
    this.version += 1;
    match.updatedAt = new Date().toISOString();
    saveBoard(this.board);
    saveMatches(this.matches);
    this.lastReceipt = { action: "make_match_move", matchId: match.id, version: this.version, status: match.status };
    this.render();
    return this.getState();
  }

  /** Apply one mark to a match and update its status. No record change here. */
  playOnMatch(match, player, cell) {
    match.board[cell] = player;
    match.moves.push({ player, cell, by: match.players[player], at: new Date().toISOString() });
    match.version += 1;
    const result = winnerOf(match.board);
    if (result) {
      match.status = result.winner === "draw" ? "draw" : `${result.winner} wins`;
      match.winningLine = result.line;
    } else {
      match.turn = other(player);
    }
  }

  // ---- DOM wiring (page only; the bridge frame never calls this) ----

  init() {
    const list = document.querySelector("#challenge-list");
    if (!list) return;
    if (embedMatch()) document.body.classList.add("embed-match");
    document.querySelector("#clear-board")?.addEventListener("click", () => {
      this.reload();
      this.board = emptyBoard();
      this.matches = emptyMatches();
      this.version += 1;
      saveBoard(this.board);
      saveMatches(this.matches);
      this.render();
    });
    document.querySelector("#match-board")?.addEventListener("click", (event) => {
      const cell = event.target.closest("[data-match-cell]");
      if (!cell) return;
      // Clicking always plays as X, the challenger. The rival answers as O at once.
      const result = this.makeMatchMove({ player: "X", cell: Number(cell.dataset.matchCell) });
      if (result.ok === false) {
        const note = document.querySelector("#match-note");
        if (note) note.textContent = result.reason;
      }
    });
    if (typeof window !== "undefined") {
      // The Agent Arcade shows this page in a frame: a match written by the
      // bridge popup (another window) arrives as a storage event.
      window.addEventListener("storage", (event) => {
        if (event.key === MATCHES_KEY || event.key === BOARD_KEY) {
          this.reload();
          this.render();
        }
      });
    }
    this.render();
  }

  render() {
    if (typeof document === "undefined") return;
    const list = document.querySelector("#challenge-list");
    if (!list) return;
    list.innerHTML = "";
    if (!this.board.challenges.length) {
      const item = document.createElement("li");
      item.textContent = "No challenges yet. Ask the Agent Arcade host to challenge this arcade.";
      list.append(item);
    }
    for (const c of this.board.challenges) {
      const item = document.createElement("li");
      item.textContent = `${c.from} challenged us to ${c.game} — ${c.status} (${c.at}).`;
      list.append(item);
    }
    const record = document.querySelector("#rival-record");
    if (record) {
      record.textContent = `Record — wins: ${this.board.record.wins}, losses: ${this.board.record.losses}, draws: ${this.board.record.draws}.`;
    }
    this.renderMatch();
  }

  renderMatch() {
    const status = document.querySelector("#match-status");
    if (!status) return;
    const match = this.currentMatch();
    const board = document.querySelector("#match-board");
    if (!match) {
      status.textContent = "No peer match yet. Ask the Agent Arcade host to challenge this arcade.";
      if (board) {
        for (const button of board.querySelectorAll("[data-match-cell]")) {
          button.textContent = "";
          button.disabled = true;
          button.classList.remove("win");
        }
      }
      const moves = document.querySelector("#match-moves");
      if (moves) moves.textContent = "";
      return;
    }
    status.textContent = match.status === "playing"
      ? `Match ${match.id}: ${match.players.X} (X) vs ${match.players.O} (O) — ${match.turn}'s turn.`
      : match.status === "draw"
        ? `Match ${match.id}: draw.`
        : `Match ${match.id}: ${match.status} — ${match.players[match.status[0]]} wins.`;
    if (board) {
      for (const button of board.querySelectorAll("[data-match-cell]")) {
        const i = Number(button.dataset.matchCell);
        button.textContent = match.board[i] || "";
        button.disabled = Boolean(match.board[i]) || match.status !== "playing" || match.turn !== "X";
        button.classList.toggle("win", (match.winningLine || []).includes(i));
      }
    }
    const moves = document.querySelector("#match-moves");
    if (moves) {
      moves.textContent = match.moves.length
        ? `Moves: ${match.moves.map((m) => `${m.player} → ${m.cell}`).join(", ")}.`
        : "";
    }
  }
}

export const App = { page: new RivalPage() };

if (typeof window !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => App.page.init());
}
