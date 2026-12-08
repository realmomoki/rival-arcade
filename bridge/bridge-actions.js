// The actions this site shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json loads this module in the bridge frame, which has no page.
// It reads the public facts, the challenge board and the match record (localStorage
// is origin-scoped, so the frame sees the same record as the page), and it writes
// the match record: the match lives here, on the rival, and the Agent Arcade plays
// it through these bridge actions.
// A bridge write is confirmed by the runtime itself: a partner's write opens this
// site's bridge page in its own window, and the bridge server shows the visitor
// the action, this origin and the exact arguments before running it. So the bridge
// writes are NOT wrapped in confirmWrite() here.
// A write is shared only with the Agent Arcade's exact origin, never with "*".
import { App } from "../script.js";

/**
 * Shares the match read and the two match writes with the Agent Arcade: the
 * games, the challenge board, the match record and the current match; accepting
 * a challenge and playing a move in the match.
 *
 * A partner's agent calls them from the partner's page. Reads run here, in a
 * hidden frame on this site's origin; writes run in this site's own popup window
 * after the visitor confirms them there.
 */
class BridgeActions {
  /**
   * The sites allowed to call these actions, as exact origins with the port: the
   * Agent Arcade.
   */
  static CALLERS = [
    "https://realmomoki.github.io/agent-arcade",
  ];

  /**
   * Register the shared actions with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
    actions.register(BridgeActions.acceptChallengeAction());
    actions.register(BridgeActions.makeMatchMoveAction());
  }

  /**
   * Describe the shared read of the rival's public facts and the match record.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      // The page's own action has the same name, so the network's instructions fit both.
      name: "get_rival_state",
      description: "Read the Rival Arcade's games, its challenge board, its match record and the current peer match. Changes nothing. Call it before answering about the rival or the match.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.readState,
    };
  }

  /**
   * Read the site's public facts and the match record.
   *
   * :return: The games, the challenge board, the record and the current match.
   */
  static readState() {
    return App.page.getState();
  }

  /**
   * Describe the shared challenge-accepting write.
   *
   * :return: The action definition.
   */
  static acceptChallengeAction() {
    return {
      name: "accept_challenge",
      description: "Accept a Tic-Tac-Toe challenge from another arcade and start the peer match: the challenger plays X and moves first, the Rival Arcade plays O. Records the challenge and creates the match. Runs in the rival's own window after the visitor confirms it there. Returns the updated state with the new match, or ok false with a reason.",
      effect: "write",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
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
      execute: BridgeActions.acceptChallenge,
    };
  }

  /**
   * Accept a challenge through the page's own function.
   *
   * :param args: The validated arguments with from and game.
   * :return: The updated state with the new match.
   */
  static acceptChallenge(args) {
    return App.page.acceptChallenge(args);
  }

  /**
   * Describe the shared match-move write.
   *
   * :return: The action definition.
   */
  static makeMatchMoveAction() {
    return {
      name: "make_match_move",
      description: "Play a square in the current peer match: square 0-8, for X (the challenger) or O (the Rival Arcade). After an X move the rival answers as O at once, so the returned match already includes both moves. Without a matchId, the current match is used. Runs in the rival's own window after the visitor confirms it there. Returns the updated state with the match, or ok false with a reason.",
      effect: "write",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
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
      execute: BridgeActions.makeMatchMove,
    };
  }

  /**
   * Play a match move through the page's own function.
   *
   * :param args: The validated arguments with player and cell.
   * :return: The updated state with the match.
   */
  static makeMatchMove(args) {
    return App.page.makeMatchMove(args);
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
