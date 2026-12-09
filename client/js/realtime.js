import { CONFIG, WS_EVENTS } from './config.js';

const TRACKED_EVENTS = new Set([
  WS_EVENTS.TELEMETRY_UPDATE,
  WS_EVENTS.NODE_STATUS_CHANGE,
  WS_EVENTS.ALERT_CREATED,
  WS_EVENTS.ALERT_ACKNOWLEDGED,
  WS_EVENTS.THRESHOLDS_UPDATED,
]);

export class RealtimeClient {
  constructor(url = CONFIG.WS_URL) {
    this.url = url;
    this.socket = null;
    this.shouldReconnect = true;
    this.attempt = 0;
    this.everConnected = false;
    this.reconnectTimer = null;
    this.fallbackTimer = null;
    this.state = 'disconnected';
  }

  startHttpFallback() {
    if (this.fallbackTimer) return;
    this.shouldReconnect = false;
    this.setState('polling');
    this.fallbackTimer = window.setInterval(() => {
      if (document.hidden) return;
      window.dispatchEvent(new CustomEvent(WS_EVENTS.TELEMETRY_UPDATE, { detail: { fallback: true } }));
    }, 8000);
  }

  setState(nextState) {
    this.state = nextState;
    window.dispatchEvent(
      new CustomEvent(WS_EVENTS.WS_STATE_CHANGE, {
        detail: { state: nextState, url: this.url },
      })
    );
  }

  connect() {
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.shouldReconnect = true;
    this.setState(this.attempt > 0 ? 'reconnecting' : 'connecting');

    try {
      this.socket = new WebSocket(this.url);
    } catch (_err) {
      this.scheduleReconnect();
      return;
    }

    this.socket.addEventListener('open', () => {
      this.attempt = 0;
      this.everConnected = true;
      if (this.fallbackTimer) {
        window.clearInterval(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      this.setState('connected');
    });

    this.socket.addEventListener('message', (event) => {
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch (_err) {
        return;
      }
      if (!frame || !frame.type) return;

      if (TRACKED_EVENTS.has(frame.type)) {
        window.dispatchEvent(
          new CustomEvent(frame.type, {
            detail: frame.data,
          })
        );
      }
    });

    this.socket.addEventListener('close', () => {
      this.socket = null;
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      } else {
        this.setState('disconnected');
      }
    });

    this.socket.addEventListener('error', () => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.close();
      }
    });
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.attempt += 1;
    if (!this.everConnected && this.attempt >= 2) {
      this.startHttpFallback();
      return;
    }
    this.setState('reconnecting');
    const delay = Math.min(
      CONFIG.RECONNECT_BASE_MS * Math.pow(1.5, this.attempt - 1),
      CONFIG.RECONNECT_MAX_MS
    );
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  disconnect() {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.fallbackTimer) {
      window.clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.setState('disconnected');
  }
}

export const realtime = new RealtimeClient();

window.addEventListener('online', () => {
  if (realtime.shouldReconnect && realtime.state !== 'connected') {
    realtime.attempt = 0;
    if (realtime.reconnectTimer) {
      window.clearTimeout(realtime.reconnectTimer);
      realtime.reconnectTimer = null;
    }
    realtime.connect();
  }
});

export function initThemeToggle() {
  const root = document.documentElement;
  const toggleBtn = document.getElementById('theme-toggle');
  const toggleIcon = document.getElementById('theme-toggle-icon');
  const toggleLabel = document.getElementById('theme-toggle-label');

  function applyTheme(isGrey) {
    root.classList.toggle('dark', isGrey);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', isGrey ? 'true' : 'false');
      toggleBtn.setAttribute(
        'aria-label',
        isGrey ? 'Switch to crisp white theme' : 'Switch to soft grey theme'
      );
    }
    if (toggleIcon) toggleIcon.textContent = isGrey ? 'light_mode' : 'contrast';
    if (toggleLabel) toggleLabel.textContent = isGrey ? 'White' : 'Grey';
  }

  try {
    if (localStorage.getItem('hydrosense-theme') === 'dark') {
      applyTheme(true);
    }
  } catch (_e) {}

  if (toggleBtn && !toggleBtn.dataset.boundTheme) {
    toggleBtn.dataset.boundTheme = '1';
    toggleBtn.addEventListener('click', () => {
      const nextDark = !root.classList.contains('dark');
      applyTheme(nextDark);
      try {
        localStorage.setItem('hydrosense-theme', nextDark ? 'dark' : 'light');
      } catch (_e) {}
    });
  }
}

