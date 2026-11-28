/**
 * Structured Logger — Arbio Ops Brain
 *
 * Logs every control-plane transition, policy gate evaluation, detector run,
 * and Gemini API call with timestamps and structured metadata. Keeps a bounded
 * in-memory ring buffer so the Ops UI and tests can inspect execution traces.
 */

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  component: string;
  action: string;
  details: Record<string, unknown>;
}

const MAX_LOGS = 500;
const logBuffer: LogEntry[] = [];
let seq = 0;

function sanitize(details: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (/key|token|secret|password/i.test(k)) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function logEvent(
  level: LogEntry['level'],
  component: string,
  action: string,
  details: Record<string, unknown> = {}
): LogEntry {
  const entry: LogEntry = {
    id: `log-${++seq}`,
    timestamp: new Date().toISOString(),
    level,
    component,
    action,
    details: sanitize(details),
  };
  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOGS) {
    logBuffer.shift();
  }
  if (process.env.NODE_ENV !== 'test' && process.env.VITEST !== 'true') {
    const tag = `[${entry.level.toUpperCase()}][${component}] ${action}`;
    if (level === 'error') {
      console.error(tag, JSON.stringify(entry.details));
    } else if (level === 'warn') {
      console.warn(tag, JSON.stringify(entry.details));
    } else if (process.env.LOG_LEVEL !== 'silent') {
      console.log(tag, JSON.stringify(entry.details));
    }
  }
  return entry;
}

export function getRecentLogs(limit = 100): LogEntry[] {
  return logBuffer.slice(-limit).reverse();
}

export function clearLogs(): void {
  logBuffer.length = 0;
  seq = 0;
}
