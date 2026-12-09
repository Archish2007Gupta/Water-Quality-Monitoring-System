import { api } from '../api.js';
import { WS_EVENTS } from '../config.js';
import {
  realtime,
  initThemeToggle,
  bindLiveBadge,
  bindPollerHeaderIndicators,
  formatUtcTime,
  escapeHtml,
} from '../realtime.js';

const PARAM_LABELS = {
  tds_ppm: { name: 'TDS', unit: 'ppm' },
  turbidity_ntu: { name: 'Turbidity', unit: 'NTU' },
  temperature_c: { name: 'Water Temperature', unit: '°C' },
};

let currentAlerts = [];
let currentThresholds = [];

function getFilters() {
  return {
    severity: document.getElementById('filter-severity')?.value || '',
    node_id: document.getElementById('filter-node')?.value || '',
    acknowledged: document.getElementById('filter-ack')?.value || '',
  };
}

function renderSummary(summary) {
  const countEl = document.getElementById('summary-count');
  const breakdownEl = document.getElementById('summary-breakdown');
  const badgeEl = document.getElementById('summary-status-badge');
  const dotEl = document.getElementById('summary-status-dot');
  const textEl = document.getElementById('summary-status-text');

  const total = summary?.total || 0;
  const activeCrit = summary?.active_critical || 0;
  const activeWarn = summary?.active_warning || 0;
  const unack = summary?.unacknowledged || 0;

  if (countEl) {
    countEl.textContent = `${total} ${total === 1 ? 'Alert' : 'Alerts'} (${unack} Active)`;
  }
  if (breakdownEl) {
    breakdownEl.textContent = `${activeCrit} Critical · ${activeWarn} Warning`;
  }

  if (activeCrit > 0) {
    if (badgeEl) {
      badgeEl.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container border border-light-outline-variant dark:border-dark-outline-variant';
    }
    if (dotEl) dotEl.className = 'w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error';
    if (textEl) textEl.textContent = `${activeCrit} Critical Active`;
  } else if (activeWarn > 0) {
    if (badgeEl) {
      badgeEl.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container border border-light-outline-variant dark:border-dark-outline-variant';
    }
    if (dotEl) dotEl.className = 'w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning';
    if (textEl) textEl.textContent = `${activeWarn} Warning Active`;
  } else {
    if (badgeEl) {
      badgeEl.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-success-container dark:bg-dark-success-container text-light-on-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant';
    }
    if (dotEl) dotEl.className = 'w-1.5 h-1.5 rounded-full bg-light-success dark:bg-dark-success';
    if (textEl) textEl.textContent = 'Normal · No Active Alerts';
  }
}

