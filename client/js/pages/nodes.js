import { api } from '../api.js';
import { CONFIG, WS_EVENTS } from '../config.js';
import {
  realtime,
  initThemeToggle,
  bindLiveBadge,
  bindPollerHeaderIndicators,
  formatUtcTime,
  formatRelativeTime,
} from '../realtime.js';

const STATUS_STYLES = {
  ONLINE: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-success-container dark:bg-dark-success-container text-light-on-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-success dark:bg-dark-success',
  },
  DEGRADED: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container border border-light-outline-variant dark:border-dark-outline-variant',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning',
  },
  OFFLINE: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container border border-light-outline-variant dark:border-dark-outline-variant',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error',
  },
};

let cachedNodes = [];
let cachedPoller = null;

function applyStatusBadge(badgeEl, dotEl, textEl, status) {
  const style = STATUS_STYLES[status] || STATUS_STYLES.OFFLINE;
  if (badgeEl) badgeEl.className = style.badge;
  if (dotEl) dotEl.className = style.dot;
  if (textEl) textEl.textContent = status || 'OFFLINE';
}

function renderSensorColumn(prefix, node) {
  const idEl = document.getElementById(`${prefix}-id`);
  const locEl = document.getElementById(`${prefix}-location`);
  const sensorsEl = document.getElementById(`${prefix}-sensors`);
  const badgeEl = document.getElementById(`${prefix}-conn-badge`);
  const dotEl = document.getElementById(`${prefix}-conn-dot`);
  const textEl = document.getElementById(`${prefix}-conn-text`);
  const tsEl = document.getElementById(`${prefix}-timestamp`);
  const pktEl = document.getElementById(`${prefix}-packets`);
  const tdsEl = document.getElementById(`${prefix}-tds`);
  const turbEl = document.getElementById(`${prefix}-turbidity`);
  const tempEl = document.getElementById(`${prefix}-temp`);
  const rawAdcEl = document.getElementById(`${prefix}-raw-adc`);

  if (!node) return;

  if (idEl) idEl.textContent = `${node.id} · ${node.hardware_type}`;
  if (locEl) locEl.textContent = node.location;
  if (sensorsEl) sensorsEl.textContent = node.sensors_attached;
  applyStatusBadge(badgeEl, dotEl, textEl, node.status);

  if (tsEl) {
    tsEl.textContent = node.last_seen_at
      ? `${formatUtcTime(node.last_seen_at)} (${formatRelativeTime(node.last_seen_at)})`
      : '— (No packet received)';
  }

  const stats = node.packet_stats || {
    received: node.packets_received || 0,
    dropped: node.packets_dropped || 0,
    duplicates: node.duplicate_packets || 0,
    delivery_ratio_pct: 0,
  };
  if (pktEl) {
    pktEl.textContent = `Rx ${stats.received} · Drop ${stats.dropped} · Dup ${stats.duplicates} (${stats.delivery_ratio_pct}%)`;
  }

  const reading = node.latest_reading;
  const mutedClass =
    'font-mono text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums';
  const activeClass =
    prefix === 'n1'
      ? 'font-mono text-title-md text-light-primary dark:text-dark-primary tabular-nums'
      : 'font-mono text-title-md text-light-tertiary dark:text-dark-tertiary tabular-nums';
  const tempClass =
    'font-mono text-title-md text-light-on-surface dark:text-dark-on-surface tabular-nums';

  if (!reading || node.status === 'OFFLINE') {
    if (tdsEl) {
      tdsEl.textContent = '— ppm';
      tdsEl.className = mutedClass;
    }
    if (turbEl) {
      turbEl.textContent = '— NTU';
      turbEl.className = mutedClass;
    }
    if (tempEl) {
      tempEl.textContent = '— °C';
      tempEl.className = mutedClass;
    }
    if (rawAdcEl) {
      rawAdcEl.textContent = 'TDS: — | Turb: —';
    }
    return;
  }

  if (tdsEl) {
    tdsEl.textContent = `${Number(reading.tds_ppm).toFixed(1)} ppm`;
    tdsEl.className = activeClass;
  }
  if (turbEl) {
    turbEl.textContent = `${Number(reading.turbidity_ntu).toFixed(2)} NTU`;
    turbEl.className =
      reading.quality_status === 'CRITICAL'
        ? 'font-mono text-title-md text-light-error dark:text-dark-error tabular-nums'
        : reading.quality_status === 'WARNING'
          ? 'font-mono text-title-md text-light-warning dark:text-dark-warning tabular-nums'
          : activeClass;
  }
  if (tempEl) {
    tempEl.textContent = `${Number(reading.temperature_c).toFixed(1)} °C`;
    tempEl.className = tempClass;
  }
  if (rawAdcEl) {
    const rawTds =
      reading.raw_tds_adc !== null && reading.raw_tds_adc !== undefined
        ? String(reading.raw_tds_adc)
        : '—';
    const rawTurb =
      reading.raw_turb_adc !== null && reading.raw_turb_adc !== undefined
        ? String(reading.raw_turb_adc)
        : '—';
    rawAdcEl.textContent = `TDS: ${rawTds} | Turb: ${rawTurb}`;
  }
}

