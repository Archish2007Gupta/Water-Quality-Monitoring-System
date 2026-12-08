import { env } from '../config/env.js';
import { getDb } from '../db/connection.js';
import { broadcast, WS_EVENTS } from '../ws/socketServer.js';

let monitorInterval = null;

export async function checkNodeHeartbeats() {
  const db = await getDb();
  const nodes = await db.all('SELECT id, status, last_seen_at FROM nodes');
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const transitions = [];

  for (const node of nodes) {
    let targetStatus = node.status;
    let elapsedSec = null;

    if (node.last_seen_at) {
      const lastSeenMs = Date.parse(node.last_seen_at);
      if (!Number.isNaN(lastSeenMs)) {
        elapsedSec = (nowMs - lastSeenMs) / 1000;
        if (elapsedSec > env.nodeOfflineTimeoutSec) {
          targetStatus = 'OFFLINE';
        } else if (elapsedSec > env.nodeDegradedTimeoutSec) {
          targetStatus = 'DEGRADED';
        } else {
          targetStatus = 'ONLINE';
        }
      }
    } else if (node.status !== 'OFFLINE') {
      targetStatus = 'OFFLINE';
    }

    if (targetStatus !== node.status) {
      await db.run('UPDATE nodes SET status = ? WHERE id = ?', [
        targetStatus,
        node.id,
      ]);

      const elapsedDetail =
        elapsedSec !== null
          ? ` (${elapsedSec.toFixed(1)}s since last packet)`
          : '';
      const details = `${node.id} transitioned from ${node.status} to ${targetStatus}${elapsedDetail}`;

      await db.run(
        `INSERT INTO system_events (source_node_id, event_type, details, created_at)
         VALUES (?, 'NODE_STATUS_CHANGED', ?, ?)`,
        [node.id, details, nowIso]
      );

      const transition = {
        node_id: node.id,
        previous_status: node.status,
        status: targetStatus,
        last_seen_at: node.last_seen_at,
        elapsed_sec: elapsedSec !== null ? Number(elapsedSec.toFixed(1)) : null,
        updated_at: nowIso,
      };

      transitions.push(transition);
      broadcast(WS_EVENTS.NODE_STATUS_CHANGE, transition);
    }
  }

  return transitions;
}

export function startNodeMonitor(intervalMs = 5000) {
  if (monitorInterval) return monitorInterval;
  monitorInterval = setInterval(() => {
    checkNodeHeartbeats().catch(() => {});
  }, intervalMs);
  if (typeof monitorInterval.unref === 'function') {
    monitorInterval.unref();
  }
  return monitorInterval;
}

export function stopNodeMonitor() {
  if (!monitorInterval) return;
  clearInterval(monitorInterval);
  monitorInterval = null;
}
