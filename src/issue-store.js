import { randomUUID } from 'node:crypto';
import {
  DEFAULT_STATUS,
  STATUS,
  STATUSES,
  canTransition,
  isStatus,
  transitionError,
} from './domain.js';
import { NotFoundError, TransitionError, ValidationError } from './errors.js';
import { userExists } from './users.js';

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 5000;

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * In-memory issue storage.
 *
 * Every issue handed out is a defensive copy, so callers cannot mutate
 * stored state and bypass the workflow rules.
 */
export class IssueStore {
  #issues = new Map();
  #seq = 0;

  /** @returns {string} the new issue id */
  create({ title, description = '', assigneeId } = {}) {
    const fields = {};
    const cleanTitle = str(title);
    const cleanDescription = str(description);

    if (!cleanTitle) fields.title = 'Title is required.';
    else if (cleanTitle.length > TITLE_MAX) fields.title = `Title must be at most ${TITLE_MAX} characters.`;

    if (cleanDescription.length > DESCRIPTION_MAX) {
      fields.description = `Description must be at most ${DESCRIPTION_MAX} characters.`;
    }

    const cleanAssignee = str(assigneeId);
    if (!cleanAssignee) fields.assigneeId = 'An assignee is required.';
    else if (!userExists(cleanAssignee)) fields.assigneeId = `Unknown user "${cleanAssignee}".`;

    if (Object.keys(fields).length) throw new ValidationError(fields);

    const now = new Date().toISOString();
    const issue = {
      id: `ISS-${++this.#seq}`,
      key: randomUUID(),
      title: cleanTitle,
      description: cleanDescription,
      assigneeId: cleanAssignee,
      status: DEFAULT_STATUS, // status is never caller-supplied at creation
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, from: null, to: DEFAULT_STATUS }],
    };
    this.#issues.set(issue.id, issue);
    return structuredClone(issue);
  }

  get(id) {
    const issue = this.#issues.get(str(id));
    if (!issue) throw new NotFoundError(`Issue "${id}" does not exist.`);
    return structuredClone(issue);
  }

  has(id) {
    return this.#issues.has(str(id));
  }

  /**
   * List issues, newest first. Filters combine with AND, so passing both
   * assigneeId and status narrows to issues matching both.
   */
  list({ assigneeId, status } = {}) {
    const fields = {};
    const wantAssignee = str(assigneeId);
    const wantStatus = str(status);

    if (wantAssignee && !userExists(wantAssignee)) {
      fields.assigneeId = `Unknown user "${wantAssignee}".`;
    }
    if (wantStatus && !isStatus(wantStatus)) {
      fields.status = `Unknown status "${wantStatus}". Valid: ${STATUSES.join(', ')}.`;
    }
    if (Object.keys(fields).length) throw new ValidationError(fields);

    return [...this.#issues.values()]
      .filter((i) => (!wantAssignee || i.assigneeId === wantAssignee))
      .filter((i) => (!wantStatus || i.status === wantStatus))
      .sort((a, b) => (a.createdAt === b.createdAt
        ? b.id.localeCompare(a.id, undefined, { numeric: true })
        : b.createdAt.localeCompare(a.createdAt)))
      .map((i) => structuredClone(i));
  }

  /**
   * Patch an issue. Only the keys present are touched.
   * A status change is validated against the workflow.
   */
  update(id, patch = {}) {
    const issue = this.#issues.get(str(id));
    if (!issue) throw new NotFoundError(`Issue "${id}" does not exist.`);

    const fields = {};
    const next = { ...issue };

    if ('title' in patch) {
      const title = str(patch.title);
      if (!title) fields.title = 'Title is required.';
      else if (title.length > TITLE_MAX) fields.title = `Title must be at most ${TITLE_MAX} characters.`;
      else next.title = title;
    }

    if ('description' in patch) {
      const description = str(patch.description);
      if (description.length > DESCRIPTION_MAX) {
        fields.description = `Description must be at most ${DESCRIPTION_MAX} characters.`;
      } else next.description = description;
    }

    if ('assigneeId' in patch) {
      const assigneeId = str(patch.assigneeId);
      if (!assigneeId) fields.assigneeId = 'An assignee is required.';
      else if (!userExists(assigneeId)) fields.assigneeId = `Unknown user "${assigneeId}".`;
      else next.assigneeId = assigneeId;
    }

    if (Object.keys(fields).length) throw new ValidationError(fields);

    let statusChanged = false;
    if ('status' in patch) {
      const status = str(patch.status);
      if (!isStatus(status)) {
        throw new ValidationError({ status: `Unknown status "${status}". Valid: ${STATUSES.join(', ')}.` });
      }
      if (status !== issue.status) {
        if (!canTransition(issue.status, status)) {
          throw new TransitionError(transitionError(issue.status, status), { from: issue.status, to: status });
        }
        next.status = status;
        statusChanged = true;
      }
    }

    const now = new Date().toISOString();
    next.updatedAt = now;
    next.history = statusChanged
      ? [...issue.history, { at: now, from: issue.status, to: next.status }]
      : issue.history;

    this.#issues.set(issue.id, next);
    return structuredClone(next);
  }

  /** Convenience wrapper used by the "advance" action in the UI. */
  transition(id, to) {
    return this.update(id, { status: to });
  }

  stats() {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const issue of this.#issues.values()) counts[issue.status] += 1;
    return { total: this.#issues.size, byStatus: counts };
  }

  clear() {
    this.#issues.clear();
    this.#seq = 0;
  }

  /** Demo data so a fresh server is not an empty screen. */
  seedSampleIssues() {
    const a = this.create({ title: 'Login page returns 500 on expired session', description: 'Reproduce by leaving the tab idle for an hour, then submitting the form.', assigneeId: 'u1' });
    const b = this.create({ title: 'Add CSV export to the issue list', description: 'Export should respect the active filters.', assigneeId: 'u3' });
    const c = this.create({ title: 'Upgrade build toolchain', description: 'Pin Node 20+ in CI.', assigneeId: 'u6' });
    this.transition(b.id, STATUS.IN_PROGRESS);
    this.transition(c.id, STATUS.IN_PROGRESS);
    this.transition(c.id, STATUS.CLOSED);
    return [a.id, b.id, c.id];
  }
}

export const issueStore = new IssueStore();
