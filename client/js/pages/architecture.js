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

const HEADER_COLORS = {
  ONLINE: '#274E3D',
  DEGRADED: '#8A5100',
  OFFLINE: '#5A626D',
};

const LINK_COLORS = {
  ONLINE: '#274E3D',
  DEGRADED: '#8A5100',
  OFFLINE: 'var(--svg-stroke-rx)',
};

function styleSvgNode(headerId, capId, statusId, metricsId, node) {
  const status = node ? node.status : 'OFFLINE';
  const fill = HEADER_COLORS[status] || HEADER_COLORS.OFFLINE;
  const headerEl = document.getElementById(headerId);
  const capEl = document.getElementById(capId);
  const statusEl = document.getElementById(statusId);
  const metricsEl = document.getElementById(metricsId);

  if (headerEl) headerEl.setAttribute('fill', fill);
  if (capEl) capEl.setAttribute('fill', fill);
  if (statusEl && node) {
    const rssi =
      node.rssi_dbm !== null && node.rssi_dbm !== undefined ? ` · ${node.rssi_dbm} dBm` : '';
    statusEl.textContent = `${node.id} · ${status}${rssi}`;
  }
  if (metricsEl && node) {
    if (node.role === 'GATEWAY_NODE') {
      metricsEl.textContent = `Forwarded: ${node.packets_received} frames`;
    } else {
      metricsEl.textContent = `Rx ${node.packets_received} · Drop ${node.packets_dropped} · Dup ${node.duplicate_packets}`;
    }
  }
}

