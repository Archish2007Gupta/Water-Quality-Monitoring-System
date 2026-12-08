import { z } from 'zod';
import { env } from '../config/env.js';

export const telemetryPacketSchema = z.object({
  node_id: z.enum(['NODE_1', 'NODE_2']),
  gateway_id: z.string().min(1).nullable().optional(),
  sequence_id: z.number().int().nonnegative(),
  tds_ppm: z.number().finite(),
  turbidity_ntu: z.number().finite(),
  temperature_c: z.number().finite(),
  raw_tds_adc: z.number().int().nonnegative().nullable().optional(),
  raw_turb_adc: z.number().int().nonnegative().nullable().optional(),
  rssi_dbm: z.number().finite().nullable().optional(),
  timestamp: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: 'Invalid ISO timestamp',
    })
    .optional(),
  is_simulated: z.boolean().optional(),
});

export const telemetryPayloadSchema = z.union([
  telemetryPacketSchema,
  z.array(telemetryPacketSchema).min(1),
]);

export const nodeHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  range: z.enum(['1h', '6h', '24h', '7d']).default('24h'),
  is_simulated: z.enum(['0', '1']).optional(),
});

export const analyticsQuerySchema = z.object({
  range: z.enum(['1h', '24h', '7d', '30d']).default('24h'),
  is_simulated: z.enum(['0', '1']).optional(),
});

export const analyticsExportQuerySchema = z.object({
  range: z.enum(['1h', '24h', '7d', '30d']).optional(),
  node_id: z.enum(['NODE_1', 'NODE_2']).optional(),
  is_simulated: z.enum(['0', '1']).optional(),
  limit: z.coerce.number().int().min(1).max(50000).default(10000),
});

export const alertsQuerySchema = z.object({
  severity: z.enum(['WARNING', 'CRITICAL']).optional(),
  node_id: z.enum(['NODE_1', 'NODE_2', 'NODE_3']).optional(),
  acknowledged: z.enum(['true', 'false', '0', '1']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const singleThresholdUpdateSchema = z
  .object({
    parameter: z.enum(['tds_ppm', 'turbidity_ntu', 'temperature_c']),
    min_normal: z.number().finite(),
    max_normal: z.number().finite(),
    max_warning: z.number().finite(),
  })
  .refine(
    (data) => data.min_normal < data.max_normal && data.max_normal < data.max_warning,
    {
      message: 'Thresholds must satisfy min_normal < max_normal < max_warning',
    }
  );

export const thresholdsUpdateSchema = z.union([
  singleThresholdUpdateSchema,
  z.array(singleThresholdUpdateSchema).min(1),
  z.object({
    thresholds: z.array(singleThresholdUpdateSchema).min(1),
  }),
]);

export const simulatorSpikeSchema = z.object({
  node_id: z.enum(['NODE_1', 'NODE_2']).default('NODE_2'),
  parameter: z.enum(['turbidity_ntu', 'tds_ppm', 'both']).default('turbidity_ntu'),
  severity: z.enum(['WARNING', 'CRITICAL']).default('CRITICAL'),
  duration_ticks: z.number().int().min(1).max(20).default(3),
});

export const pollerConfigSchema = z
  .object({
    node1Url: z.string().url().optional(),
    node2Url: z.string().url().optional(),
    intervalMs: z.number().int().min(1000).max(60000).optional(),
  })
  .refine(
    (data) =>
      data.node1Url !== undefined ||
      data.node2Url !== undefined ||
      data.intervalMs !== undefined,
    {
      message: 'At least one of node1Url, node2Url, or intervalMs must be provided',
    }
  );

export function validateApiKey(req, res, next) {
  if (!env.apiIngestKey) {
    return next();
  }
  const providedKey = req.headers['x-api-key'];
  if (!providedKey || providedKey !== env.apiIngestKey) {
    return res.status(401).json({
      error: 'Unauthorized: invalid or missing x-api-key header',
    });
  }
  return next();
}

export function validateTelemetryPayload(req, res, next) {
  const parsed = telemetryPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.issues,
    });
  }
  req.validatedTelemetry = parsed.data;
  return next();
}

export function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation failed',
        details: parsed.error.issues,
      });
    }
    req.validatedBody = parsed.data;
    return next();
  };
}

export function validateQuery(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query parameters',
        details: parsed.error.issues,
      });
    }
    req.validatedQuery = parsed.data;
    return next();
  };
}
