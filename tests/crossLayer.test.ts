import { describe, it, expect, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { createApp } from '../server/api/server.js';

/**
 * In-process Express request helper (exercises full Express middleware, headers,
 * JSON body parsing, and route handlers without requiring TCP socket binding).
 */
async function invokeApp(
  app: Express,
  method: 'GET' | 'POST',
  url: string,
  body?: Record<string, unknown>
): Promise<{ status: number; headers: Record<string, string>; text: string; json: () => any }> {
  const payloadStr = body ? JSON.stringify(body) : '';
  const req = Readable.from(payloadStr ? [Buffer.from(payloadStr)] : []) as any;
  req.method = method;
  req.url = url;
  req.originalUrl = url;
  req.headers = {
    host: 'localhost',
    ...(body
      ? {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(payloadStr)),
        }
      : {}),
  };
  req.connection = { remoteAddress: '127.0.0.1' };
  req.socket = req.connection;

  return new Promise((resolve, reject) => {
    const res = new EventEmitter() as any;
    const chunks: Buffer[] = [];
    const headerMap: Record<string, string> = {};
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k: string, v: any) => {
      headerMap[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
    };
    res.getHeader = (k: string) => headerMap[k.toLowerCase()];
    res.getHeaders = () => ({ ...headerMap });
    res.hasHeader = (k: string) => k.toLowerCase() in headerMap;
    res.removeHeader = (k: string) => {
      delete headerMap[k.toLowerCase()];
    };
    res.writeHead = (status: number, headers?: Record<string, any>) => {
      res.statusCode = status;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      }
      res.headersSent = true;
      return res;
    };
    res.write = (chunk: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      res.headersSent = true;
      const text = Buffer.concat(chunks).toString('utf8');
      res.emit('finish');
      resolve({
        status: res.statusCode,
        headers: headerMap,
        text,
        json: () => JSON.parse(text),
      });
    };

    app(req, res, (err: any) => {
      if (err) reject(err);
      else res.end();
    });
  });
}

describe('Unified 3-Layer Integration (Layer 1 Front Desk ↔ Layer 2 Sous ↔ Layer 3 Control Plane)', () => {
  let app: Express;

  beforeEach(() => {
    ({ app } = createApp({ dbPath: ':memory:' }));
  });

  it('sets SAMEORIGIN framing header and ships wired Layer 1 & Layer 2 Arbio Ark prototypes + data pack', async () => {
    const healthRes = await invokeApp(app, 'GET', '/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['x-frame-options']).toBe('SAMEORIGIN');

    const root = process.cwd();
    const stayHtml = fs.readFileSync(path.join(root, 'prototype', 'stay.html'), 'utf8');
    expect(stayHtml).toContain('js/l3-bridge.js');
    const sousHtml = fs.readFileSync(path.join(root, 'prototype', 'sous.html'), 'utf8');
    expect(sousHtml).toContain('js/l3-bridge.js');
    const dataJs = fs.readFileSync(path.join(root, 'prototype', 'js', 'data.js'), 'utf8');
    expect(dataJs).toContain('"/data/"');
    expect(fs.existsSync(path.join(root, 'web', 'public', 'ark', 'ark.css'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'web', 'public', 'ark', 'brandmark.svg'))).toBe(true);
  });

  it('GET /api/guest-view/:rsvId projects real Layer 3 incidents into guest-safe Fix Trackers without leaking internal secrets', async () => {
    const res = await invokeApp(app, 'GET', '/api/guest-view/rsv-3eeb36b503f1');
    expect(res.status).toBe(200);
    const view = res.json();
    expect(view.unitName).toContain('Loft 31');
    expect(view.cases.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(view.cases);
    expect(serialized).not.toContain('Frau Weiß');
    expect(serialized).not.toContain('300 EUR');
  });

  it('POST /api/l1/chat answers truthfully about broken washing machine AND ingests brand-new unseen issues into Layer 3', async () => {
    const washerRes = await invokeApp(app, 'POST', '/api/l1/chat', {
      reservationResourceId: 'rsv-7d4f21c4d58c',
      text: 'Does the apartment have a washing machine?',
      useAi: false,
    });
    expect(washerRes.status).toBe(200);
    const washer = washerRes.json();
    expect(washer.text.toLowerCase()).toContain('out of order');

    const leakRes = await invokeApp(app, 'POST', '/api/l1/chat', {
      reservationResourceId: 'rsv-7d4f21c4d58c',
      text: 'The bathroom sink pipe is leaking water onto the floor!',
      useAi: false,
    });
    expect(leakRes.status).toBe(200);
    const leak = leakRes.json();
    expect(leak.incidentId).toBeTruthy();
    expect(leak.guestView.cases.some((c: any) => c.incidentId === leak.incidentId)).toBe(true);
  });

  it('POST /api/l2/actions persists Sous KB patches, approvals, plan sends, and teach-back rules directly into Layer 3', async () => {
    const kbRes = await invokeApp(app, 'POST', '/api/l2/actions', {
      kind: 'patch_kb',
      actor: 'Lena Hartmann',
      knowledgeResourceId: 'kne-4ce8284acf81',
    });
    expect(kbRes.status).toBe(200);
    const kbOut = kbRes.json();
    expect(kbOut.ok).toBe(true);
    expect(kbOut.syncedToLayer3).toBe(true);

    const tbRes = await invokeApp(app, 'POST', '/api/l2/actions', {
      kind: 'teach_back',
      actor: 'Lena Hartmann',
      caseId: 'owen',
      overrideReason: 'We broke a promise to this guest',
      proposedRule: 'Add €30 goodwill when Arbio missed a tracked promise.',
    });
    expect(tbRes.status).toBe(200);
    const tbOut = tbRes.json();
    expect(tbOut.ok).toBe(true);
    expect(tbOut.syncedToLayer3).toBe(true);

    const rulesRes = await invokeApp(app, 'GET', '/api/teachback');
    const rules = rulesRes.json();
    expect(rules.length).toBe(1);
    expect(rules[0].reason).toBe('We broke a promise to this guest');
  });
});
