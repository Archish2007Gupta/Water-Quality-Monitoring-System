import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { getConnectedClientCount } from '../ws/socketServer.js';

const router = Router();

function computeDeliveryRatioPct(received, dropped) {
  const total = received + dropped;
  if (total <= 0) return 0;
  return Number(((received / total) * 100).toFixed(2));
}

router.get('/', async (_req, res, next) => {
  try {
    const db = await getDb();
    const nodes = await db.all('SELECT * FROM nodes ORDER BY id ASC');
    const recentEvents = await db.all(
      'SELECT * FROM system_events ORDER BY created_at DESC, id DESC LIMIT 25'
    );

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const node1 = nodeMap.get('NODE_1');
    const node2 = nodeMap.get('NODE_2');
    const gateway = nodeMap.get('NODE_3');
    const sensorNodes = nodes.filter((n) => n.role === 'SENSOR_NODE');

    const totalReceived = sensorNodes.reduce((sum, n) => sum + n.packets_received, 0);
    const totalDropped = sensorNodes.reduce((sum, n) => sum + n.packets_dropped, 0);
    const totalDuplicates = sensorNodes.reduce((sum, n) => sum + n.duplicate_packets, 0);

    const dataFlowLinks = [node1, node2]
      .filter(Boolean)
      .map((sensorNode) => ({
        id: `LINK_${sensorNode.id}_TO_BACKEND`,
        path: [sensorNode.id, 'NODE_3', 'BACKEND'],
        source_node_id: sensorNode.id,
        gateway_node_id: 'NODE_3',
        target: 'BACKEND',
        sensor_status: sensorNode.status,
        gateway_status: gateway ? gateway.status : 'OFFLINE',
        link_active:
          sensorNode.status === 'ONLINE' &&
          Boolean(gateway && gateway.status === 'ONLINE'),
        rssi_dbm: sensorNode.rssi_dbm,
        last_seen_at: sensorNode.last_seen_at,
      }));

    const gatewayForwardedCounts = await db.all(
      `SELECT node_id, COUNT(*) AS forwarded_count
       FROM telemetry_readings
       WHERE gateway_id = 'NODE_3'
       GROUP BY node_id`
    );

    return res.json({
      topology: {
        sensor_nodes: sensorNodes,
        gateway_node: gateway || null,
        data_flow_links: dataFlowLinks,
      },
      gateway_metrics: {
        gateway_id: gateway ? gateway.id : 'NODE_3',
        status: gateway ? gateway.status : 'OFFLINE',
        packets_forwarded: gateway ? gateway.packets_received : 0,
        last_seen_at: gateway ? gateway.last_seen_at : null,
        forwarded_by_node: gatewayForwardedCounts,
      },
      packet_reliability: {
        total_received: totalReceived,
        total_dropped: totalDropped,
        total_duplicates: totalDuplicates,
        overall_delivery_ratio_pct: computeDeliveryRatioPct(
          totalReceived,
          totalDropped
        ),
        per_node: sensorNodes.map((n) => ({
          node_id: n.id,
          received: n.packets_received,
          dropped: n.packets_dropped,
          duplicates: n.duplicate_packets,
          delivery_ratio_pct: computeDeliveryRatioPct(
            n.packets_received,
            n.packets_dropped
          ),
        })),
      },
      websocket_clients: getConnectedClientCount(),
      recent_system_events: recentEvents,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
