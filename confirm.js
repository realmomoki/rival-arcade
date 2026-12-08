// The visitor-confirmation dialog for the rival's actions, shared by the
// runtime's onActionConfirm hook (site.js) and by the write-action wrappers
// (site-actions.js). Spec §3.1 requires the visitor to be shown the destination
// and arguments before a write or irreversible operation: the runtime only asks
// before irreversible actions, so the write actions ask through here, inside
// their own execute(), before anything changes.
// This module has no side effects at import time and never boots the runtime:
// site-actions.js is imported by the runtime during boot, so importing site.js
// here would boot the runtime twice.
// Note: writes that arrive through the action bridge (from the Agent Arcade)
// are NOT wrapped here: the runtime's bridge server already shows its own
// confirmation dialog in the bridge popup window before running a bridge write.
import { App } from "./script.js";

/**
 * The confirmation dialog's words for each action that asks first. Name each
 * button after what it does, so that "Cancel" never has two meanings.
 */
export const DIALOGS = {
  "accept_challenge": {
    title: "Accept this challenge?",
    sentence: "The assistant wants to accept a Tic-Tac-Toe challenge and start a peer match. The challenger plays X and moves first; the Rival Arcade plays O.",
    confirm: "Accept the challenge",
    decline: "Don't accept it",
  },
  "make_match_move": {
    title: "Play this match move?",
    sentence: "The assistant wants to play a square in the current peer match. Check the square and the player, then confirm. The rival answers as O at once after an X move.",
    confirm: "Play the move",
    decline: "Don't play it",
  },
};

function matchBoard(board) {
  return [0, 1, 2].map((r) => board.slice(r * 3, r * 3 + 3).map((v) => v || "·").join(" ")).join("\n");
}

/**
 * Give the readable details of one action, from the page's own read-only
 * operations, so no rule is copied here. When the operation's own check refuses
 * the call, return {refusal: reason}, and no dialog is opened.
 *
 * :param action: The action name.
 * :param args: The action's arguments.
 * :return: Details by label, {refusal: reason}, or {} when the action has none.
 */
export function reviewDetails(action, args) {
  if (action === "accept_challenge") {
    if (!args.from || typeof args.from !== "string" || !args.from.trim()) {
      return { refusal: "from must name the challenging arcade." };
    }
    if (args.game !== "tic-tac-toe") {
      return { refusal: "The Rival Arcade only plays tic-tac-toe." };
    }
    return {
      "From": args.from.trim().slice(0, 80),
      "Game": args.game,
      "Challenger plays": "X, first move",
      "Rival plays": "O",
    };
  }
  if (action === "make_match_move") {
    const state = App.page.getState();
    const match = args.matchId
      ? state.matches.find((m) => m.id === args.matchId)
      : state.match;
    if (args.matchId && !match) {
      return { refusal: `No match with id ${args.matchId}.` };
    }
    if (!match) {
      return { refusal: "No peer match yet. Ask the Agent Arcade host to challenge this arcade first." };
    }
    if (match.status !== "playing") {
      return { refusal: `The match is over (${match.status}).` };
    }
    if (args.player !== match.turn) {
      return { refusal: `It is ${match.turn}'s turn, not ${args.player}'s.` };
    }
    if (match.board[args.cell]) {
      return { refusal: `Square ${args.cell} is already taken by ${match.board[args.cell]}.` };
    }
    return {
      "Match": match.id,
      "Player": args.player,
      "Square": args.cell,
      "Board": `\n${matchBoard(match.board)}`,
    };
  }
  return {};
}

/**
 * Work out what the dialog says for one action: its words from DIALOGS, the
 * readable details and the exact call. This is plain data, so tests can check it.
 *
 * :param item: An action waiting for confirmation, with action, origin, effect
 *   and arguments.
 * :return: The title, sentence, button labels, details, exact call text and the
 *   site's refusal, if any.
 */
