import type { Response } from 'express';

type Listener = { update: () => void; close: () => void };
const subscribers = new Map<string, Set<Listener>>();

export const staffTopic = (propertyId: string) => 'staff:' + propertyId;
export const guestSessionTopic = (unit: string, session: string) => 'guest:' + unit + ':' + session;
export const guestStayTopic = (stay: string) => 'stay:' + stay;

export function publishLiveUpdates(topics: Set<string>) {
  const targets = new Set<Listener>();
  for (const topic of topics) {
    for (const listener of subscribers.get(topic) || []) targets.add(listener);
  }
  for (const listener of targets) listener.update();
}

export function openLiveStream(res: Response, topics: string[], expiresAt: number) {
  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  function write(frame: string) {
    if (res.writableEnded || res.destroyed) return;
    if (!res.write(frame)) listener.close();
  }

  const listener: Listener = {
    update: () => write('event: change\ndata: {}\n\n'),
    close: () => res.end(),
  };
  for (const topic of topics) {
    const listeners = subscribers.get(topic) || new Set<Listener>();
    listeners.add(listener);
    subscribers.set(topic, listeners);
  }
  const heartbeat = setInterval(() => write(': keepalive\n\n'), 15_000);
  const expire = setTimeout(listener.close, Math.max(0, expiresAt - Date.now()));
  heartbeat.unref();
  expire.unref();
  res.once('close', () => {
    clearInterval(heartbeat);
    clearTimeout(expire);
    for (const topic of topics) {
      const listeners = subscribers.get(topic);
      listeners?.delete(listener);
      if (!listeners?.size) subscribers.delete(topic);
    }
  });
  write('retry: 2000\n\n');
}

export function closeLiveStreams() {
  for (const listeners of subscribers.values()) {
    for (const listener of listeners) listener.close();
  }
}
