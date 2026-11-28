const els = {
  kpiTotalEvents: document.getElementById('kpi-total-events'),
  kpiLatestEvent: document.getElementById('kpi-latest-event'),
  kpiStores: document.getElementById('kpi-stores'),
  kpiActiveStores: document.getElementById('kpi-active-stores'),
  kpiDiffs: document.getElementById('kpi-diffs'),
  kpiUnknownActor: document.getElementById('kpi-unknown-actor'),
  storesStrip: document.getElementById('stores-strip'),
  resultsCount: document.getElementById('results-count'),
  filterStore: document.getElementById('filter-store'),
  filterCategory: document.getElementById('filter-category'),
  filterTopic: document.getElementById('filter-topic'),
  filterActor: document.getElementById('filter-actor'),
  filterSearch: document.getElementById('filter-search'),
  resetFiltersBtn: document.getElementById('reset-filters-btn'),
  refreshBtn: document.getElementById('refresh-btn'),
  eventsTbody: document.getElementById('events-tbody'),
  emptyState: document.getElementById('empty-state'),
  detailDialog: document.getElementById('detail-dialog'),
  detailTopic: document.getElementById('detail-topic'),
  detailTitle: document.getElementById('detail-title'),
  detailBody: document.getElementById('detail-body'),
  closeDetailBtn: document.getElementById('close-detail-btn'),
  openConnectBtn: document.getElementById('open-connect-btn'),
  connectDialog: document.getElementById('connect-dialog'),
  closeConnectBtn: document.getElementById('close-connect-btn'),
  cancelConnectBtn: document.getElementById('cancel-connect-btn'),
  connectForm: document.getElementById('connect-form'),
  connectStatus: document.getElementById('connect-status'),
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

async function apiGet(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return res.json();
}

function renderSummary(summary) {
  els.kpiTotalEvents.textContent = summary.totalEvents;
  els.kpiLatestEvent.textContent = `Latest: ${summary.latestEventIst || 'No events yet'}`;
  els.kpiStores.textContent = summary.connectedStores;
  els.kpiActiveStores.textContent = `Active with events: ${summary.activeStoresWithEvents}`;
  els.kpiDiffs.textContent = summary.diffComputedEvents;
  els.kpiUnknownActor.textContent = summary.unknownActorEvents;
}

function renderStores(stores) {
  const selectedBefore = els.filterStore.value;
  els.filterStore.replaceChildren(el('option', '', 'All stores'));
  els.filterStore.firstChild.value = '';

  els.storesStrip.replaceChildren();
  if (!stores.length) {
    els.storesStrip.appendChild(el('p', 'muted-note', 'No stores connected yet.'));
    return;
  }

  for (const store of stores) {
    const opt = el('option', '', `${store.displayName} (${store.shopDomain})`);
    opt.value = store.id;
    els.filterStore.appendChild(opt);

    const card = el('div', 'store-pill-card');
    const info = el('div');
    info.appendChild(el('div', 'store-name', store.displayName));
    info.appendChild(el('div', 'store-domain mono', `${store.shopDomain} · API ${store.apiVersion}`));
    info.appendChild(
      el(
        'div',
        'store-domain',
        store.lastEventAtIst ? `Last event: ${store.lastEventAtIst}` : 'No events recorded yet'
      )
    );

    const right = el('div');
    const badge = el('span', 'badge badge-neutral', `${store.eventCount} events`);
    right.appendChild(badge);
    card.append(info, right);
    els.storesStrip.appendChild(card);
  }

  if (selectedBefore) {
    els.filterStore.value = selectedBefore;
  }
}

function categoryBadgeClass(category) {
  if (category === 'catalog') return 'badge badge-catalog';
  if (category === 'inventory') return 'badge badge-inventory';
  if (category === 'orders') return 'badge badge-orders';
  return 'badge badge-neutral';
}

function renderActivities(payload) {
  const rows = payload.data || [];
  els.resultsCount.textContent = `Showing ${rows.length} of ${payload.pagination.total} events`;
  els.eventsTbody.replaceChildren();
  els.emptyState.hidden = rows.length > 0;

  for (const ev of rows) {
    const tr = el('tr');

    const tdTime = el('td');
    tdTime.appendChild(el('div', '', ev.occurredAtIst));
    tdTime.appendChild(el('div', 'store-domain mono', ev.occurredAtUtc));

    const tdStore = el('td');
    tdStore.appendChild(el('div', '', ev.storeDisplayName));
    tdStore.appendChild(el('div', 'store-domain mono', ev.shopDomain));

    const tdTopic = el('td');
    const topicBadge = el('span', categoryBadgeClass(ev.category), ev.eventTopic);
    tdTopic.appendChild(topicBadge);
    tdTopic.appendChild(el('div', '', ev.summary));

    const tdResource = el('td');
    tdResource.appendChild(el('div', '', ev.resourceTitle || ev.resourceType));
    if (ev.resourceId) {
      tdResource.appendChild(el('div', 'store-domain mono', ev.resourceId));
    }

    const tdActor = el('td');
    const isUnknown = ev.actor.type === 'unknown';
    tdActor.appendChild(
      el(
        'span',
        isUnknown ? 'badge badge-unknown' : 'badge badge-known',
        isUnknown ? 'Unknown / not supplied' : `${ev.actor.type}: ${ev.actor.name}`
      )
    );

    const tdDiff = el('td');
    if (ev.diffStatus === 'computed') {
      tdDiff.appendChild(el('span', 'badge badge-catalog', `${ev.diffCount} field diff(s)`));
    } else if (ev.diffStatus === 'initial_snapshot') {
      tdDiff.appendChild(el('span', 'badge badge-neutral', 'Initial snapshot'));
    } else {
      tdDiff.appendChild(el('span', 'badge badge-neutral', ev.diffStatus));
    }

    const tdAction = el('td', 'col-action');
    const btn = el('button', 'btn btn-secondary', 'View');
    btn.type = 'button';
    btn.addEventListener('click', () => openEventDetail(ev.id));
    tdAction.appendChild(btn);

    tr.append(tdTime, tdStore, tdTopic, tdResource, tdActor, tdDiff, tdAction);
    els.eventsTbody.appendChild(tr);
  }
}

function makeKvCard(label, value, isMono = false) {
  const card = el('div', 'detail-kv');
  card.appendChild(el('div', 'detail-kv-label', label));
  card.appendChild(el('div', isMono ? 'detail-kv-val mono' : 'detail-kv-val', value ?? '-'));
  return card;
}

async function openEventDetail(eventId) {
  els.detailBody.replaceChildren(el('p', 'muted-note', 'Loading event detail...'));
  els.detailDialog.showModal();

  try {
    const { data: ev } = await apiGet(`/api/activities/${encodeURIComponent(eventId)}`);
    els.detailTopic.textContent = `${ev.eventTopic} · ${ev.shopDomain}`;
    els.detailTitle.textContent = ev.resourceTitle || ev.summary;

    const grid = el('div', 'detail-meta-grid');
    grid.append(
      makeKvCard('Occurred (IST)', ev.occurredAtIst),
      makeKvCard('Occurred (UTC)', ev.occurredAtUtc, true),
      makeKvCard('Received (IST)', ev.receivedAtIst),
      makeKvCard('Resource', `${ev.resourceType}: ${ev.resourceId || 'n/a'}`, true),
      makeKvCard('Actor Attribution', `${ev.actor.name} (${ev.actor.confidence})`),
      makeKvCard('Webhook ID', ev.webhookId || 'Not supplied', true)
    );

    const actorNote = el('div', 'detail-kv');
    actorNote.appendChild(el('div', 'detail-kv-label', 'Actor Attribution Explanation'));
    actorNote.appendChild(el('div', 'detail-kv-val', ev.actor.note || '-'));

    const diffSection = el('div');
    diffSection.appendChild(el('h3', '', 'Before / After Snapshot Diff'));
    if (Array.isArray(ev.diffs) && ev.diffs.length > 0) {
      const table = el('table', 'diff-table');
      const thead = el('thead');
      const hr = el('tr');
      hr.append(el('th', '', 'Field'), el('th', '', 'Before'), el('th', '', 'After'));
      thead.appendChild(hr);
      const tbody = el('tbody');
      for (const d of ev.diffs) {
        const r = el('tr');
        r.appendChild(el('td', 'mono', d.field));
        r.appendChild(el('td', 'diff-before mono', JSON.stringify(d.before)));
        r.appendChild(el('td', 'diff-after mono', JSON.stringify(d.after)));
        tbody.appendChild(r);
      }
      table.append(thead, tbody);
      diffSection.appendChild(table);
    } else {
      diffSection.appendChild(
        el(
          'p',
          'muted-note',
          ev.diffStatus === 'initial_snapshot'
            ? 'First observed snapshot for this resource — subsequent updates will compute field-level Before/After diffs.'
            : 'No field-level snapshot changes recorded.'
        )
      );
    }

    const rawSection = el('details');
    rawSection.appendChild(el('summary', '', 'Inspect Sanitized Raw Webhook Payload'));
    const pre = el('pre', 'json-view', JSON.stringify(ev.rawPayload, null, 2));
    rawSection.appendChild(pre);

    els.detailBody.replaceChildren(grid, actorNote, diffSection, rawSection);
  } catch (err) {
    els.detailBody.replaceChildren(el('p', 'muted-note', `Failed to load event: ${err.message}`));
  }
}

async function loadActivities() {
  const params = new URLSearchParams();
  if (els.filterStore.value) params.set('storeId', els.filterStore.value);
  if (els.filterCategory.value) params.set('category', els.filterCategory.value);
  if (els.filterTopic.value) params.set('topic', els.filterTopic.value);
  if (els.filterActor.value) params.set('actorType', els.filterActor.value);
  if (els.filterSearch.value.trim()) params.set('search', els.filterSearch.value.trim());

  const payload = await apiGet(`/api/activities?${params.toString()}`);
  renderActivities(payload);
}

async function refreshAll() {
  const [summaryRes, storesRes] = await Promise.all([
    apiGet('/api/activities/summary'),
    apiGet('/api/stores'),
  ]);
  renderSummary(summaryRes.data);
  renderStores(storesRes.data);
  await loadActivities();
}

let searchTimer = null;
els.filterSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadActivities(), 200);
});

