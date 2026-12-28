/**
 * Domain rules for the issue workflow.
 *
 * Lifecycle:  OPEN -> IN_PROGRESS -> CLOSED
 *   - forward, one step at a time
 *   - no backward transitions
 *   - no direct OPEN -> CLOSED
 *   - CLOSED is terminal
 */

export const STATUS = Object.freeze({
  OPEN: 'OPEN',
  IN_PROGRESS: 'IN_PROGRESS',
  CLOSED: 'CLOSED',
});

export const STATUSES = Object.freeze(Object.values(STATUS));

export const DEFAULT_STATUS = STATUS.OPEN;

/** status -> the set of statuses it may move to. */
export const ALLOWED_TRANSITIONS = Object.freeze({
  [STATUS.OPEN]: Object.freeze([STATUS.IN_PROGRESS]),
  [STATUS.IN_PROGRESS]: Object.freeze([STATUS.CLOSED]),
  [STATUS.CLOSED]: Object.freeze([]),
});

export function isStatus(value) {
  return STATUSES.includes(value);
}

/** A no-op "transition" (same status) is always allowed. */
export function canTransition(from, to) {
  if (!isStatus(from) || !isStatus(to)) return false;
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function transitionError(from, to) {
  if (!isStatus(to)) {
    return `Unknown status "${to}". Valid statuses: ${STATUSES.join(', ')}.`;
  }
  if (from === STATUS.CLOSED) {
    return 'CLOSED is a terminal state; a closed issue cannot change status.';
  }
  if (from === STATUS.IN_PROGRESS && to === STATUS.OPEN) {
    return 'Backward transitions are not allowed (IN_PROGRESS -> OPEN).';
  }
  if (from === STATUS.OPEN && to === STATUS.CLOSED) {
    return 'OPEN cannot move straight to CLOSED; it must go through IN_PROGRESS.';
  }
  return `Transition ${from} -> ${to} is not allowed.`;
}

/** The single next status, or null when the issue is terminal. */
export function nextStatus(from) {
  return ALLOWED_TRANSITIONS[from]?.[0] ?? null;
}