function renderPollerRow(prefix, ep, cloudDisabled = false) {
  const el = document.getElementById(`${prefix}-poll-endpoint`);
  if (!el || !ep) return;
  const hostPath = ep.targetUrl.replace(/^https?:\/\//, '');
  if (cloudDisabled) {
    el.textContent = `${hostPath} · Local LAN only (disabled on cloud)`;
    el.className = 'font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums';
  } else if (ep.isReachable) {
    el.textContent = `${hostPath} · Reachable (${ep.totalPollsSucceeded} polls)`;
    el.className = 'font-mono text-mono-sm text-light-success dark:text-dark-success tabular-nums';
  } else if (ep.lastFetchAt) {
    el.textContent = `${hostPath} · Unreachable (${ep.lastError || 'error'})`;
    el.className = 'font-mono text-mono-sm text-light-error dark:text-dark-error tabular-nums';
  } else {
    el.textContent = `${hostPath} · Waiting`;
    el.className = 'font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums';
  }
}

function renderNodes(nodes, poller = cachedPoller) {
  cachedNodes = nodes;
  cachedPoller = poller;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const n1 = byId.get('NODE_1');
  const n2 = byId.get('NODE_2');
  const gw = byId.get('NODE_3');

  const rxBadge = document.getElementById('rx-status-badge');
  const rxDot = document.getElementById('rx-status-dot');
  const rxText = document.getElementById('rx-status-text');
  const rxUnitName = document.getElementById('rx-unit-name');
  const rxUnitSub = document.getElementById('rx-unit-sub');
  const rxSummary = document.getElementById('rx-summary-value');
  const rxSub = document.getElementById('rx-summary-sub');
  const rxRssi = document.getElementById('rx-rssi-value');
  const rxPkt = document.getElementById('rx-packet-value');
  const rxPktSub = document.getElementById('rx-packet-sub');

  const sensorNodes = [n1, n2].filter(Boolean);
  const onlineSensors = sensorNodes.filter((n) => n.status === 'ONLINE').length;

  const ep1 = poller?.endpoints?.NODE_1 || null;
  const ep2 = poller?.endpoints?.NODE_2 || null;
  const reachableEndpoints = [ep1, ep2].filter((e) => e && e.isReachable).length;

  if (poller && poller.running && (!gw || gw.status === 'OFFLINE')) {
    const pollerState =
      reachableEndpoints === 2 ? 'ONLINE' : reachableEndpoints === 1 ? 'DEGRADED' : 'OFFLINE';
    applyStatusBadge(rxBadge, rxDot, rxText, pollerState);
    if (rxText) {
      rxText.textContent =
        reachableEndpoints === 2
          ? 'HTTP Poller Online'
          : reachableEndpoints === 1
            ? 'Partial Polling'
            : 'Poller Waiting';
    }
    if (rxUnitName) rxUnitName.textContent = 'Direct HTTP Poller (3s)';
    if (rxUnitSub) {
      const h1 = ep1?.targetUrl ? ep1.targetUrl.replace(/^https?:\/\//, '') : '10.247.199.12/api/readings';
      const h2 = ep2?.targetUrl ? ep2.targetUrl.replace(/^https?:\/\//, '') : '10.247.199.132/api/readings';
      rxUnitSub.textContent = `${h1} (NODE_1) · ${h2} (NODE_2)`;
    }
    if (rxSummary) rxSummary.textContent = `${onlineSensors} of ${sensorNodes.length} sensor nodes online`;
    const latestSuccess = [ep1?.lastSuccessAt, ep2?.lastSuccessAt].filter(Boolean).sort().pop();
    if (rxSub) {
      rxSub.textContent = latestSuccess
        ? `Last poll: ${formatRelativeTime(latestSuccess)} (${formatUtcTime(latestSuccess)})`
        : 'Waiting for first HTTP response';
    }
    if (rxPkt) {
      const totalPolls = (ep1?.totalPollsSucceeded || 0) + (ep2?.totalPollsSucceeded || 0);
      rxPkt.textContent = `${totalPolls} polls ingested`;
    }
  } else if (gw) {
    applyStatusBadge(rxBadge, rxDot, rxText, gw.status);
    if (rxUnitName) rxUnitName.textContent = `${gw.id} · ${gw.hardware_type}`;
    if (rxUnitSub) rxUnitSub.textContent = `${gw.location} · ${gw.sensors_attached}`;
    if (rxSummary) rxSummary.textContent = `${onlineSensors} of ${sensorNodes.length} sensor nodes online`;
    if (rxSub) {
      rxSub.textContent = gw.last_seen_at
        ? `Last heartbeat: ${formatRelativeTime(gw.last_seen_at)} (${formatUtcTime(gw.last_seen_at)})`
        : 'Last heartbeat: Waiting for gateway frame';
    }
    if (rxPkt) {
      rxPkt.textContent = `${gw.packets_received} forwarded`;
    }
  }

  const cloudDisabled = Boolean(poller && poller.cloudDisabled);
  renderPollerRow('n1', ep1, cloudDisabled);
  renderPollerRow('n2', ep2, cloudDisabled);

  const totalDrops = sensorNodes.reduce((sum, n) => sum + (n.packets_dropped || 0), 0);
  const totalDups = sensorNodes.reduce((sum, n) => sum + (n.duplicate_packets || 0), 0);
  if (rxPktSub) {
    rxPktSub.textContent = `Dropped: ${totalDrops} · Duplicates: ${totalDups}`;
  }

  const r1 = n1 && n1.rssi_dbm !== null && n1.rssi_dbm !== undefined ? `${n1.rssi_dbm} dBm` : '—';
  const r2 = n2 && n2.rssi_dbm !== null && n2.rssi_dbm !== undefined ? `${n2.rssi_dbm} dBm` : '—';
  if (rxRssi) {
    rxRssi.textContent = `NODE_1: ${r1} · NODE_2: ${r2}`;
  }

  renderSensorColumn('n1', n1);
  renderSensorColumn('n2', n2);

  const emptyPanel = document.getElementById('empty-state-panel');
  const emptyTitle = document.getElementById('empty-state-title');
  const emptyDesc = document.getElementById('empty-state-desc');
  const inactiveSensors = sensorNodes.filter((n) => n.status !== 'ONLINE');

  if (emptyPanel) {
    if (inactiveSensors.length > 0) {
      emptyPanel.classList.remove('hidden');
      const names = inactiveSensors.map((n) => `${n.id} (${n.status})`).join(', ');
      if (emptyTitle) emptyTitle.textContent = `Sensor Link Attention — ${names}`;
      if (emptyDesc) {
        emptyDesc.textContent =
          'No recent heartbeat packet has arrived from the listed ESP8266 station(s). Offline readouts display as unavailable (—) until telemetry resumes.';
      }
    } else {
      emptyPanel.classList.add('hidden');
    }
  }
}

async function fetchNodes() {
  try {
    const [data, poller] = await Promise.all([
      api.getNodes(),
      api.getPollerStatus().catch(() => null),
    ]);
    renderNodes(data.nodes || [], poller);
  } catch (_err) {}
}

function initNodesPage() {
  initThemeToggle();
  bindLiveBadge();
  bindPollerHeaderIndicators(() => api.getPollerStatus());

  const refreshBtn = document.getElementById('nodes-refresh-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => fetchNodes());
  }

  let pending = null;
  function scheduleFetch() {
    if (pending) return;
    pending = window.setTimeout(() => {
      pending = null;
      fetchNodes();
    }, 200);
  }

  window.addEventListener(WS_EVENTS.TELEMETRY_UPDATE, scheduleFetch);
  window.addEventListener(WS_EVENTS.NODE_STATUS_CHANGE, scheduleFetch);

  window.setInterval(() => {
    if (cachedNodes.length > 0) {
      renderNodes(cachedNodes);
    }
  }, CONFIG.HEARTBEAT_TICK_MS);

  realtime.connect();
  fetchNodes();
}

initNodesPage();
