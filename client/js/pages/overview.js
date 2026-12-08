import { api } from '../api.js';
import { WS_EVENTS } from '../config.js';
import {
  realtime,
  initThemeToggle,
  bindLiveBadge,
  bindPollerHeaderIndicators,
  formatUtcTime,
  formatShortTime,
  formatRelativeTime,
  escapeHtml,
} from '../realtime.js';

const BADGE_VARIANTS = {
  NORMAL: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-success-container dark:bg-dark-success-container text-light-on-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-success dark:bg-dark-success',
    label: 'Within Limits',
  },
  WARNING: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning',
    label: 'Warning',
  },
  CRITICAL: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error',
    label: 'Critical',
  },
  NO_DATA: {
    badge:
      'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant shrink-0',
    dot: 'w-1.5 h-1.5 rounded-full bg-light-secondary dark:bg-dark-secondary',
    label: 'Waiting',
  },
};

const PARAM_CONFIG = {
  turbidity: {
    key: 'turbidity_ntu',
    unit: 'NTU',
    defaultMax: 2.0,
    defaultMin: 0,
    decimals: 2,
  },
  tds: {
    key: 'tds_ppm',
    unit: 'ppm',
    defaultMax: 550,
    defaultMin: 0,
    decimals: 0,
  },
  temp: {
    key: 'temperature_c',
    unit: '°C',
    defaultMax: 35,
    defaultMin: 10,
    decimals: 1,
  },
};

let activeParam = 'turbidity';
let cachedThresholds = {};
let cachedSeries = { NODE_1: [], NODE_2: [] };
let lastOverview = null;

function applyBadge(badgeEl, dotEl, textEl, status, customLabel) {
  const variant = BADGE_VARIANTS[status] || BADGE_VARIANTS.NO_DATA;
  if (badgeEl) badgeEl.className = variant.badge;
  if (dotEl) dotEl.className = variant.dot;
  if (textEl) textEl.textContent = customLabel || variant.label;
}

function setMetricTone(el, value, threshold, baseClass) {
  if (!el) return;
  if (value === null || value === undefined || !threshold) {
    el.className = baseClass;
    return;
  }
  if (value > threshold.max_warning) {
    el.className =
      'font-mono text-headline-lg text-light-error dark:text-dark-error tabular-nums';
  } else if (value > threshold.max_normal || value < threshold.min_normal) {
    el.className =
      'font-mono text-headline-lg text-light-warning dark:text-dark-warning tabular-nums';
  } else {
    el.className = baseClass;
  }
}

