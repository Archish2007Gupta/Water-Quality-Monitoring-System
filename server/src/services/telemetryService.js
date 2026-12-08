import { getDb } from '../db/connection.js';
import { evaluateTelemetryThresholds } from './thresholdService.js';
import { createAlertsForBreaches } from './alertService.js';
import { broadcast, WS_EVENTS } from '../ws/socketServer.js';

async function logSystemEvent(db, sourceNodeId, eventType, details, createdAt) {
  await db.run(
    `INSERT INTO system_events (source_node_id, event_type, details, created_at)
     VALUES (?, ?, ?, ?)`,
    [sourceNodeId, eventType, details, createdAt]
  );
}

export async function ingestPacket(packet) {
  const db = await getDb();
  const now = new Date().toISOString();
  const recordedAt = packet.timestamp
    ? new Date(packet.timestamp).toISOString()
    : now;
  const gatewayId = packet.gateway_id ?? null;
  const rssiDbm =
    packet.rssi_dbm !== undefined && packet.rssi_dbm !== null
      ? Math.round(packet.rssi_dbm)
      : null;
  const rawTdsAdc =
    packet.raw_tds_adc !== undefined && packet.raw_tds_adc !== null
      ? Math.round(packet.raw_tds_adc)
      : null;
  const rawTurbAdc =
    packet.raw_turb_adc !== undefined && packet.raw_turb_adc !== null
      ? Math.round(packet.raw_turb_adc)
      : null;
  const isSimulated = packet.is_simulated ? 1 : 0;

  const node = await db.get('SELECT * FROM nodes WHERE id = ?', [packet.node_id]);
  if (!node) {
    const err = new Error(`Unknown node_id: ${packet.node_id}`);
    err.statusCode = 404;
    throw err;
  }

  const existingDuplicate = await db.get(
    `SELECT id FROM telemetry_readings
     WHERE node_id = ? AND sequence_id = ? AND is_simulated = ?`,
    [packet.node_id, packet.sequence_id, isSimulated]
  );

  if (existingDuplicate) {
    if (!isSimulated) {
      await db.run(
        'UPDATE nodes SET duplicate_packets = duplicate_packets + 1 WHERE id = ?',
        [packet.node_id]
      );
      await logSystemEvent(
        db,
        packet.node_id,
        'DUPLICATE_PACKET',
        `Duplicate sequence_id ${packet.sequence_id} ignored for ${packet.node_id}`,
        now
      );
    }
    return {
      status: 'duplicate_ignored',
      node_id: packet.node_id,
      sequence_id: packet.sequence_id,
    };
  }

  let droppedDelta = 0;
  let nextLastSequenceId = node.last_sequence_id;

  if (!isSimulated) {
    if (
      node.last_sequence_id !== null &&
      packet.sequence_id > node.last_sequence_id + 1
    ) {
      droppedDelta = packet.sequence_id - node.last_sequence_id - 1;
    }
    nextLastSequenceId =
      node.last_sequence_id === null
        ? packet.sequence_id
        : Math.max(node.last_sequence_id, packet.sequence_id);
  }

  const evaluation = await evaluateTelemetryThresholds({
    tds_ppm: packet.tds_ppm,
    turbidity_ntu: packet.turbidity_ntu,
    temperature_c: packet.temperature_c,
  });

  let insertedId;
  try {
    const insertResult = await db.run(
      `INSERT INTO telemetry_readings (
        node_id, gateway_id, sequence_id, tds_ppm, turbidity_ntu, temperature_c,
        raw_tds_adc, raw_turb_adc, rssi_dbm, quality_status, is_simulated, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        packet.node_id,
        gatewayId,
        packet.sequence_id,
        packet.tds_ppm,
        packet.turbidity_ntu,
        packet.temperature_c,
        rawTdsAdc,
        rawTurbAdc,
        rssiDbm,
        evaluation.quality_status,
        isSimulated,
        recordedAt,
      ]
    );
    insertedId = insertResult.lastID;
  } catch (err) {
    if (err && err.code === 'SQLITE_CONSTRAINT') {
      if (!isSimulated) {
        await db.run(
          'UPDATE nodes SET duplicate_packets = duplicate_packets + 1 WHERE id = ?',
          [packet.node_id]
        );
        await logSystemEvent(
          db,
          packet.node_id,
          'DUPLICATE_PACKET',
          `Duplicate sequence_id ${packet.sequence_id} ignored for ${packet.node_id}`,
          now
        );
      }
      return {
        status: 'duplicate_ignored',
        node_id: packet.node_id,
        sequence_id: packet.sequence_id,
      };
    }
    throw err;
  }

  if (!isSimulated) {
    await db.run(
      `UPDATE nodes
       SET status = 'ONLINE',
           rssi_dbm = COALESCE(?, rssi_dbm),
           packets_received = packets_received + 1,
           packets_dropped = packets_dropped + ?,
           last_sequence_id = ?,
           last_seen_at = ?
       WHERE id = ?`,
      [rssiDbm, droppedDelta, nextLastSequenceId, now, packet.node_id]
    );
  } else {
    await db.run(
      `UPDATE nodes
       SET status = 'ONLINE',
           rssi_dbm = COALESCE(?, rssi_dbm),
           last_seen_at = ?
       WHERE id = ?`,
      [rssiDbm, now, packet.node_id]
    );
  }

  if (node.status !== 'ONLINE') {
    await logSystemEvent(
      db,
      packet.node_id,
      'NODE_STATUS_CHANGED',
      `${packet.node_id} transitioned from ${node.status} to ONLINE`,
      now
    );
    broadcast(WS_EVENTS.NODE_STATUS_CHANGE, {
      node_id: packet.node_id,
      previous_status: node.status,
      status: 'ONLINE',
      last_seen_at: now,
    });
  }

  if (droppedDelta > 0) {
    await logSystemEvent(
      db,
      packet.node_id,
      'PACKET_GAP_DETECTED',
      `Detected ${droppedDelta} dropped packet(s) before sequence_id ${packet.sequence_id} on ${packet.node_id}`,
      now
    );
  }

  if (gatewayId) {
    const gatewayNode = await db.get('SELECT * FROM nodes WHERE id = ?', [gatewayId]);
    if (gatewayNode) {
      if (!isSimulated) {
        await db.run(
          `UPDATE nodes
           SET status = 'ONLINE',
               packets_received = packets_received + 1,
               last_seen_at = ?
           WHERE id = ?`,
          [now, gatewayId]
        );
      } else {
        await db.run(
          `UPDATE nodes
           SET status = 'ONLINE',
               last_seen_at = ?
           WHERE id = ?`,
          [now, gatewayId]
        );
      }
      if (gatewayNode.status !== 'ONLINE') {
        await logSystemEvent(
          db,
          gatewayId,
          'NODE_STATUS_CHANGED',
          `${gatewayId} transitioned from ${gatewayNode.status} to ONLINE`,
          now
        );
        broadcast(WS_EVENTS.NODE_STATUS_CHANGE, {
          node_id: gatewayId,
          previous_status: gatewayNode.status,
          status: 'ONLINE',
          last_seen_at: now,
        });
      }
    }
  }

  const alerts = await createAlertsForBreaches(
    packet.node_id,
    evaluation.breaches,
    now
  );

  const reading = await db.get(
    'SELECT * FROM telemetry_readings WHERE id = ?',
    [insertedId]
  );

  broadcast(WS_EVENTS.TELEMETRY_UPDATE, {
    reading,
    quality_status: evaluation.quality_status,
    alerts,
  });

  for (const alert of alerts) {
    broadcast(WS_EVENTS.ALERT_CREATED, alert);
  }

  return {
    status: 'ingested',
    reading,
    packets_dropped_delta: droppedDelta,
    alerts,
  };
}

export async function ingestTelemetry(packet) {
  return ingestPacket(packet);
}

export async function ingestBatch(packets) {
  const results = [];
  let ingested = 0;
  let duplicates = 0;

  for (const packet of packets) {
    const outcome = await ingestPacket(packet);
    results.push(outcome);
    if (outcome.status === 'duplicate_ignored') {
      duplicates += 1;
    } else {
      ingested += 1;
    }
  }

  return {
    status: ingested === 0 && duplicates > 0 ? 'duplicate_ignored' : 'batch_processed',
    processed: results.length,
    ingested,
    duplicates,
    results,
  };
}

export async function getTelemetryReadings({
  nodeId,
  since,
  isSimulated,
  limit = 100,
  offset = 0,
} = {}) {
  const db = await getDb();
  const clauses = [];
  const params = [];

  if (nodeId) {
    clauses.push('node_id = ?');
    params.push(nodeId);
  }
  if (since) {
    clauses.push('recorded_at >= ?');
    params.push(since);
  }
  if (isSimulated !== undefined && isSimulated !== '') {
    clauses.push('is_simulated = ?');
    params.push(Number(isSimulated) ? 1 : 0);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 50000));
  const safeOffset = Math.max(0, Number(offset) || 0);
  params.push(safeLimit, safeOffset);

  return db.all(
    `SELECT * FROM telemetry_readings ${whereSql} ORDER BY recorded_at DESC, id DESC LIMIT ? OFFSET ?`,
    params
  );
}