function renderAlertsTable(alerts) {
  currentAlerts = alerts;
  const tbody = document.getElementById('log-tbody');
  const emptyState = document.getElementById('log-empty-state');
  if (!tbody) return;

  if (!alerts.length) {
    tbody.innerHTML = '';
    if (emptyState) emptyState.classList.remove('hidden');
    return;
  }

  if (emptyState) emptyState.classList.add('hidden');

  tbody.innerHTML = alerts
    .map((alert) => {
      const meta = PARAM_LABELS[alert.parameter] || { name: alert.parameter, unit: '' };
      const isCrit = alert.severity === 'CRITICAL';
      const valClass = isCrit
        ? 'text-light-error dark:text-dark-error'
        : 'text-light-warning dark:text-dark-warning';
      const badgeClass = isCrit
        ? 'bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container'
        : 'bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container';
      const dotClass = isCrit
        ? 'bg-light-error dark:bg-dark-error'
        : 'bg-light-warning dark:bg-dark-warning';

      const actionHtml = alert.acknowledged
        ? `<span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Ack ${escapeHtml(formatUtcTime(alert.acknowledged_at))}</span>`
        : `<button type="button" data-ack-id="${alert.id}" class="ack-single-btn inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface border border-light-outline dark:border-dark-outline hover:bg-light-surface-container dark:hover:bg-dark-surface-container-highest font-label text-label-sm uppercase transition-colors duration-state-change">Acknowledge</button>`;

      return `
        <tr class="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors duration-state-change">
          <td class="px-gutter-md py-gutter-md whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">${escapeHtml(formatUtcTime(alert.created_at))}</span>
          </td>
          <td class="px-gutter-md py-gutter-md whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">${escapeHtml(alert.node_id)}</span>
          </td>
          <td class="px-gutter-md py-gutter-md whitespace-nowrap">
            <span class="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">${escapeHtml(meta.name)}</span>
          </td>
          <td class="px-gutter-md py-gutter-md text-right whitespace-nowrap">
            <span class="font-mono text-mono-md ${valClass} tabular-nums">${escapeHtml(alert.measured_value)} ${escapeHtml(meta.unit)}</span>
          </td>
          <td class="px-gutter-md py-gutter-md text-right whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">${escapeHtml(alert.threshold_value)} ${escapeHtml(meta.unit)}</span>
          </td>
          <td class="px-gutter-md py-gutter-md">
            <span class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">${escapeHtml(alert.message)}</span>
          </td>
          <td class="px-gutter-md py-gutter-md whitespace-nowrap">
            <span class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm ${badgeClass} border border-light-outline-variant dark:border-dark-outline-variant">
              <span class="w-1.5 h-1.5 rounded-full ${dotClass}" aria-hidden="true"></span>
              <span class="font-label text-label-sm uppercase">${escapeHtml(alert.severity)}</span>
            </span>
          </td>
          <td class="px-gutter-md py-gutter-md text-right whitespace-nowrap">${actionHtml}</td>
        </tr>`;
    })
    .join('');

  tbody.querySelectorAll('.ack-single-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ack-id');
      if (!id) return;
      btn.disabled = true;
      try {
        await api.acknowledgeAlert(id);
        await fetchAlerts();
      } catch (_err) {
        btn.disabled = false;
      }
    });
  });
}

function renderThresholdsTable(thresholds) {
  currentThresholds = thresholds;
  const tbody = document.getElementById('thresholds-tbody');
  if (!tbody) return;

  const inputClass =
    'w-28 px-gutter-sm py-gutter-xs rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums';

  tbody.innerHTML = thresholds
    .map((t) => {
      const meta = PARAM_LABELS[t.parameter] || { name: t.parameter, unit: t.unit };
      return `
        <tr data-threshold-row="${escapeHtml(t.parameter)}">
          <td class="px-gutter-lg py-gutter-sm">
            <span class="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">${escapeHtml(meta.name)}</span>
            <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant ml-gutter-xs">(${escapeHtml(t.parameter)})</span>
          </td>
          <td class="px-gutter-lg py-gutter-sm">
            <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">${escapeHtml(t.unit)}</span>
          </td>
          <td class="px-gutter-lg py-gutter-sm">
            <input type="number" step="any" data-field="min_normal" value="${t.min_normal}" class="${inputClass}">
          </td>
          <td class="px-gutter-lg py-gutter-sm">
            <input type="number" step="any" data-field="max_normal" value="${t.max_normal}" class="${inputClass}">
          </td>
          <td class="px-gutter-lg py-gutter-sm">
            <input type="number" step="any" data-field="max_warning" value="${t.max_warning}" class="${inputClass}">
          </td>
        </tr>`;
    })
    .join('');
}

