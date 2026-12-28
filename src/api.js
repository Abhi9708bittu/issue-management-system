import { ALLOWED_TRANSITIONS, STATUSES, nextStatus } from './domain.js';
import { AppError, NotFoundError, ValidationError } from './errors.js';
import { getUser, listUsers } from './users.js';

/** Adds derived, read-only fields the clients want but the store should not own. */
export function present(issue) {
  const assignee = getUser(issue.assigneeId);
  return {
    ...issue,
    assignee: assignee ? { id: assignee.id, name: assignee.name, email: assignee.email } : null,
    allowedNextStatuses: [...ALLOWED_TRANSITIONS[issue.status]],
    nextStatus: nextStatus(issue.status),
    isTerminal: ALLOWED_TRANSITIONS[issue.status].length === 0,
  };
}

const EDITABLE = ['title', 'description', 'assigneeId', 'status'];

function pickEditable(body) {
  const patch = {};
  for (const key of EDITABLE) if (key in body) patch[key] = body[key];
  return patch;
}

/**
 * Transport-free API. Takes a parsed request, returns { status, body }.
 * The HTTP server is a thin shell over this, which also makes it easy to test.
 */
export function createApi(store) {
  const routes = [
    ['GET', /^\/api\/health$/, () => ({ status: 200, body: { ok: true, uptime: process.uptime() } })],

    ['GET', /^\/api\/meta$/, () => ({
      status: 200,
      body: {
        statuses: STATUSES,
        transitions: ALLOWED_TRANSITIONS,
        rules: [
          'New issues always start at OPEN.',
          'OPEN -> IN_PROGRESS -> CLOSED, one step at a time.',
          'No backward transitions.',
          'No direct OPEN -> CLOSED.',
          'CLOSED is terminal.',
        ],
      },
    })],

    ['GET', /^\/api\/users$/, () => ({ status: 200, body: { users: listUsers() } })],

    ['GET', /^\/api\/stats$/, () => ({ status: 200, body: store.stats() })],

    ['GET', /^\/api\/issues$/, ({ query }) => {
      const issues = store.list({
        assigneeId: query.get('assigneeId') ?? undefined,
        status: query.get('status') ?? undefined,
      });
      return {
        status: 200,
        body: {
          count: issues.length,
          filters: {
            assigneeId: query.get('assigneeId') || null,
            status: query.get('status') || null,
          },
          issues: issues.map(present),
        },
      };
    }],

    ['POST', /^\/api\/issues$/, ({ body }) => ({
      status: 201,
      body: { issue: present(store.create(body)) },
    })],

    ['GET', /^\/api\/issues\/([^/]+)$/, ({ params }) => ({
      status: 200,
      body: { issue: present(store.get(params[0])) },
    })],

    ['PATCH', /^\/api\/issues\/([^/]+)$/, ({ params, body }) => ({
      status: 200,
      body: { issue: present(store.update(params[0], pickEditable(body))) },
    })],

    ['PUT', /^\/api\/issues\/([^/]+)$/, ({ params, body }) => ({
      status: 200,
      body: { issue: present(store.update(params[0], pickEditable(body))) },
    })],

    ['POST', /^\/api\/issues\/([^/]+)\/transition$/, ({ params, body }) => {
      if (!body || typeof body.to !== 'string') {
        throw new ValidationError({ to: 'A target status ("to") is required.' });
      }
      return { status: 200, body: { issue: present(store.transition(params[0], body.to)) } };
    }],

    ['POST', /^\/api\/issues\/([^/]+)\/advance$/, ({ params }) => {
      const issue = store.get(params[0]);
      const to = nextStatus(issue.status);
      if (!to) {
        throw new AppError('CLOSED is a terminal state; there is nothing to advance to.', {
          status: 409, code: 'INVALID_TRANSITION', details: { from: issue.status, to: null },
        });
      }
      return { status: 200, body: { issue: present(store.transition(issue.id, to)) } };
    }],
  ];

  /** @returns {{status:number, body:object}} */
  return function handle({ method, pathname, query = new URLSearchParams(), body = {} }) {
    let pathMatched = false;
    for (const [routeMethod, pattern, handler] of routes) {
      const match = pattern.exec(pathname);
      if (!match) continue;
      pathMatched = true;
      if (routeMethod !== method) continue;
      try {
        return handler({ params: match.slice(1).map(decodeURIComponent), query, body: body ?? {} });
      } catch (err) {
        if (err instanceof AppError) return { status: err.status, body: err.toJSON() };
        throw err;
      }
    }
    if (pathMatched) {
      return { status: 405, body: { error: { code: 'METHOD_NOT_ALLOWED', message: `${method} is not supported on ${pathname}.` } } };
    }
    const err = new NotFoundError(`No API route for ${pathname}.`);
    return { status: err.status, body: err.toJSON() };
  };
}