for (const sel of [els.filterStore, els.filterCategory, els.filterTopic, els.filterActor]) {
  sel.addEventListener('change', () => loadActivities());
}

els.resetFiltersBtn.addEventListener('click', () => {
  els.filterStore.value = '';
  els.filterCategory.value = '';
  els.filterTopic.value = '';
  els.filterActor.value = '';
  els.filterSearch.value = '';
  loadActivities();
});

els.refreshBtn.addEventListener('click', () => refreshAll());
els.closeDetailBtn.addEventListener('click', () => els.detailDialog.close());

els.openConnectBtn.addEventListener('click', () => {
  els.connectStatus.hidden = true;
  els.connectForm.reset();
  els.connectDialog.showModal();
});
els.closeConnectBtn.addEventListener('click', () => els.connectDialog.close());
els.cancelConnectBtn.addEventListener('click', () => els.connectDialog.close());

els.connectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(els.connectForm);
  const body = Object.fromEntries(formData.entries());

  try {
    const res = await fetch('/api/stores/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      els.connectStatus.textContent = data?.error?.message || 'Failed to save store';
      els.connectStatus.hidden = false;
      return;
    }
    els.connectDialog.close();
    await refreshAll();
  } catch (err) {
    els.connectStatus.textContent = err.message;
    els.connectStatus.hidden = false;
  }
});

refreshAll().catch((err) => {
  els.resultsCount.textContent = `Error: ${err.message}`;
});