export function dialogContent(item) {
  let details = {};
  try {
    details = reviewDetails(item.action, item.arguments) || {};
  } catch (error) {
    // The dialog then opens the exact call, and the visitor decides.
    console.error("Could not add details to the confirmation dialog", error);
  }
  return {
    ...DIALOGS[item.action],
    details,
    refusal: details.refusal,
    exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
  };
}

/**
 * Open the confirmation dialog: a question, a plain sentence, the readable
 * details, the exact call under "Technical details", and two buttons.
 *
 * :param content: What the dialog says, from dialogContent().
 * :param resolve: Receives true when the visitor confirms, and false otherwise.
 * :param signal: Optional abort signal (the runtime's per-action timeout): when
 *   it fires, the dialog closes without confirming.
 */
export function openDialog(content, resolve, signal) {
  const dialog = document.createElement("dialog");
  dialog.className = "assistant-review";
  dialog.setAttribute("aria-labelledby", "assistant-review-title");
  const heading = document.createElement("h2");
  heading.id = "assistant-review-title";
  heading.textContent = content.title;
  // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
  heading.tabIndex = -1;
  heading.autofocus = true;
  const sentence = document.createElement("p");
  sentence.textContent = content.sentence;
  dialog.append(heading, sentence);
  const exact = document.createElement("details");
  const exactLabel = document.createElement("summary");
  exactLabel.textContent = "Technical details";
  const exactText = document.createElement("pre");
  exactText.textContent = content.exact;
  exact.append(exactLabel, exactText);
  const entries = Object.entries(content.details);
  if (entries.length) {
    const list = document.createElement("dl");
    for (const [label, value] of entries) {
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = String(value);
      list.append(term, description);
    }
    dialog.append(list);
  } else {
    // Without readable details, open the exact call, so the visitor still sees it.
    exact.open = true;
  }
  const confirmButton = document.createElement("button");
  confirmButton.textContent = content.confirm;
  confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
  const declineButton = document.createElement("button");
  declineButton.className = "assistant-decline";
  declineButton.textContent = content.decline;
  declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
  // Escape also closes the dialog, without "confirm".
  dialog.addEventListener("close", finishDialog.bind(null, dialog, resolve));
  dialog.append(exact, confirmButton, declineButton);
  if (signal) {
    if (signal.aborted) {
      // Never opened: resolve without confirming rather than closing a dialog
      // that was never shown.
      resolve(false);
      return;
    }
    signal.addEventListener("abort", () => { if (dialog.open) dialog.close("aborted"); }, { once: true });
  }
  document.body.append(dialog);
  dialog.showModal();
}

/**
 * Remove the closed dialog and report the visitor's choice.
 *
 * :param dialog: The dialog that just closed.
 * :param resolve: Receives true when the visitor pressed the confirm button.
 */
export function finishDialog(dialog, resolve) {
  dialog.remove();
  resolve(dialog.returnValue === "confirm");
}

/**
 * Put focus back in the chat input when a dialog left it on the page body.
 */
export function keepFocusInChat() {
  if (document.activeElement === document.body || document.activeElement === null) {
    document.querySelector("#ns-input")?.focus();
  }
}

/**
 * Ask the visitor to confirm one write action before it runs, showing the
 * destination and the exact arguments. Used by the write-action wrappers in
 * site-actions.js. With no visitor (Node tests) there is nothing to show, so
 * the call proceeds: tests stub this function to check the decline path.
 *
 * :param item: The action waiting for confirmation, with action, origin, effect
 *   and arguments.
 * :param signal: Optional abort signal from the runtime's per-action timeout.
 * :return: {confirmed} plus {refusal} when the site's own check refuses the call.
 */
export async function confirmWrite(item, signal) {
  if (typeof document === "undefined") return { confirmed: true };
  const content = dialogContent(item);
  if (content.refusal) return { confirmed: false, refusal: content.refusal };
  const confirmed = await new Promise((resolve) => openDialog(content, resolve, signal));
  keepFocusInChat();
  return { confirmed };
}
