const SENSITIVE_FIELD_BLOCKLIST = new Set([
  'pan',
  'cvv',
  'cvc',
  'card',
  'trackdata',
  'securitycode',
  'phone',
  'email',
  'fullname',
  'verbatimtext',
  'notes',
  'transcript',
  'abhatoken',
  'token',
  'lat',
  'lon',
  'secret',
  'password',
]);

export function sanitizeTelemetryFields(input: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const normalized = k.toLowerCase().replace(/[_-]/g, '');
    if (SENSITIVE_FIELD_BLOCKLIST.has(normalized)) {
      clean[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = sanitizeTelemetryFields(v as Record<string, unknown>);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function emitSafeStructuredLog(event: string, metadata: Record<string, unknown>): void {
  const payload = {
    ts: new Date().toISOString(),
    event,
    ...sanitizeTelemetryFields(metadata),
  };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}
