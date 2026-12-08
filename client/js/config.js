const origin = window.location.origin;
const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

export const API_BASE_URL = `${origin}/api/v1`;
export const WS_URL = `${wsProtocol}//${window.location.host}/ws`;

export const WS_EVENTS = Object.freeze({
  TELEMETRY_UPDATE: 'TELEMETRY_UPDATE',
  NODE_STATUS_CHANGE: 'NODE_STATUS_CHANGE',
  ALERT_CREATED: 'ALERT_CREATED',
  ALERT_ACKNOWLEDGED: 'ALERT_ACKNOWLEDGED',
  THRESHOLDS_UPDATED: 'THRESHOLDS_UPDATED',
  WS_STATE_CHANGE: 'WS_STATE_CHANGE',
});

export const CONFIG = Object.freeze({
  API_BASE_URL,
  WS_URL,
  RECONNECT_BASE_MS: 1500,
  RECONNECT_MAX_MS: 15000,
  HEARTBEAT_TICK_MS: 1000,
});
