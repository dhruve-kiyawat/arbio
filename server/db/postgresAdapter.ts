/**
 * PostgreSQL Operational Storage Adapter (Arbio Core Stack Alignment)
 *
 * Arbio runs PostgreSQL for relational transactional state (reservations, tickets,
 * approvals, audit logs). When `DATABASE_URL` is configured in `.env`, this adapter
 * initializes the Postgres schema and asynchronously mirrors Layer 3 control-plane
 * state transitions into PostgreSQL while keeping zero-setup local SQLite fast and
 * deterministic for tests & offline demos.
 */

import { Pool } from 'pg';
import { STORAGE_CONFIG } from '../../shared/config.js';
import { logEvent } from '../engine/logger.js';
import type { IncidentDetail } from '../../shared/types.js';

export class PostgresMirrorAdapter {
  private pool: Pool | null = null;
  public enabled = false;

  public async connectIfConfigured(): Promise<boolean> {
    if (!STORAGE_CONFIG.postgresUrl) {
      logEvent('info', 'postgres', 'local_sqlite_mode', {
        note: 'DATABASE_URL not set — running on Postgres-compatible local SQLite.',
      });
      return false;
    }

    try {
      this.pool = new Pool({ connectionString: STORAGE_CONFIG.postgresUrl, max: 5 });
      await this.pool.query('SELECT 1');
      await this.initSchema();
      this.enabled = true;
      logEvent('info', 'postgres', 'connected', { host: STORAGE_CONFIG.postgresUrl.split('@')[1] || 'configured' });
      return true;
    } catch (err: any) {
      logEvent('warn', 'postgres', 'connect_failed_fallback_sqlite', {
        error: String(err?.message || err).slice(0, 140),
      });
      this.pool = null;
      this.enabled = false;
      return false;
    }
  }

  private async initSchema(): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS arbio_incidents (
        id TEXT PRIMARY KEY,
        situation_id TEXT,
        title TEXT NOT NULL,
        domain TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        primary_scope_type TEXT NOT NULL,
        primary_scope_id TEXT NOT NULL,
        replan_count INTEGER DEFAULT 0,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS arbio_tickets (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        owner_team TEXT NOT NULL,
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  public async mirrorIncident(detail: IncidentDetail): Promise<void> {
    if (!this.enabled || !this.pool) return;
    try {
      await this.pool.query(
        `INSERT INTO arbio_incidents (id, situation_id, title, domain, severity, status, primary_scope_type, primary_scope_id, replan_count, payload, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           severity = EXCLUDED.severity,
           replan_count = EXCLUDED.replan_count,
           payload = EXCLUDED.payload,
           updated_at = NOW()`,
        [
          detail.id,
          detail.situationId,
          detail.title,
          detail.domain,
          detail.severity,
          detail.status,
          detail.primaryScopeType,
          detail.primaryScopeId,
          detail.replanCount,
          JSON.stringify(detail),
        ]
      );

      for (const t of detail.tickets) {
        await this.pool.query(
          `INSERT INTO arbio_tickets (id, incident_id, scope_type, scope_id, owner_team, status, title, payload, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             owner_team = EXCLUDED.owner_team,
             payload = EXCLUDED.payload,
             updated_at = NOW()`,
          [t.id, t.incidentId, t.scopeType, t.scopeId, t.ownerTeam, t.status, t.title, JSON.stringify(t)]
        );
      }
    } catch (err: any) {
      logEvent('warn', 'postgres', 'mirror_failed', { error: String(err?.message || err).slice(0, 120) });
    }
  }

  public async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
      this.enabled = false;
    }
  }
}