function renderNodeCard(prefix, node, reading) {
  const metaEl = document.getElementById(`${prefix}-meta`);
  const locEl = document.getElementById(`${prefix}-location`);
  const badgeEl = document.getElementById(`${prefix}-badge`);
  const dotEl = document.getElementById(`${prefix}-badge-dot`);
  const textEl = document.getElementById(`${prefix}-badge-text`);
  const tdsEl = document.getElementById(`${prefix}-tds`);
  const tdsLimitEl = document.getElementById(`${prefix}-tds-limit`);
  const turbEl = document.getElementById(`${prefix}-turbidity`);
  const turbLimitEl = document.getElementById(`${prefix}-turbidity-limit`);
  const tempEl = document.getElementById(`${prefix}-temp`);
  const footerLeft = document.getElementById(`${prefix}-footer-left`);
  const footerRight = document.getElementById(`${prefix}-footer-right`);

  const tdsT = cachedThresholds.tds_ppm;
  const turbT = cachedThresholds.turbidity_ntu;
  const tempT = cachedThresholds.temperature_c;

  if (node) {
    if (metaEl) metaEl.textContent = `${node.id} · ${node.hardware_type} · ${node.status}`;
    if (locEl) locEl.textContent = node.location;
  }

  if (tdsLimitEl && tdsT) {
    tdsLimitEl.textContent = `Normal ${tdsT.min_normal}–${tdsT.max_normal} ppm`;
  }
  if (turbLimitEl && turbT) {
    turbLimitEl.textContent = `Normal ≤ ${turbT.max_normal} NTU`;
  }

  const primaryClass =
    prefix === 'node1'
      ? 'font-mono text-headline-lg text-light-primary dark:text-dark-primary tabular-nums'
      : 'font-mono text-headline-lg text-light-tertiary dark:text-dark-tertiary tabular-nums';
  const tempBaseClass =
    'font-mono text-headline-lg text-light-on-surface dark:text-dark-on-surface tabular-nums';

  if (!reading) {
    applyBadge(badgeEl, dotEl, textEl, 'NO_DATA', 'Waiting');
    if (tdsEl) {
      tdsEl.textContent = '—';
      tdsEl.className = primaryClass;
    }
    if (turbEl) {
      turbEl.textContent = '—';
      turbEl.className = primaryClass;
    }
    if (tempEl) {
      tempEl.textContent = '—';
      tempEl.className = tempBaseClass;
    }
    if (footerLeft) footerLeft.textContent = 'Waiting for telemetry packet';
    if (footerRight) footerRight.textContent = '—';
    return;
  }

  applyBadge(badgeEl, dotEl, textEl, reading.quality_status);
  if (tdsEl) {
    tdsEl.textContent = Number(reading.tds_ppm).toFixed(1);
    setMetricTone(tdsEl, reading.tds_ppm, tdsT, primaryClass);
  }
  if (turbEl) {
    turbEl.textContent = Number(reading.turbidity_ntu).toFixed(2);
    setMetricTone(turbEl, reading.turbidity_ntu, turbT, primaryClass);
  }
  if (tempEl) {
    tempEl.textContent = Number(reading.temperature_c).toFixed(1);
    setMetricTone(tempEl, reading.temperature_c, tempT, tempBaseClass);
  }

  const rssiText =
    reading.rssi_dbm !== null && reading.rssi_dbm !== undefined
      ? `RSSI: ${reading.rssi_dbm} dBm`
      : 'RSSI: —';
  const sourceTag = reading.is_simulated ? 'Sim' : 'HW';
  if (footerLeft) {
    footerLeft.textContent = `${rssiText} · Seq #${reading.sequence_id} (${sourceTag})`;
  }
  if (footerRight) {
    footerRight.textContent = formatUtcTime(reading.recorded_at);
  }
}

