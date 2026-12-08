import { WebSocketServer, WebSocket } from 'ws';

export const WS_EVENTS = Object.freeze({
  TELEMETRY_UPDATE: 'TELEMETRY_UPDATE',
  NODE_STATUS_CHANGE: 'NODE_STATUS_CHANGE',
  ALERT_CREATED: 'ALERT_CREATED',
  ALERT_ACKNOWLEDGED: 'ALERT_ACKNOWLEDGED',
  THRESHOLDS_UPDATED: 'THRESHOLDS_UPDATED',
});

let wss = null;

export function initSocketServer(httpServer) {
  wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  wss.on('connection', (socket) => {
    socket.on('error', () => {});
    try {
      socket.send(
        JSON.stringify({
          type: 'CONNECTED',
          data: {
            connected_at: new Date().toISOString(),
            events: Object.values(WS_EVENTS),
          },
        })
      );
    } catch (_err) {}
  });
  return wss;
}

export function broadcast(type, data) {
  if (!wss) return;
  const payload = JSON.stringify({
    type,
    data,
    timestamp: new Date().toISOString(),
  });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(payload);
      } catch (_err) {}
    }
  });
}

export function getConnectedClientCount() {
  if (!wss) return 0;
  let count = 0;
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      count += 1;
    }
  });
  return count;
}

export function closeSocketServer() {
  if (!wss) return Promise.resolve();
  return new Promise((resolve) => {
    wss.close(() => {
      wss = null;
      resolve();
    });
  });
}
