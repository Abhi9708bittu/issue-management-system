const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = { users: [], meta: null, issues: [], editing: null };

/* ---------------- transport ---------------- */

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `Request failed (${res.status}).`);
    err.code = data?.error?.code;
    err.fields = data?.error?.details && typeof data.error.details === 'object' ? data.error.details : null;
    throw err;
  }
  return data;
}

/* ---------------- helpers ---------------- */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 3200);
}

function clearErrors(scope) {
  $$('.field-error', scope).forEach((p) => { p.textContent = ''; });
}

function showErrors(scope, err) {
  clearErrors(scope);
  let shown = false;
  if (err.fields) {
    for (const [field, message] of Object.entries(err.fields)) {
      const slot = $(`.field-error[data-error-for="${field}"]`, scope);
      if (slot && typeof message === 'string') { slot.textContent = message; shown = true; }
    }
  }
  if (!shown) toast(err.message, true);
}

function fillUserOptions(select, { placeholder } = {}) {
  select.innerHTML = (placeholder ? `<option value="">${esc(placeholder)}</option>` : '')
    + state.users.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
}

function relative(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

/* ---------------- rendering ---------------- */

function issueCard(issue) {
  const advance = issue.nextStatus
    ? `<button type="button" class="primary small" data-advance="${esc(issue.id)}">Move to ${esc(issue.nextStatus)}</button>`
    : `<button type="button" class="small ghost" disabled title="CLOSED is a terminal state">Terminal state</button>`;
  return `
    <article class="issue" data-id="${esc(issue.id)}">
      <div class="issue-top">
        <div>
          <h3>${esc(issue.title)}</h3>
          <div class="meta">
            <span class="mono">${esc(issue.id)}</span>
            <span>Assignee: <strong>${esc(issue.assignee?.name ?? 'Unassigned')}</strong></span>
            <span>Created ${esc(relative(issue.createdAt))}</span>
            <span>Updated ${esc(relative(issue.updatedAt))}</span>
          </div>
        </div>
        <span class="badge ${esc(issue.status)}">${esc(issue.status)}</span>
      </div>
      ${issue.description ? `<p class="desc">${esc(issue.description)}</p>` : ''}
      <div class="actions">
        ${advance}
        <button type="button" class="ghost small" data-edit="${esc(issue.id)}">Edit</button>
      </div>
    </article>`;
}

function renderIssues(payload) {
  state.issues = payload.issues;
  const list = $('#issue-list');
  list.innerHTML = payload.issues.length
    ? payload.issues.map(issueCard).join('')
    : `<div class="empty">No issues match the current filters.</div>`;

  const bits = [];
  if (payload.filters.assigneeId) {
    bits.push(`assignee = ${state.users.find((u) => u.id === payload.filters.assigneeId)?.name ?? payload.filters.assigneeId}`);
  }
  if (payload.filters.status) bits.push(`status = ${payload.filters.status}`);
  $('#result-line').textContent = `${payload.count} issue${payload.count === 1 ? '' : 's'}`
    + (bits.length ? ` · filtered by ${bits.join(' and ')}` : ' · no filters');
}

async function renderStats() {
  const stats = await api('/api/stats');
  $('#stats').innerHTML = `<span>Total <b>${stats.total}</b></span>`
    + Object.entries(stats.byStatus).map(([s, n]) => `<span>${esc(s)} <b>${n}</b></span>`).join('');
}

async function refresh() {
  const params = new URLSearchParams();
  const assignee = $('#f-assignee').value;
  const status = $('#f-status').value;
  if (assignee) params.set('assigneeId', assignee);
  if (status) params.set('status', status);
  const query = params.toString();
  const payload = await api(`/api/issues${query ? `?${query}` : ''}`);
  renderIssues(payload);
  await renderStats();
}

/* ---------------- actions ---------------- */

async function createIssue(event) {
  event.preventDefault();
  const form = event.currentTarget;
  clearErrors(form);
  const body = {
    title: $('#c-title').value,
    description: $('#c-description').value,
    assigneeId: $('#c-assignee').value,
  };
  try {
    const { issue } = await api('/api/issues', { method: 'POST', body: JSON.stringify(body) });
    form.reset();
    $('#c-assignee').value = state.users[0]?.id ?? '';
    toast(`Created ${issue.id} as OPEN`);
    await refresh();
  } catch (err) {
    showErrors(form, err);
  }
}

async function advance(id) {
  try {
    const { issue } = await api(`/api/issues/${encodeURIComponent(id)}/advance`, { method: 'POST' });
    toast(`${issue.id} is now ${issue.status}`);
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

function statusOptionsFor(issue) {
  const allowed = [issue.status, ...issue.allowedNextStatuses];
  return state.meta.statuses.map((s) => {
    const ok = allowed.includes(s);
    const label = s === issue.status ? `${s} (current)` : s;
    return `<option value="${esc(s)}"${ok ? '' : ' disabled'}>${esc(label)}${ok ? '' : ' — not allowed'}</option>`;
  }).join('');
}

function openEditor(id) {
  const issue = state.issues.find((i) => i.id === id);
  if (!issue) return;
  state.editing = issue;
  const dialog = $('#edit-dialog');
  clearErrors(dialog);
  $('#edit-id').textContent = issue.id;
  $('#e-title').value = issue.title;
  $('#e-description').value = issue.description;
  fillUserOptions($('#e-assignee'));
  $('#e-assignee').value = issue.assigneeId;
  $('#e-status').innerHTML = statusOptionsFor(issue);
  $('#e-status').value = issue.status;
  $('#e-status-hint').textContent = issue.nextStatus
    ? `From ${issue.status} the only allowed move is ${issue.nextStatus}.`
    : 'CLOSED is terminal — the status can no longer change.';
  dialog.showModal();
}

async function saveEdit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const dialog = $('#edit-dialog');
  clearErrors(dialog);
  const issue = state.editing;
  if (!issue) return;

  const patch = {
    title: $('#e-title').value,
    description: $('#e-description').value,
    assigneeId: $('#e-assignee').value,
    status: $('#e-status').value,
  };
  try {
    const { issue: updated } = await api(`/api/issues/${encodeURIComponent(issue.id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    dialog.close();
    state.editing = null;
    toast(`Saved ${updated.id}`);
    await refresh();
  } catch (err) {
    showErrors(dialog, err);
  }
}

/* ---------------- boot ---------------- */

async function init() {
  const [{ users }, meta] = await Promise.all([api('/api/users'), api('/api/meta')]);
  state.users = users;
  state.meta = meta;

  fillUserOptions($('#c-assignee'));
  fillUserOptions($('#f-assignee'), { placeholder: 'All assignees' });

  $('#create-form').addEventListener('submit', createIssue);
  $('#edit-form').addEventListener('submit', saveEdit);
  $('#edit-cancel').addEventListener('click', () => { $('#edit-dialog').close(); state.editing = null; });
  $('#f-assignee').addEventListener('change', refresh);
  $('#f-status').addEventListener('change', refresh);
  $('#f-clear').addEventListener('click', () => {
    $('#f-assignee').value = '';
    $('#f-status').value = '';
    refresh();
  });
  $('#issue-list').addEventListener('click', (event) => {
    const adv = event.target.closest('[data-advance]');
    if (adv) return advance(adv.dataset.advance);
    const edit = event.target.closest('[data-edit]');
    if (edit) return openEditor(edit.dataset.edit);
  });

  await refresh();
}

init().catch((err) => toast(`Could not load: ${err.message}`, true));