function renderOverview(data, poller = null) {
  lastOverview = data;
  cachedThresholds = {};
  (data.thresholds || []).forEach((t) => {
    cachedThresholds[t.parameter] = t;
  });

  const nodesById = new Map((data.nodes || []).map((n) => [n.id, n]));
  const node1 = nodesById.get('NODE_1');
  const node2 = nodesById.get('NODE_2');
  const gateway = nodesById.get('NODE_3');

  const nodesCountEl = document.getElementById('summary-nodes-count');
  if (nodesCountEl) {
    nodesCountEl.textContent = `${data.online_node_count} / ${data.total_node_count} Online`;
  }

  const rxDot = document.getElementById('summary-rx-dot');
  const rxStatus = document.getElementById('summary-rx-status');
  const gwStatus = gateway ? gateway.status : 'OFFLINE';
  const ep1 = poller?.endpoints?.NODE_1;
  const ep2 = poller?.endpoints?.NODE_2;
  const reachableCount = [ep1, ep2].filter((e) => e && e.isReachable).length;

  if (poller && poller.running && gwStatus === 'OFFLINE') {
    if (rxStatus) rxStatus.textContent = `HTTP Poller · ${reachableCount}/2 Reachable`;
    if (rxDot) {
      if (reachableCount === 2) {
        rxDot.className = 'w-2 h-2 rounded-full bg-light-success dark:bg-dark-success shrink-0';
      } else if (reachableCount === 1) {
        rxDot.className = 'w-2 h-2 rounded-full bg-light-warning dark:bg-dark-warning shrink-0';
      } else {
        rxDot.className = 'w-2 h-2 rounded-full bg-light-error dark:bg-dark-error shrink-0';
      }
    }
  } else {
    if (rxStatus) rxStatus.textContent = `NODE_3 · ${gwStatus}`;
    if (rxDot) {
      if (gwStatus === 'ONLINE') {
        rxDot.className = 'w-2 h-2 rounded-full bg-light-success dark:bg-dark-success shrink-0';
      } else if (gwStatus === 'DEGRADED') {
        rxDot.className = 'w-2 h-2 rounded-full bg-light-warning dark:bg-dark-warning shrink-0';
      } else {
        rxDot.className = 'w-2 h-2 rounded-full bg-light-error dark:bg-dark-error shrink-0';
      }
    }
  }

  const r1 = data.latest_readings?.NODE_1 || null;
  const r2 = data.latest_readings?.NODE_2 || null;
  const latestReadings = [r1, r2].filter(Boolean);
  latestReadings.sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at));
  const newest = latestReadings[0] || null;

  const lastTimeEl = document.getElementById('summary-last-time');
  const lastSubEl = document.getElementById('summary-last-sub');
  if (newest) {
    if (lastTimeEl) lastTimeEl.textContent = formatUtcTime(newest.recorded_at);
    if (lastSubEl) {
      lastSubEl.textContent = `${formatRelativeTime(newest.recorded_at)} · ${newest.node_id}`;
    }
  } else {
    if (lastTimeEl) lastTimeEl.textContent = '—';
    if (lastSubEl) lastSubEl.textContent = 'Waiting for telemetry';
  }

  const qBadge = document.getElementById('summary-quality-badge');
  const qDot = document.getElementById('summary-quality-dot');
  const qText = document.getElementById('summary-quality-text');
  const alertCountEl = document.getElementById('summary-alert-count');
  const statusLabelMap = {
    NORMAL: 'Normal',
    WARNING: 'Warning',
    CRITICAL: 'Critical',
    NO_DATA: 'Awaiting Data',
  };
  applyBadge(
    qBadge,
    qDot,
    qText,
    data.overall_water_status,
    statusLabelMap[data.overall_water_status] || 'Awaiting Data'
  );
  if (alertCountEl) {
    const count = data.active_unacknowledged_alert_count || 0;
    alertCountEl.textContent = `${count} active ${count === 1 ? 'alert' : 'alerts'}`;
  }

  const subtitleEl = document.getElementById('sampling-subtitle');
  if (subtitleEl) {
    if (data.comparative_delta) {
      const d = data.comparative_delta;
      const sign = (v) => (v > 0 ? `+${v}` : `${v}`);
      subtitleEl.textContent = `Delta (N2 − N1): ${sign(d.tds_ppm)} ppm · ${sign(d.turbidity_ntu)} NTU · ${sign(d.temperature_c)} °C`;
    } else if (newest) {
      subtitleEl.textContent = 'Live telemetry active · awaiting second node for delta';
    } else {
      subtitleEl.textContent = 'Waiting for live telemetry from ESP8266 nodes';
    }
  }

  renderNodeCard('node1', node1, r1);
  renderNodeCard('node2', node2, r2);
  renderEventsTable(data.recent_system_events || [], data.active_unacknowledged_alert_count || 0);
}

