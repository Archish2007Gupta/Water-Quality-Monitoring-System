import { API_BASE_URL } from './config.js';

function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  });
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

async function request(path, options = {}) {
  const { headers = {}, ...rest } = options;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    ...rest,
  });

  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    const message =
      (body && typeof body === 'object' && (body.error || body.message)) ||
      `Request failed with status ${response.status}`;
    const err = new Error(message);
    err.status = response.status;
    err.details = body && typeof body === 'object' ? body.details : null;
    throw err;
  }

  return body;
}

export const api = {
  getHealth: () => request('/health'),
  getOverview: () => request('/overview'),
  getNodes: () => request('/nodes'),
  getNode: (nodeId) => request(`/nodes/${encodeURIComponent(nodeId)}`),
  getNodeHistory: (nodeId, params = {}) =>
    request(`/nodes/${encodeURIComponent(nodeId)}/history${buildQuery(params)}`),
  getAnalytics: (params = {}) => request(`/analytics${buildQuery(params)}`),
  getAnalyticsExportUrl: (params = {}) =>
    `${API_BASE_URL}/analytics/export${buildQuery(params)}`,
  getAlerts: (params = {}) => request(`/alerts${buildQuery(params)}`),
  acknowledgeAlert: (alertId) =>
    request(`/alerts/${encodeURIComponent(alertId)}/acknowledge`, {
      method: 'PATCH',
    }),
  acknowledgeAllAlerts: () =>
    request('/alerts/acknowledge-all', {
      method: 'PATCH',
    }),
  getThresholds: () => request('/thresholds'),
  updateThresholds: (payload) =>
    request('/thresholds', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getArchitecture: () => request('/architecture'),
  getTelemetry: (params = {}) => request(`/telemetry${buildQuery(params)}`),
  ingestTelemetry: (payload, apiKey = '') =>
    request('/telemetry', {
      method: 'POST',
      headers: apiKey ? { 'x-api-key': apiKey } : {},
      body: JSON.stringify(payload),
    }),
  getSimulatorStatus: () => request('/simulator/status'),
  startSimulator: () => request('/simulator/start', { method: 'POST' }),
  stopSimulator: () => request('/simulator/stop', { method: 'POST' }),
  injectSimulatorSpike: (payload = {}) =>
    request('/simulator/spike', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPollerStatus: () => request('/poller/status'),
  startPoller: () => request('/poller/start', { method: 'POST' }),
  stopPoller: () => request('/poller/stop', { method: 'POST' }),
  updatePollerConfig: (payload) =>
    request('/poller/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
};
