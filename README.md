# Issue Management System

A small issue tracker with in-memory storage, a strictly enforced status workflow, a REST API and a browser UI.

**Zero runtime dependencies** — nothing to install, runs on Node 20+ (tested on Node 25).

```bash
npm start      # http://localhost:3000
npm test       # 32 tests, node:test
```

`PORT=4000 npm start` changes the port. `SEED=false npm start` starts with an empty issue list instead of 3 demo issues.

## Features

| Requirement | Where it lives |
|---|---|
| Create issue (title, description, assignee, default `OPEN`) | `IssueStore.create` — `src/issue-store.js` |
| View all issues | `GET /api/issues`, right-hand panel in the UI |
| Filter by assignee / status / both at once | `IssueStore.list({ assigneeId, status })` — filters combine with AND |
| Edit title, description, assignee, status | `IssueStore.update` + the edit dialog |
| Status transitions `OPEN → IN_PROGRESS → CLOSED` | `src/domain.js` |
| In-memory storage | `Map` inside `IssueStore`; everything resets on restart |
| 10 predefined users | `src/users.js` (`u1`–`u10`) |

## Workflow rules

```
OPEN ──▶ IN_PROGRESS ──▶ CLOSED (terminal)
```

- A new issue is always `OPEN`; a status sent to `POST /api/issues` is ignored, not honoured.
- One step forward at a time. No `OPEN → CLOSED`.
- No backward transitions (`IN_PROGRESS → OPEN`, `CLOSED → anything`).
- `CLOSED` is terminal.
- Setting an issue to the status it already has is a no-op, not an error.
- Rejected transitions return **409** and leave the issue completely unchanged — including any other fields sent in the same request.

## Project layout

```
src/domain.js       statuses, the transition table, canTransition()
src/users.js        the 10 seeded users
src/issue-store.js  in-memory store + all validation (the only place state changes)
src/errors.js       typed errors that map to HTTP status codes
src/api.js          transport-free routing: request in, {status, body} out
src/server.js       node:http shell + static file serving
public/             the UI (vanilla JS, no build step)
test/               node:test suites for the store and the HTTP API
```

The store never hands out references to its own objects — every read returns a `structuredClone`, so a caller cannot mutate an issue into an illegal state behind the store's back.

## API

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/users` | the 10 seeded users |
| `GET` | `/api/meta` | statuses, transition table, rules |
| `GET` | `/api/stats` | totals per status |
| `GET` | `/api/issues?assigneeId=u1&status=OPEN` | both params optional, combine with AND |
| `POST` | `/api/issues` | `{ title, description?, assigneeId }` → 201 |
| `GET` | `/api/issues/:id` | |
| `PATCH` | `/api/issues/:id` | any of `title`, `description`, `assigneeId`, `status` |
| `POST` | `/api/issues/:id/transition` | `{ to: "IN_PROGRESS" }` |
| `POST` | `/api/issues/:id/advance` | moves one step forward automatically |

### Status codes

`200` ok · `201` created · `400` validation (`error.details` is a field → message map) · `404` unknown issue or route · `405` wrong method · `409` illegal transition · `413` body too large.

### Example

```bash
# create
curl -X POST localhost:3000/api/issues -H 'Content-Type: application/json' \
  -d '{"title":"Login fails","description":"500 on expired session","assigneeId":"u4"}'

# illegal jump → 409
curl -X PATCH localhost:3000/api/issues/ISS-4 -H 'Content-Type: application/json' \
  -d '{"status":"CLOSED"}'
# {"error":{"code":"INVALID_TRANSITION",
#   "message":"OPEN cannot move straight to CLOSED; it must go through IN_PROGRESS.", ...}}

# legal path
curl -X POST localhost:3000/api/issues/ISS-4/advance   # → IN_PROGRESS
curl -X POST localhost:3000/api/issues/ISS-4/advance   # → CLOSED

# filter by both
curl 'localhost:3000/api/issues?assigneeId=u4&status=CLOSED'
```

## UI

- **Left** — create form (assignee dropdown of the 10 users), live counts per status.
- **Right** — issue list with assignee and status filters that apply together, plus a *Clear* button.
- Each card shows a one-click **Move to \<next status\>** button; on a closed issue it is replaced by a disabled *Terminal state* button.
- **Edit** opens a dialog for title, description, assignee and status. Statuses the workflow forbids are rendered disabled with a "not allowed" label, so the rule is visible before you try it — and the server re-checks it regardless.
- Server-side validation errors are shown inline under the field they belong to.

## Notes on scope

- Storage is in memory by design (per the brief). `IssueStore` is the only module that touches state, so swapping in a database means reimplementing that one class.
- There is no authentication; the assignee is picked from the seeded user list rather than derived from a session.
- Issues keep a `history` array of status changes — not required, but it costs one line per transition and makes the workflow auditable.
