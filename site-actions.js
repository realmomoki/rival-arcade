// Registers the rival's operations with the agent runtime.
// Only the names in "actions.agentTools" become model tools, called website_<name>.
//
// Write confirmation (spec §3.1): the runtime only shows the visitor a dialog
// before irreversible actions, so every write action asks first through
// confirmWrite() in confirm.js, inside its own execute(): the visitor sees the
// action name, this origin and the exact arguments, and the action runs only on
// confirm. A decline returns {ok: false, reason: "visitor declined"} and changes
// nothing. Manual UI clicks call App.page directly and need no dialog: the
// visitor is the actor.
// Writes that arrive through the action bridge (from the Agent Arcade) are not
// wrapped here: the runtime's bridge server already shows its own confirmation
// dialog in the bridge popup window before running a bridge write.
import { App } from "./script.js";
import { confirmWrite } from "./confirm.js";

export class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.acceptChallengeAction());
    actions.register(SiteActions.makeMatchMoveAction());
  }

  /**
   * The origin the visitor is shown in a confirmation dialog. In Node tests
   * there is no location; confirmWrite() then proceeds without a dialog.
   */
  static origin() {
    return typeof location !== "undefined" ? location.origin : "node-test";
  }

  /**
   * Ask the visitor to confirm one write before it runs. Returns null to
   * proceed, or the {ok: false, reason} refusal to return instead.
   *
   * :param action: The action name.
   * :param args: The validated arguments.
   * :param signal: The runtime's per-action abort signal, if any.
   */
  static async askBeforeWrite(action, args, signal) {
    const decision = await confirmWrite(
      { action, origin: SiteActions.origin(), effect: "write", arguments: args },
      signal,
    );
    if (decision.refusal) return { ok: false, reason: decision.refusal };
    if (!decision.confirmed) return { ok: false, reason: "visitor declined" };
    return null;
  }

  static readStateAction() {
    return {
      name: "get_rival_state",
      description: "Read the Rival Arcade's games, its challenge board, its match record, the current peer match (id, board squares 0-8, turn, status, moves) and the state version. Changes nothing. Call it before answering about the rival or the match.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readState,
    };
  }

  static readState() {
    return App.page.getState();
  }

  static acceptChallengeAction() {
    return {
      name: "accept_challenge",
      description: "Accept a Tic-Tac-Toe challenge from another arcade and start the peer match: the challenger plays X and moves first, the Rival Arcade plays O. Records the challenge on the board and creates the match. The visitor sees it and confirms before it runs. Returns the updated state with the new match, or ok false with a reason.",
      // "write" runs only after the visitor confirms it in confirmWrite().
      // Accepting a challenge only adds a board entry and a match the visitor
      // can clear on the page, so it is not irreversible.
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["from", "game"],
        properties: {
          from: {
            type: "string",
            minLength: 1,
            maxLength: 80,
            description: "The name of the challenging arcade.",
          },
          game: {
            type: "string",
            enum: ["tic-tac-toe"],
            description: "The game being challenged. Only tic-tac-toe is played here.",
          },
        },
      },
      execute: SiteActions.acceptChallenge,
    };
  }

  static async acceptChallenge(args, context) {
    const refusal = await SiteActions.askBeforeWrite("accept_challenge", args, context?.signal);
    if (refusal) return refusal;
    return App.page.acceptChallenge(args);
  }

  static makeMatchMoveAction() {
    return {
      name: "make_match_move",
      description: "Play a square in the current peer match: square 0-8, left to right, top to bottom, for X (the challenger) or O (the Rival Arcade). Only on the player's own turn, only on an empty square, only while the match is playing. After an X move the rival answers as O at once, so the returned match already includes both moves. Without a matchId, the current match is used. The visitor sees the move and confirms it before it runs. Returns the updated state with the match, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["player", "cell"],
        properties: {
          matchId: {
            type: "string",
            description: "The match id, such as match-1. Optional: without it, the current match is used.",
          },
          player: {
            type: "string",
            enum: ["X", "O"],
            description: "X is the challenger, O is the Rival Arcade.",
          },
          cell: {
            type: "integer",
            minimum: 0,
            maximum: 8,
            description: "Board square 0-8, left to right, top to bottom.",
          },
        },
      },
      execute: SiteActions.makeMatchMove,
    };
  }

  static async makeMatchMove(args, context) {
    const refusal = await SiteActions.askBeforeWrite("make_match_move", args, context?.signal);
    if (refusal) return refusal;
    return App.page.makeMatchMove(args);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