function renderArchitecture(data) {
  const sensorNodes = data.topology?.sensor_nodes || [];
  const gateway = data.topology?.gateway_node || null;
  const links = data.topology?.data_flow_links || [];
  const reliability = data.packet_reliability || {};
  const gwMetrics = data.gateway_metrics || {};
  const events = data.recent_system_events || [];

  const n1 = sensorNodes.find((n) => n.id === 'NODE_1');
  const n2 = sensorNodes.find((n) => n.id === 'NODE_2');

  const allNodes = [...sensorNodes, ...(gateway ? [gateway] : [])];
  const onlineCount = allNodes.filter((n) => n.status === 'ONLINE').length;

  const pillEl = document.getElementById('arch-summary-pill');
  if (pillEl) {
    pillEl.textContent = `${onlineCount}/${allNodes.length} Online · ${data.websocket_clients || 0} WS Clients`;
  }

  styleSvgNode('svg-n1-header', 'svg-n1-header-cap', 'svg-n1-status', 'svg-n1-metrics', n1);
  styleSvgNode('svg-n2-header', 'svg-n2-header-cap', 'svg-n2-status', 'svg-n2-metrics', n2);
  styleSvgNode('svg-rx-header', 'svg-rx-header-cap', 'svg-rx-status', 'svg-rx-metrics', gateway);

  const link1 = links.find((l) => l.source_node_id === 'NODE_1');
  const link2 = links.find((l) => l.source_node_id === 'NODE_2');
  const path1 = document.getElementById('svg-link-1');
  const path2 = document.getElementById('svg-link-2');
  const backendLine = document.getElementById('svg-link-backend');

  if (path1) {
    const color = link1 && link1.link_active ? LINK_COLORS.ONLINE : LINK_COLORS[n1?.status || 'OFFLINE'];
    path1.setAttribute('stroke', color);
    if (link1 && link1.link_active) {
      path1.removeAttribute('stroke-dasharray');
    } else {
      path1.setAttribute('stroke-dasharray', '5 4');
    }
  }
  if (path2) {
    const color = link2 && link2.link_active ? LINK_COLORS.ONLINE : LINK_COLORS[n2?.status || 'OFFLINE'];
    path2.setAttribute('stroke', color);
    if (link2 && link2.link_active) {
      path2.removeAttribute('stroke-dasharray');
    } else {
      path2.setAttribute('stroke-dasharray', '5 4');
    }
  }
  if (backendLine) {
    backendLine.setAttribute(
      'stroke',
      gateway && gateway.status === 'ONLINE' ? LINK_COLORS.ONLINE : 'var(--svg-stroke-1)'
    );
  }

  const activeLinkCount = links.filter((l) => l.link_active).length;
  const linkSummaryEl = document.getElementById('svg-link-summary');
  if (linkSummaryEl) {
    linkSummaryEl.textContent = `${activeLinkCount}/${links.length} Links Active`;
  }

  const wsText = document.getElementById('svg-dash-ws');
  const relText = document.getElementById('svg-dash-reliability');
  if (wsText) wsText.textContent = `WS Clients: ${data.websocket_clients || 0} connected`;
  if (relText) relText.textContent = `Delivery Ratio: ${reliability.overall_delivery_ratio_pct ?? 0}%`;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText('arch-pkt-received', String(reliability.total_received ?? 0));
  setText('arch-pkt-forwarded', `Gateway forwarded: ${gwMetrics.packets_forwarded ?? 0}`);
  setText('arch-pkt-dropped', String(reliability.total_dropped ?? 0));
  setText('arch-pkt-duplicates', String(reliability.total_duplicates ?? 0));
  setText('arch-pkt-ratio', `${reliability.overall_delivery_ratio_pct ?? 0}%`);
  setText('arch-ws-clients', `Active WS clients: ${data.websocket_clients ?? 0}`);
  setText('arch-events-count', `${events.length} ${events.length === 1 ? 'event' : 'events'}`);

  const tbody = document.getElementById('arch-events-tbody');
  if (!tbody) return;
  if (!events.length) {
    tbody.innerHTML =
      '<tr><td colspan="4" class="px-gutter-md py-gutter-lg text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">No system events recorded yet</td></tr>';
    return;
  }

  tbody.innerHTML = events
    .map((ev) => {
      const tone =
        ev.event_type === 'DUPLICATE_PACKET' || ev.event_type === 'PACKET_GAP_DETECTED'
          ? 'text-light-warning dark:text-dark-warning'
          : 'text-light-primary dark:text-dark-primary';
      return `
        <tr class="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors duration-state-change">
          <td class="px-gutter-md py-gutter-sm whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">${escapeHtml(formatUtcTime(ev.created_at))}</span>
          </td>
          <td class="px-gutter-md py-gutter-sm whitespace-nowrap">
            <span class="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">${escapeHtml(ev.source_node_id || 'SYSTEM')}</span>
          </td>
          <td class="px-gutter-md py-gutter-sm whitespace-nowrap">
            <span class="font-mono text-mono-sm ${tone}">${escapeHtml(ev.event_type)}</span>
          </td>
          <td class="px-gutter-md py-gutter-sm">
            <span class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">${escapeHtml(ev.details)}</span>
          </td>
        </tr>`;
    })
    .join('');
}

async function fetchArchitecture() {
  try {
    const data = await api.getArchitecture();
    renderArchitecture(data);
  } catch (_err) {}
}

function initArchitecturePage() {
  initThemeToggle();
  bindLiveBadge();
  bindPollerHeaderIndicators(() => api.getPollerStatus());

  let pending = null;
  function scheduleFetch() {
    if (pending) return;
    pending = window.setTimeout(() => {
      pending = null;
      fetchArchitecture();
    }, 250);
  }

  [
    WS_EVENTS.TELEMETRY_UPDATE,
    WS_EVENTS.NODE_STATUS_CHANGE,
    WS_EVENTS.ALERT_CREATED,
    WS_EVENTS.ALERT_ACKNOWLEDGED,
    WS_EVENTS.THRESHOLDS_UPDATED,
  ].forEach((evName) => {
    window.addEventListener(evName, scheduleFetch);
  });

  realtime.connect();
  fetchArchitecture();
}

initArchitecturePage();
