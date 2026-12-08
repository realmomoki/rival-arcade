// DOM-less smoke test for the rival's match protocol, site actions and dialog.
// Run: node --test tests/smoke.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../script.js";
import { registerActions, SiteActions } from "../site-actions.js";
import { registerActions as registerBridgeActions } from "../bridge/bridge-actions.js";
import { AssistantMount } from "../site.js";

function freshRival() {
  App.page.board = { challenges: [], record: { wins: 0, losses: 0, draws: 0 } };
  App.page.matches = { seq: 0, matches: [] };
  App.page.version = 0;
  App.page.lastReceipt = null;
  return App.page;
}

function freshMatch() {
  const page = freshRival();
  const state = page.acceptChallenge({ from: "Agent Arcade", game: "tic-tac-toe" });
  assert.equal(state.match.status, "playing");
  return { page, match: state.match };
}

function registeredActions() {
  const defs = new Map();
  registerActions({ register: (def) => defs.set(def.name, def) });
  return defs;
}

function registeredBridgeActions() {
  const defs = new Map();
  registerBridgeActions({ register: (def) => defs.set(def.name, def) });
  return defs;
}

/** Run a block with the visitor-confirm step stubbed to decline, then restore it. */
async function withDeclinedConfirm(fn) {
  const original = SiteActions.askBeforeWrite;
  SiteActions.askBeforeWrite = async () => ({ ok: false, reason: "visitor declined" });
  try {
    await fn();
  } finally {
    SiteActions.askBeforeWrite = original;
  }
}

test("fresh rival has no match and an empty record", () => {
  const page = freshRival();
  const state = page.getState();
  assert.equal(state.match, null);
  assert.deepEqual(state.record, { wins: 0, losses: 0, draws: 0 });
  assert.deepEqual(state.games, ["tic-tac-toe"]);
});

test("accept_challenge creates the match, challenger X to move", () => {
  const page = freshRival();
  const state = page.acceptChallenge({ from: "Agent Arcade", game: "tic-tac-toe" });
  assert.equal(state.match.id, "match-1");
  assert.equal(state.match.status, "playing");
  assert.equal(state.match.turn, "X");
  assert.deepEqual(state.match.board, Array(9).fill(null));
  assert.deepEqual(state.match.players, { X: "Agent Arcade", O: "Rival Arcade" });
  assert.equal(state.challenges.length, 1);
  assert.equal(state.openChallenges, 1);
});

test("accept_challenge refuses a bad challenger and another game", () => {
  const page = freshRival();
  assert.equal(page.acceptChallenge({ from: "", game: "tic-tac-toe" }).ok, false);
  assert.equal(page.acceptChallenge({ from: "Agent Arcade", game: "checkers" }).ok, false);
  assert.equal(page.getState().match, null);
});

test("make_match_move plays X and the rival answers as O at once", () => {
  const { page } = freshMatch();
  const state = page.makeMatchMove({ player: "X", cell: 4 });
  assert.equal(state.match.board[4], "X");
  assert.equal(state.match.board[0], "O"); // deterministic reply: centre taken, corner 0
  assert.equal(state.match.turn, "X");
  assert.equal(state.match.moves.length, 2);
  assert.equal(state.match.moves[0].by, "Agent Arcade");
  assert.equal(state.match.moves[1].by, "Rival Arcade");
});

test("a full peer match ends with X winning and the record updated", () => {
  const { page } = freshMatch();
  // X 0 -> O 4; X 8 -> O 2; X 6 -> O blocks 3; X 7 completes 6-7-8.
  page.makeMatchMove({ player: "X", cell: 0 });
  page.makeMatchMove({ player: "X", cell: 8 });
  page.makeMatchMove({ player: "X", cell: 6 });
  const done = page.makeMatchMove({ player: "X", cell: 7 });
  assert.equal(done.match.status, "X wins");
  assert.deepEqual(done.match.winningLine, [6, 7, 8]);
  assert.equal(done.record.losses, 1);
  assert.equal(done.record.wins, 0);
  assert.equal(page.makeMatchMove({ player: "X", cell: 1 }).ok, false);
});

test("the rival wins when the challenger leaves the first column open", () => {
  const { page } = freshMatch();
  page.makeMatchMove({ player: "X", cell: 4 }); // O 0
  page.makeMatchMove({ player: "X", cell: 2 }); // O blocks 6
  const done = page.makeMatchMove({ player: "X", cell: 1 }); // O takes 3, wins 0-3-6
  assert.equal(done.match.status, "O wins");
  assert.deepEqual(done.match.winningLine, [0, 3, 6]);
  assert.equal(done.record.wins, 1);
});

test("a full board with no line is a draw", () => {
  const { page } = freshMatch();
  const match = page.currentMatch();
  // X O X / X O O / O X . with X to move at 8: the classic drawn finish.
  match.board = ["X", "O", "X", "X", "O", "O", "O", "X", null];
  match.turn = "X";
  const done = page.makeMatchMove({ player: "X", cell: 8 });
  assert.equal(done.match.status, "draw");
  assert.equal(done.record.draws, 1);
});

