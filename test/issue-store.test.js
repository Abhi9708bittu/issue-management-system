import test from 'node:test';
import assert from 'node:assert/strict';
import { IssueStore } from '../src/issue-store.js';
import { STATUS, canTransition } from '../src/domain.js';
import { USERS } from '../src/users.js';

const fresh = () => new IssueStore();
const make = (store, over = {}) => store.create({ title: 'Something broke', description: 'Details', assigneeId: 'u1', ...over });

test('seeds exactly 10 users with unique ids', () => {
  assert.equal(USERS.length, 10);
  assert.equal(new Set(USERS.map((u) => u.id)).size, 10);
});

test('new issues default to OPEN and record creation in history', () => {
  const issue = make(fresh());
  assert.equal(issue.status, STATUS.OPEN);
  assert.deepEqual(issue.history.map((h) => h.to), [STATUS.OPEN]);
});

test('status cannot be forced at creation time', () => {
  const issue = make(fresh(), { status: STATUS.CLOSED });
  assert.equal(issue.status, STATUS.OPEN);
});

test('create rejects a blank title and an unknown assignee', () => {
  const store = fresh();
  assert.throws(() => make(store, { title: '   ' }), (e) => e.code === 'VALIDATION_ERROR' && 'title' in e.details);
  assert.throws(() => make(store, { assigneeId: 'nobody' }), (e) => e.code === 'VALIDATION_ERROR' && 'assigneeId' in e.details);
});

test('forward transitions OPEN -> IN_PROGRESS -> CLOSED are allowed', () => {
  const store = fresh();
  const issue = make(store);
  assert.equal(store.transition(issue.id, STATUS.IN_PROGRESS).status, STATUS.IN_PROGRESS);
  assert.equal(store.transition(issue.id, STATUS.CLOSED).status, STATUS.CLOSED);
});

test('OPEN cannot jump straight to CLOSED', () => {
  const store = fresh();
  const issue = make(store);
  assert.throws(() => store.transition(issue.id, STATUS.CLOSED), (e) => e.code === 'INVALID_TRANSITION');
  assert.equal(store.get(issue.id).status, STATUS.OPEN);
});

test('backward transitions are rejected', () => {
  const store = fresh();
  const issue = make(store);
  store.transition(issue.id, STATUS.IN_PROGRESS);
  assert.throws(() => store.transition(issue.id, STATUS.OPEN), (e) => e.code === 'INVALID_TRANSITION');
  assert.equal(store.get(issue.id).status, STATUS.IN_PROGRESS);
});

test('CLOSED is terminal', () => {
  const store = fresh();
  const issue = make(store);
  store.transition(issue.id, STATUS.IN_PROGRESS);
  store.transition(issue.id, STATUS.CLOSED);
  for (const target of [STATUS.OPEN, STATUS.IN_PROGRESS]) {
    assert.throws(() => store.transition(issue.id, target), (e) => e.code === 'INVALID_TRANSITION');
  }
  assert.equal(store.get(issue.id).status, STATUS.CLOSED);
});

test('canTransition covers the whole matrix', () => {
  const expected = {
    'OPEN->OPEN': true, 'OPEN->IN_PROGRESS': true, 'OPEN->CLOSED': false,
    'IN_PROGRESS->OPEN': false, 'IN_PROGRESS->IN_PROGRESS': true, 'IN_PROGRESS->CLOSED': true,
    'CLOSED->OPEN': false, 'CLOSED->IN_PROGRESS': false, 'CLOSED->CLOSED': true,
  };
  for (const [pair, allowed] of Object.entries(expected)) {
    const [from, to] = pair.split('->');
    assert.equal(canTransition(from, to), allowed, pair);
  }
});

test('setting the same status is a no-op and adds no history entry', () => {
  const store = fresh();
  const issue = make(store);
  const updated = store.update(issue.id, { status: STATUS.OPEN });
  assert.equal(updated.status, STATUS.OPEN);
  assert.equal(updated.history.length, 1);
});

test('edit changes title, description and assignee', () => {
  const store = fresh();
  const issue = make(store);
  const updated = store.update(issue.id, { title: 'New title', description: 'New body', assigneeId: 'u7' });
  assert.equal(updated.title, 'New title');
  assert.equal(updated.description, 'New body');
  assert.equal(updated.assigneeId, 'u7');
  assert.equal(updated.status, STATUS.OPEN);
});

test('an invalid field in a patch leaves the issue untouched', () => {
  const store = fresh();
  const issue = make(store);
  assert.throws(() => store.update(issue.id, { title: 'ok', assigneeId: 'ghost' }), (e) => e.code === 'VALIDATION_ERROR');
  assert.equal(store.get(issue.id).title, 'Something broke');
});

test('an illegal status in a patch rolls back the whole patch', () => {
  const store = fresh();
  const issue = make(store);
  assert.throws(() => store.update(issue.id, { title: 'Renamed', status: STATUS.CLOSED }), (e) => e.code === 'INVALID_TRANSITION');
  assert.equal(store.get(issue.id).title, 'Something broke');
});

test('filters by assignee, by status, and by both together', () => {
  const store = fresh();
  const a = make(store, { title: 'A', assigneeId: 'u1' });
  const b = make(store, { title: 'B', assigneeId: 'u1' });
  make(store, { title: 'C', assigneeId: 'u2' });
  store.transition(b.id, STATUS.IN_PROGRESS);

  assert.deepEqual(store.list({ assigneeId: 'u1' }).map((i) => i.title).sort(), ['A', 'B']);
  assert.deepEqual(store.list({ status: STATUS.OPEN }).map((i) => i.title).sort(), ['A', 'C']);
  assert.deepEqual(store.list({ assigneeId: 'u1', status: STATUS.OPEN }).map((i) => i.title), ['A']);
  assert.deepEqual(store.list({ assigneeId: 'u2', status: STATUS.IN_PROGRESS }), []);
  assert.equal(store.list().length, 3);
  assert.equal(a.id !== b.id, true);
});

test('unknown filter values are rejected rather than silently ignored', () => {
  const store = fresh();
  assert.throws(() => store.list({ status: 'DONE' }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => store.list({ assigneeId: 'u99' }), (e) => e.code === 'VALIDATION_ERROR');
});

test('missing issues raise NOT_FOUND', () => {
  const store = fresh();
  assert.throws(() => store.get('ISS-404'), (e) => e.code === 'NOT_FOUND');
  assert.throws(() => store.update('ISS-404', { title: 'x' }), (e) => e.code === 'NOT_FOUND');
});

test('returned issues are copies: mutating them cannot corrupt the store', () => {
  const store = fresh();
  const issue = make(store);
  issue.status = STATUS.CLOSED;
  issue.title = 'hacked';
  assert.equal(store.get(issue.id).status, STATUS.OPEN);
  assert.equal(store.get(issue.id).title, 'Something broke');
});

test('stats count issues per status', () => {
  const store = fresh();
  const a = make(store);
  make(store);
  store.transition(a.id, STATUS.IN_PROGRESS);
  assert.deepEqual(store.stats(), { total: 2, byStatus: { OPEN: 1, IN_PROGRESS: 1, CLOSED: 0 } });
});