function renderEventsTable(events, activeAlertCount) {
  const countEl = document.getElementById('overview-events-count');
  const tbody = document.getElementById('overview-events-tbody');
  const footerEl = document.getElementById('overview-events-footer');

  if (countEl) {
    countEl.textContent = `${events.length} ${events.length === 1 ? 'entry' : 'entries'}`;
  }
  if (footerEl) {
    footerEl.textContent =
      activeAlertCount > 0
        ? `${activeAlertCount} unacknowledged alert${activeAlertCount === 1 ? '' : 's'}`
        : 'No active unacknowledged alerts';
  }
  if (!tbody) return;

  if (!events.length) {
    tbody.innerHTML =
      '<tr><td colspan="3" class="px-gutter-md py-gutter-lg text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Waiting for telemetry and system events...</td></tr>';
    return;
  }

  tbody.innerHTML = events
    .slice(0, 6)
    .map((ev) => {
      const nodeLabel = ev.source_node_id || 'SYS';
      const tone =
        ev.event_type.includes('GAP') || ev.event_type.includes('DUPLICATE')
          ? 'text-light-warning dark:text-dark-warning'
          : 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
      return `
        <tr class="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors duration-state-change">
          <td class="px-gutter-md py-gutter-md align-top whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">${escapeHtml(formatShortTime(ev.created_at))}</span>
          </td>
          <td class="px-gutter-md py-gutter-md align-top whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-primary dark:text-dark-primary">${escapeHtml(nodeLabel)}</span>
          </td>
          <td class="px-gutter-md py-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <span class="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">${escapeHtml(ev.event_type)}</span>
              <span class="font-body text-body-sm ${tone}">${escapeHtml(ev.details)}</span>
            </div>
          </td>
        </tr>`;
    })
    .join('');
}