export function bindLiveBadge(badgeSelector = '[data-component-id="badge-numeric"]') {
  const badge = document.querySelector(badgeSelector);
  if (!badge) return;
  const label = badge.querySelector('span');

  function update(state) {
    if (!label) return;
    if (state === 'connected') {
      badge.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-success-container dark:bg-dark-success-container text-light-on-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant';
      label.textContent = 'Live Stream';
    } else if (state === 'polling') {
      badge.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-success-container dark:bg-dark-success-container text-light-on-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant';
      label.textContent = 'HTTP Sync';
    } else if (state === 'reconnecting') {
      badge.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container border border-light-outline-variant dark:border-dark-outline-variant';
      label.textContent = 'Reconnecting';
    } else {
      badge.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant';
      label.textContent = 'Connecting';
    }
  }

  window.addEventListener(WS_EVENTS.WS_STATE_CHANGE, (event) => {
    update(event.detail?.state || 'disconnected');
  });
  update(realtime.state);
}

function extractHostLabel(url, fallback) {
  try {
    return new URL(url).host || fallback;
  } catch (_e) {
    return fallback;
  }
}

export function bindPollerHeaderIndicators(fetchStatusFn) {
  const badge = document.querySelector('[data-component-id="badge-numeric"]');
  if (!badge || !badge.parentElement || typeof fetchStatusFn !== 'function') return;

  let container = document.getElementById('poller-header-indicators');
  if (!container) {
    container = document.createElement('div');
    container.id = 'poller-header-indicators';
    container.className = 'hidden lg:inline-flex items-center gap-gutter-xs';
    container.innerHTML =
      '<span id="header-n1-pill" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant"><span id="header-n1-dot" class="w-1.5 h-1.5 rounded-full bg-light-secondary dark:bg-dark-secondary"></span><span id="header-n1-label" class="font-mono text-mono-sm tabular-nums">N1 10.247.199.12</span></span>' +
      '<span id="header-n2-pill" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant"><span id="header-n2-dot" class="w-1.5 h-1.5 rounded-full bg-light-secondary dark:bg-dark-secondary"></span><span id="header-n2-label" class="font-mono text-mono-sm tabular-nums">N2 10.247.199.132</span></span>';
    badge.parentElement.insertBefore(container, badge);
  }

  function renderPill(prefix, shortName, ep, fallbackHost, cloudDisabled = false) {
    const pill = document.getElementById(`header-${prefix}-pill`);
    const dot = document.getElementById(`header-${prefix}-dot`);
    const label = document.getElementById(`header-${prefix}-label`);
    if (!pill || !dot || !label || !ep) return;

    const host = extractHostLabel(ep.targetUrl, fallbackHost);
    label.textContent = cloudDisabled ? `${shortName} LAN Only` : `${shortName} ${host}`;
    pill.title = cloudDisabled
      ? `${ep.nodeId} (${ep.targetUrl}) local LAN polling is disabled in cloud serverless mode`
      : ep.isReachable
        ? `${ep.nodeId} (${ep.targetUrl}) reachable · ${ep.totalPollsSucceeded} polls`
        : `${ep.nodeId} (${ep.targetUrl}) unreachable${ep.lastError ? `: ${ep.lastError}` : ''}`;

    if (cloudDisabled) {
      pill.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant';
      dot.className = 'w-1.5 h-1.5 rounded-full bg-light-secondary dark:bg-dark-secondary';
    } else if (ep.isReachable) {
      pill.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-success-container dark:bg-dark-success-container text-light-on-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant';
      dot.className = 'w-1.5 h-1.5 rounded-full bg-light-success dark:bg-dark-success';
    } else if (ep.lastFetchAt) {
      pill.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container border border-light-outline-variant dark:border-dark-outline-variant';
      dot.className = 'w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error';
    } else {
      pill.className =
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant';
      dot.className = 'w-1.5 h-1.5 rounded-full bg-light-secondary dark:bg-dark-secondary';
    }
  }

  let pollIntervalId = null;

  async function refresh() {
    if (document.hidden) return;
    try {
      const status = await fetchStatusFn();
      if (status && status.endpoints) {
        const cloudDisabled = Boolean(status.cloudDisabled);
        renderPill('n1', 'N1', status.endpoints.NODE_1, '10.247.199.12', cloudDisabled);
        renderPill('n2', 'N2', status.endpoints.NODE_2, '10.247.199.132', cloudDisabled);
        if (cloudDisabled && pollIntervalId) {
          window.clearInterval(pollIntervalId);
          pollIntervalId = null;
        }
      }
    } catch (_err) {}
  }

  let timer = null;
  function schedule(event) {
    if (event && event.detail && event.detail.fallback) return;
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = null;
      refresh();
    }, 300);
  }

  window.addEventListener(WS_EVENTS.TELEMETRY_UPDATE, schedule);
  window.addEventListener(WS_EVENTS.NODE_STATUS_CHANGE, schedule);
  pollIntervalId = window.setInterval(refresh, 5000);
  refresh();
}

export function formatUtcTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toISOString().slice(11, 19)} UTC`;
}

export function formatShortTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().slice(11, 16);
}

export function formatRelativeTime(iso) {
  if (!iso) return 'Never seen';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Never seen';
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 5) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ${min % 60}m ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h ago`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