async function saveThresholds() {
  const statusEl = document.getElementById('threshold-save-status');
  const rows = document.querySelectorAll('[data-threshold-row]');
  const payload = [];

  for (const row of rows) {
    const parameter = row.getAttribute('data-threshold-row');
    const minNormal = Number(row.querySelector('[data-field="min_normal"]').value);
    const maxNormal = Number(row.querySelector('[data-field="max_normal"]').value);
    const maxWarning = Number(row.querySelector('[data-field="max_warning"]').value);

    if (
      !Number.isFinite(minNormal) ||
      !Number.isFinite(maxNormal) ||
      !Number.isFinite(maxWarning) ||
      !(minNormal < maxNormal && maxNormal < maxWarning)
    ) {
      if (statusEl) {
        statusEl.textContent = `Invalid bounds for ${parameter}: require min_normal < max_normal < max_warning`;
        statusEl.className = 'font-mono text-mono-sm text-light-error dark:text-dark-error';
      }
      return;
    }

    payload.push({
      parameter,
      min_normal: minNormal,
      max_normal: maxNormal,
      max_warning: maxWarning,
    });
  }

  try {
    const res = await api.updateThresholds({ thresholds: payload });
    renderThresholdsTable(res.thresholds || currentThresholds);
    if (statusEl) {
      statusEl.textContent = `Saved at ${formatUtcTime(new Date().toISOString())}`;
      statusEl.className = 'font-mono text-mono-sm text-light-success dark:text-dark-success';
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message || 'Failed to update thresholds';
      statusEl.className = 'font-mono text-mono-sm text-light-error dark:text-dark-error';
    }
  }
}

function exportAlertsCsv() {
  const cols = [
    'id',
    'created_at',
    'node_id',
    'parameter',
    'measured_value',
    'threshold_value',
    'severity',
    'acknowledged',
    'acknowledged_at',
    'message',
  ];
  const lines = [cols.join(',')];
  currentAlerts.forEach((a) => {
    const row = cols.map((c) => {
      const v = a[c] === null || a[c] === undefined ? '' : String(a[c]);
      return v.includes(',') || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v;
    });
    lines.push(row.join(','));
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hydrosense-alerts-log.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function fetchAlerts() {
  try {
    const data = await api.getAlerts(getFilters());
    renderSummary(data.summary);
    renderAlertsTable(data.alerts || []);
  } catch (_err) {}
}

async function fetchThresholds() {
  try {
    const data = await api.getThresholds();
    renderThresholdsTable(data.thresholds || []);
  } catch (_err) {}
}

function initAlertsPage() {
  initThemeToggle();
  bindLiveBadge();
  bindPollerHeaderIndicators(() => api.getPollerStatus());

  ['filter-severity', 'filter-node', 'filter-ack'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => fetchAlerts());
  });

  const ackAllBtn = document.getElementById('ack-all-btn');
  if (ackAllBtn) {
    ackAllBtn.addEventListener('click', async () => {
      ackAllBtn.disabled = true;
      try {
        await api.acknowledgeAllAlerts();
        await fetchAlerts();
      } catch (_err) {
      } finally {
        ackAllBtn.disabled = false;
      }
    });
  }

  const saveBtn = document.getElementById('save-thresholds-btn');
  if (saveBtn) {
    saveBtn.addEventListener('click', () => saveThresholds());
  }

  const exportBtn = document.getElementById('alerts-export-btn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => exportAlertsCsv());
  }

  let pendingAlerts = null;
  function scheduleAlertsFetch() {
    if (pendingAlerts) return;
    pendingAlerts = window.setTimeout(() => {
      pendingAlerts = null;
      fetchAlerts();
    }, 250);
  }

  window.addEventListener(WS_EVENTS.ALERT_CREATED, scheduleAlertsFetch);
  window.addEventListener(WS_EVENTS.ALERT_ACKNOWLEDGED, scheduleAlertsFetch);
  window.addEventListener(WS_EVENTS.TELEMETRY_UPDATE, (event) => {
    if (event.detail && event.detail.fallback) {
      scheduleAlertsFetch();
    }
  });
  window.addEventListener(WS_EVENTS.THRESHOLDS_UPDATED, () => fetchThresholds());

  realtime.connect();
  fetchAlerts();
  fetchThresholds();
}

initAlertsPage();