function buildPolylinePoints(series, key, minVal, maxVal, xStart, xEnd, yTop, yBottom) {
  if (!series.length) return '';
  const span = Math.max(maxVal - minVal, 0.001);
  if (series.length === 1) {
    const val = series[0][key];
    const ratio = Math.max(0, Math.min(1, (val - minVal) / span));
    const y = yBottom - ratio * (yBottom - yTop);
    return `${xStart},${y.toFixed(1)} ${xEnd},${y.toFixed(1)}`;
  }
  return series
    .map((pt, idx) => {
      const x = xStart + (idx / (series.length - 1)) * (xEnd - xStart);
      const val = pt[key];
      const ratio = Math.max(0, Math.min(1, (val - minVal) / span));
      const y = yBottom - ratio * (yBottom - yTop);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function renderTrendChart() {
  const cfg = PARAM_CONFIG[activeParam] || PARAM_CONFIG.turbidity;
  const threshold = cachedThresholds[cfg.key];
  const s1 = cachedSeries.NODE_1 || [];
  const s2 = cachedSeries.NODE_2 || [];
  const allPoints = [...s1, ...s2];

  const thresholdLabel = document.getElementById('threshold-label');
  const thresholdLine = document.getElementById('threshold-line');
  const yMaxEl = document.getElementById('y-max');
  const yMidEl = document.getElementById('y-mid');
  const yMinEl = document.getElementById('y-min');
  const line1 = document.getElementById('series-node1');
  const line2 = document.getElementById('series-node2');
  const emptyText = document.getElementById('trend-empty-text');

  const warnVal = threshold ? threshold.max_normal : cfg.defaultMax / 2;
  const dataValues = allPoints.map((p) => p[cfg.key]).filter((v) => typeof v === 'number');
  const minVal = Math.min(cfg.defaultMin, ...dataValues);
  const maxVal = Math.max(cfg.defaultMax, warnVal * 1.25, ...dataValues);

  const yTop = 24;
  const yBottom = 174;
  const span = Math.max(maxVal - minVal, 0.001);
  const threshRatio = Math.max(0, Math.min(1, (warnVal - minVal) / span));
  const threshY = yBottom - threshRatio * (yBottom - yTop);

  if (thresholdLabel) {
    thresholdLabel.textContent = `Normal Limit: ${warnVal} ${cfg.unit}`;
  }
  if (thresholdLine) {
    thresholdLine.setAttribute('y1', threshY.toFixed(1));
    thresholdLine.setAttribute('y2', threshY.toFixed(1));
  }
  if (yMaxEl) yMaxEl.textContent = maxVal.toFixed(cfg.decimals);
  if (yMidEl) {
    yMidEl.textContent = warnVal.toFixed(cfg.decimals);
    yMidEl.setAttribute('y', (threshY + 4).toFixed(1));
  }
  if (yMinEl) yMinEl.textContent = minVal.toFixed(cfg.decimals);

  const ticks = [0, 1, 2, 3, 4].map((i) => document.getElementById(`overview-x-${i}`));
  const referenceSeries = s1.length >= s2.length ? s1 : s2;
  if (referenceSeries.length > 0) {
    ticks.forEach((el, idx) => {
      if (!el) return;
      const sampleIdx = Math.min(
        referenceSeries.length - 1,
        Math.round((idx / 4) * (referenceSeries.length - 1))
      );
      el.textContent = formatShortTime(referenceSeries[sampleIdx].bucket_start);
    });
  } else {
    ticks.forEach((el) => {
      if (el) el.textContent = '—';
    });
  }

  if (line1) {
    line1.setAttribute(
      'points',
      buildPolylinePoints(s1, cfg.key, minVal, maxVal, 44, 624, yTop, yBottom)
    );
  }
  if (line2) {
    line2.setAttribute(
      'points',
      buildPolylinePoints(s2, cfg.key, minVal, maxVal, 44, 624, yTop, yBottom)
    );
  }
  if (emptyText) {
    emptyText.style.display = allPoints.length > 0 ? 'none' : 'block';
  }
}

let lastPoller = null;

async function refreshAll() {
  try {
    const [overview, analytics, poller] = await Promise.all([
      api.getOverview(),
      api.getAnalytics({ range: '24h' }),
      api.getPollerStatus().catch(() => null),
    ]);
    lastPoller = poller;
    renderOverview(overview, poller);
    cachedSeries = {
      NODE_1: analytics.nodes?.NODE_1?.series || [],
      NODE_2: analytics.nodes?.NODE_2?.series || [],
    };
    renderTrendChart();
  } catch (_err) {}
}

function bindTabs() {
  const tabs = document.querySelectorAll('.param-tab');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const key = tab.getAttribute('data-param');
      if (!PARAM_CONFIG[key]) return;
      activeParam = key;
      tabs.forEach((t) => {
        t.setAttribute('aria-selected', 'false');
        t.classList.remove(
          'bg-light-surface-container-lowest',
          'dark:bg-dark-surface-container-high',
          'text-light-primary',
          'dark:text-dark-primary',
          'border',
          'border-light-outline-variant',
          'dark:border-dark-outline-variant'
        );
        t.classList.add('text-light-on-surface-variant', 'dark:text-dark-on-surface-variant');
      });
      tab.setAttribute('aria-selected', 'true');
      tab.classList.add(
        'bg-light-surface-container-lowest',
        'dark:bg-dark-surface-container-high',
        'text-light-primary',
        'dark:text-dark-primary',
        'border',
        'border-light-outline-variant',
        'dark:border-dark-outline-variant'
      );
      tab.classList.remove('text-light-on-surface-variant', 'dark:text-dark-on-surface-variant');
      renderTrendChart();
    });
  });
}

function initOverviewPage() {
  initThemeToggle();
  bindLiveBadge();
  bindPollerHeaderIndicators(() => api.getPollerStatus());
  bindTabs();

  const exportBtn = document.getElementById('overview-export-btn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      window.location.href = api.getAnalyticsExportUrl({ range: '24h' });
    });
  }

  let refreshPending = null;
  function scheduleRefresh() {
    if (refreshPending) return;
    refreshPending = window.setTimeout(() => {
      refreshPending = null;
      refreshAll();
    }, 250);
  }

  [
    WS_EVENTS.TELEMETRY_UPDATE,
    WS_EVENTS.NODE_STATUS_CHANGE,
    WS_EVENTS.ALERT_CREATED,
    WS_EVENTS.ALERT_ACKNOWLEDGED,
    WS_EVENTS.THRESHOLDS_UPDATED,
  ].forEach((evName) => {
    window.addEventListener(evName, scheduleRefresh);
  });

  window.setInterval(() => {
    if (lastOverview) renderOverview(lastOverview, lastPoller);
  }, 5000);

  realtime.connect();
  refreshAll();
}

initOverviewPage();