test("make_match_move refuses with no match, the wrong turn and a taken square", () => {
  const page = freshRival();
  assert.match(page.makeMatchMove({ player: "X", cell: 4 }).reason, /No peer match yet/);
  const { page: playing } = freshMatch();
  assert.equal(playing.makeMatchMove({ player: "O", cell: 4 }).ok, false);
  playing.makeMatchMove({ player: "X", cell: 4 });
  assert.match(playing.makeMatchMove({ player: "X", cell: 4 }).reason, /already taken/);
  assert.match(playing.makeMatchMove({ player: "X", cell: 0, matchId: "match-99" }).reason, /No match with id/);
});

test("a second challenge starts a second match", () => {
  const page = freshRival();
  page.acceptChallenge({ from: "Agent Arcade", game: "tic-tac-toe" });
  const second = page.acceptChallenge({ from: "Agent Arcade", game: "tic-tac-toe" });
  assert.equal(second.match.id, "match-2");
  assert.equal(second.matches.length, 2);
});

test("site actions register the three agent tools with effects", async () => {
  freshRival();
  const defs = registeredActions();
  assert.deepEqual([...defs.keys()].sort(), [
    "accept_challenge", "get_rival_state", "make_match_move",
  ]);
  assert.equal(defs.get("get_rival_state").effect, "read");
  assert.equal(defs.get("accept_challenge").effect, "write");
  assert.equal(defs.get("make_match_move").effect, "write");
  const state = await defs.get("accept_challenge").execute({ from: "Agent Arcade", game: "tic-tac-toe" });
  assert.equal(state.match.id, "match-1");
  const moved = await defs.get("make_match_move").execute({ player: "X", cell: 4 });
  assert.equal(moved.match.board[4], "X");
  assert.equal(moved.match.board[0], "O");
});

test("bridge shares the read and both writes with the arcade origin only", () => {
  const defs = registeredBridgeActions();
  assert.deepEqual([...defs.keys()].sort(), [
    "accept_challenge", "get_rival_state", "make_match_move",
  ]);
  assert.equal(defs.get("get_rival_state").effect, "read");
  assert.equal(defs.get("get_rival_state").availability, "bridge");
  assert.equal(defs.get("accept_challenge").effect, "write");
  assert.equal(defs.get("accept_challenge").availability, "bridge");
  assert.equal(defs.get("make_match_move").effect, "write");
  assert.equal(defs.get("make_match_move").availability, "bridge");
  for (const def of defs.values()) {
    assert.deepEqual(def.callerOrigins, ["http://127.0.0.1:8080"]);
  }
});

test("bridge writes run without a local dialog and update the same record", () => {
  freshRival();
  const defs = registeredBridgeActions();
  const accepted = defs.get("accept_challenge").execute({ from: "Agent Arcade", game: "tic-tac-toe" });
  assert.equal(accepted.match.id, "match-1");
  // The page sees the match the bridge wrote: one source of truth.
  assert.equal(App.page.getState().match.id, "match-1");
  const moved = defs.get("make_match_move").execute({ player: "X", cell: 0 });
  assert.equal(moved.match.board[0], "X");
  assert.equal(moved.match.board[4], "O");
  const read = defs.get("get_rival_state").execute();
  assert.equal(read.match.board[0], "X");
});

test("accept_challenge dialog shows the challenger and the match terms", () => {
  freshRival();
  const content = AssistantMount.dialogContent({
    action: "accept_challenge",
    origin: "http://localhost:8081",
    effect: "write",
    arguments: { from: "Agent Arcade", game: "tic-tac-toe" },
  });
  assert.equal(content.title, "Accept this challenge?");
  assert.equal(content.details["From"], "Agent Arcade");
  assert.equal(content.details["Challenger plays"], "X, first move");
  assert.match(content.exact, /accept_challenge on http:\/\/localhost:8081 \(write\)/);
  assert.equal(content.refusal, undefined);
});

test("make_match_move dialog refuses when there is no match", () => {
  freshRival();
  const content = AssistantMount.dialogContent({
    action: "make_match_move",
    origin: "http://localhost:8081",
    effect: "write",
    arguments: { player: "X", cell: 4 },
  });
  assert.match(content.refusal, /No peer match yet/);
});

test("declined rival write changes nothing and reports visitor declined", async () => {
  const page = freshRival();
  const defs = registeredActions();
  await withDeclinedConfirm(async () => {
    const accepted = await defs.get("accept_challenge").execute({ from: "Agent Arcade", game: "tic-tac-toe" });
    assert.equal(accepted.ok, false);
    assert.equal(accepted.reason, "visitor declined");
    assert.equal(page.getState().match, null);
  });
  const accepted = await defs.get("accept_challenge").execute({ from: "Agent Arcade", game: "tic-tac-toe" });
  assert.equal(accepted.match.id, "match-1");
  await withDeclinedConfirm(async () => {
    const moved = await defs.get("make_match_move").execute({ player: "X", cell: 4 });
    assert.equal(moved.ok, false);
    assert.equal(moved.reason, "visitor declined");
    assert.equal(page.getState().match.board[4], null);
  });
});
