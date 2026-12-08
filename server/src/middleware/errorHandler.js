export function notFoundHandler(req, res, next) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({
      error: `Route not found: ${req.method} ${req.path}`,
    });
  }
  return next();
}

export function errorHandler(err, _req, res, _next) {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Invalid JSON payload',
    });
  }
  const statusCode = err && err.statusCode ? err.statusCode : 500;
  return res.status(statusCode).json({
    error: err && err.message ? err.message : 'Internal server error',
    ...(err && err.details ? { details: err.details } : {}),
  });
}
