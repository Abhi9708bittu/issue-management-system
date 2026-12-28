import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

let base;
let server;

before(async () => {
  ({ server } = createApp({ seed: false }));
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

const newIssue = (over = {}) => call('POST', '/api/issues', {
  title: 'API issue', description: 'from a test', assigneeId: 'u2', ...over,
});

test('GET /api/users returns the 10 seeded users', async () => {
  const res = await call('GET', '/api/users');
  assert.equal(res.status, 200);
  assert.equal(res.body.users.length, 10);
});

test('GET /api/meta exposes the workflow', async () => {
  const { body } = await call('GET', '/api/meta');
  assert.deepEqual(body.statuses, ['OPEN', 'IN_PROGRESS', 'CLOSED']);
  assert.deepEqual(body.transitions.CLOSED, []);
});

test('POST /api/issues creates an OPEN issue with the assignee expanded', async () => {
  const res = await newIssue();
  assert.equal(res.status, 201);
  assert.equal(res.body.issue.status, 'OPEN');
  assert.equal(res.body.issue.assignee.id, 'u2');
  assert.equal(res.body.issue.nextStatus, 'IN_PROGRESS');
});

test('POST /api/issues reports field level validation errors', async () => {
  const res = await newIssue({ title: '', assigneeId: 'u404' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.ok(res.body.error.details.title);
  assert.ok(res.body.error.details.assigneeId);
});

test('malformed JSON is rejected with 400', async () => {
  const res = await fetch(`${base}/api/issues`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope',
  });
  assert.equal(res.status, 400);
});

test('PATCH edits fields and advances status one step', async () => {
  const { body: { issue } } = await newIssue();
  const edited = await call('PATCH', `/api/issues/${issue.id}`, {
    title: 'Edited title', description: 'Edited body', assigneeId: 'u5', status: 'IN_PROGRESS',
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.issue.title, 'Edited title');
  assert.equal(edited.body.issue.assignee.id, 'u5');
  assert.equal(edited.body.issue.status, 'IN_PROGRESS');
});

test('PATCH refuses OPEN -> CLOSED with 409', async () => {
  const { body: { issue } } = await newIssue();
  const res = await call('PATCH', `/api/issues/${issue.id}`, { status: 'CLOSED' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'INVALID_TRANSITION');
  const after_ = await call('GET', `/api/issues/${issue.id}`);
  assert.equal(after_.body.issue.status, 'OPEN');
});

test('advance walks OPEN -> IN_PROGRESS -> CLOSED then refuses', async () => {
  const { body: { issue } } = await newIssue();
  const one = await call('POST', `/api/issues/${issue.id}/advance`);
  assert.equal(one.body.issue.status, 'IN_PROGRESS');
  const two = await call('POST', `/api/issues/${issue.id}/advance`);
  assert.equal(two.body.issue.status, 'CLOSED');
  assert.equal(two.body.issue.isTerminal, true);
  const three = await call('POST', `/api/issues/${issue.id}/advance`);
  assert.equal(three.status, 409);
});

test('closed issues reject every further transition', async () => {
  const { body: { issue } } = await newIssue();
  await call('POST', `/api/issues/${issue.id}/transition`, { to: 'IN_PROGRESS' });
  await call('POST', `/api/issues/${issue.id}/transition`, { to: 'CLOSED' });
  for (const to of ['OPEN', 'IN_PROGRESS']) {
    const res = await call('POST', `/api/issues/${issue.id}/transition`, { to });
    assert.equal(res.status, 409, `CLOSED -> ${to}`);
  }
});

test('GET /api/issues filters by assignee, status, and both', async () => {
  const mine = await newIssue({ title: 'mine-open', assigneeId: 'u9' });
  const moving = await newIssue({ title: 'mine-moving', assigneeId: 'u9' });
  await newIssue({ title: 'other', assigneeId: 'u10' });
  await call('POST', `/api/issues/${moving.body.issue.id}/advance`);

  const byUser = await call('GET', '/api/issues?assigneeId=u9');
  assert.equal(byUser.body.issues.every((i) => i.assignee.id === 'u9'), true);
  assert.equal(byUser.body.count >= 2, true);

  const byStatus = await call('GET', '/api/issues?status=IN_PROGRESS');
  assert.equal(byStatus.body.issues.every((i) => i.status === 'IN_PROGRESS'), true);

  const both = await call('GET', '/api/issues?assigneeId=u9&status=OPEN');
  assert.deepEqual(both.body.issues.map((i) => i.id), [mine.body.issue.id]);
  assert.deepEqual(both.body.filters, { assigneeId: 'u9', status: 'OPEN' });
});

test('bad filter values return 400', async () => {
  assert.equal((await call('GET', '/api/issues?status=DONE')).status, 400);
  assert.equal((await call('GET', '/api/issues?assigneeId=u404')).status, 400);
});

test('unknown issue ids return 404 and unknown routes 404', async () => {
  assert.equal((await call('GET', '/api/issues/ISS-999')).status, 404);
  assert.equal((await call('GET', '/api/nope')).status, 404);
});

test('wrong method on a known route returns 405', async () => {
  assert.equal((await call('DELETE', '/api/issues')).status, 405);
});

test('the UI is served and path traversal is blocked', async () => {
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Issue Management System/);
  const escape = await fetch(`${base}/../package.json`, { redirect: 'manual' });
  assert.notEqual(escape.status, 200);
});
