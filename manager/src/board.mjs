import { listTasks } from "./ledger.mjs";
import { subtasksPayload, cardsFromTask, mapPhaseToBoard } from "./board-cards.mjs";

/**
 * Board LED payload — Observer subtask-grain shape.
 * Prefer GET /api/subtasks; /api/board returns the same document.
 */
export function boardPayload(tasks = listTasks()) {
  return subtasksPayload(tasks);
}

export { subtasksPayload, cardsFromTask, mapPhaseToBoard };
