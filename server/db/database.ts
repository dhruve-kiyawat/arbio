/**
 * SQLite Persistence Layer (Postgres-Compatible Relational + JSON Schema)
 *
 * Uses Node.js 24 built-in `node:sqlite` (`DatabaseSync`) for zero native build friction
 * and deterministic sub-second resets during time-slider replay and automated testing.
 *
 * Schema split:
 *   1. Operational Read Model (hydrated from data/*.json):
 *      locations, reservations, conversations, smart_lock_devices, access_codes,
 *      jobs, knowledge_entries, people_teams, emails, situations
 *   2. Live Layer 3 Control Plane State (mutated by event sourcing & state machines):
 *      events, incidents, tickets, approvals, timers, turnover_locks, conflicts,
 *      outbound_syncs, unit_holds, audit_logs, clock_state
 */

import { DatabaseSync } from 'node:sqlite';
import type { TeachBackRule } from '../../shared/types.js';

export class OpsDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath = ':memory:') {
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = OFF;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      -- =====================================================================
      -- 1. OPERATIONAL READ MODEL (Seeded from data/*.json)
      -- =====================================================================
      CREATE TABLE IF NOT EXISTS locations (
        resource_id TEXT PRIMARY KEY,
        layer TEXT NOT NULL,
        pms_id TEXT NOT NULL,
        parent_pms_id TEXT,
        name TEXT NOT NULL,
        sku TEXT,
        city TEXT,
        country TEXT,
        raw_json TEXT NOT NULL,
        resolved_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_locations_pms ON locations(pms_id);
      CREATE INDEX IF NOT EXISTS idx_locations_parent ON locations(parent_pms_id);

      CREATE TABLE IF NOT EXISTS reservations (
        resource_id TEXT PRIMARY KEY,
        unit_resource_id TEXT NOT NULL,
        channel_name TEXT NOT NULL,
        lifecycle_state TEXT NOT NULL,
        payment_state TEXT NOT NULL,
        arrival_date TEXT NOT NULL,
        departure_date TEXT NOT NULL,
        check_in_time TEXT,
        check_out_time TEXT,
        guest_name TEXT NOT NULL,
        guest_language TEXT NOT NULL,
        nightly_rate REAL DEFAULT 0,
        total_price REAL DEFAULT 0,
        raw_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_res_unit ON reservations(unit_resource_id);
      CREATE INDEX IF NOT EXISTS idx_res_dates ON reservations(arrival_date, departure_date);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        reservation_resource_id TEXT NOT NULL,
        has_unread INTEGER DEFAULT 0,
        latest_activity_at TEXT,
        raw_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conv_res ON conversations(reservation_resource_id);

      CREATE TABLE IF NOT EXISTS smart_lock_devices (
        resource_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        name TEXT NOT NULL,
        battery_level INTEGER,
        lock_state TEXT,
        last_seen_at TEXT,
        location_resource_id TEXT,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS access_codes (
        resource_id TEXT PRIMARY KEY,
        smart_lock_resource_id TEXT NOT NULL,
        reservation_resource_id TEXT NOT NULL,
        code TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_until TEXT NOT NULL,
        status TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_codes_res ON access_codes(reservation_resource_id);

      CREATE TABLE IF NOT EXISTS jobs (
        job_id INTEGER PRIMARY KEY,
        unit_resource_id TEXT NOT NULL,
        reservation_resource_id TEXT,
        name TEXT NOT NULL,
        department TEXT NOT NULL,
        status TEXT NOT NULL,
        scheduled_date TEXT,
        scheduled_time TEXT,
        finished_at TEXT,
        assignees_json TEXT NOT NULL,
        notes TEXT,
        raw_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_unit ON jobs(unit_resource_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_res ON jobs(reservation_resource_id);

      CREATE TABLE IF NOT EXISTS knowledge_entries (
        resource_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        ai_eligible INTEGER NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        created_by TEXT,
        body_markdown TEXT NOT NULL,
        links_json TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS people_teams (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        parent_id TEXT,
        availability TEXT,
        languages_json TEXT,
        description TEXT,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS emails (
        id TEXT PRIMARY KEY,
        received_at TEXT NOT NULL,
        from_name TEXT NOT NULL,
        from_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        resolved_location_id TEXT,
        resolved_scope_type TEXT,
        parsed_category TEXT,
        parsed_summary TEXT,
        raw_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS situations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        what_is_going_on TEXT NOT NULL,
        refs_json TEXT NOT NULL,
        events_json TEXT NOT NULL
      );

      -- =====================================================================
      -- 2. LIVE LAYER 3 CONTROL PLANE TABLES
      -- =====================================================================
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE NOT NULL,
        occurred_at TEXT NOT NULL,
        source TEXT NOT NULL,
        event_type TEXT NOT NULL,
        situation_id TEXT,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        domain TEXT,
        actor TEXT NOT NULL,
        text TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        processed INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_events_time ON events(occurred_at);

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        situation_id TEXT,
        title TEXT NOT NULL,
        playbook_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        primary_scope_type TEXT NOT NULL,
        primary_scope_id TEXT NOT NULL,
        unit_resource_ids_json TEXT NOT NULL,
        affected_reservation_ids_json TEXT NOT NULL,
        internal_summary TEXT NOT NULL,
        guest_safe_status TEXT NOT NULL,
        approved_guest_facts_json TEXT NOT NULL,
        policy_warnings_json TEXT NOT NULL,
        conflict_ids_json TEXT NOT NULL,
        fix_verified_at TEXT,
        fix_verified_by TEXT,
        guest_notified_after_fix_at TEXT,
        replan_count INTEGER DEFAULT 0,
        sla_due_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inc_scope ON incidents(primary_scope_type, primary_scope_id);

      CREATE TABLE IF NOT EXISTS tickets (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        owner_team TEXT NOT NULL,
        assigned_person TEXT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        required INTEGER DEFAULT 1,
        urgency TEXT NOT NULL,
        due_at TEXT NOT NULL,
        blocked_by TEXT,
        validity_constraint_json TEXT,
        internal_notes_json TEXT NOT NULL,
        guest_safe_status TEXT NOT NULL,
        evidence_refs_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tickets_inc ON tickets(incident_id);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        ticket_id TEXT,
        action_type TEXT NOT NULL,
        autonomy_level TEXT NOT NULL,
        required_team TEXT NOT NULL,
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        policy_rule TEXT NOT NULL,
        proposed_payload_json TEXT NOT NULL,
        decided_by TEXT,
        decided_at TEXT,
        override_reason TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_approvals_inc ON approvals(incident_id);

      CREATE TABLE IF NOT EXISTS timers (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        ticket_id TEXT,
        kind TEXT NOT NULL,
        due_at TEXT NOT NULL,
        fired_at TEXT,
        resolved_at TEXT,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turnover_locks (
        lock_key TEXT PRIMARY KEY,
        unit_resource_id TEXT NOT NULL,
        date TEXT NOT NULL,
        departing_reservation_id TEXT,
        arriving_reservation_id TEXT,
        checkout_time TEXT NOT NULL,
        earliest_clean_start TEXT NOT NULL,
        earliest_ready_time TEXT NOT NULL,
        cleaning_delay_minutes INTEGER DEFAULT 0,
        has_safety_blocker INTEGER DEFAULT 0,
        conflicts_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conflicts (
        id TEXT PRIMARY KEY,
        unit_resource_id TEXT NOT NULL,
        category TEXT NOT NULL,
        authoritative_source_id TEXT NOT NULL,
        authoritative_summary TEXT NOT NULL,
        conflicting_source_id TEXT NOT NULL,
        conflicting_summary TEXT NOT NULL,
        proposed_patch_json TEXT,
        resolved INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS outbound_syncs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        incident_id TEXT NOT NULL,
        ticket_id TEXT,
        system TEXT NOT NULL,
        method TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS unit_holds (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        unit_resource_id TEXT NOT NULL,
        for_reservation_id TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        before_json TEXT,
        after_json TEXT,
        rationale TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS clock_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        sim_time TEXT NOT NULL,
        applied_replay_ids_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS teach_back_rules (
        id TEXT PRIMARY KEY,
        case_id TEXT,
        reservation_resource_id TEXT,
        title TEXT NOT NULL,
        rule TEXT NOT NULL,
        applies_to TEXT NOT NULL,
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  public insertTeachBackRule(rule: TeachBackRule): TeachBackRule {
    this.db
      .prepare(
        `INSERT INTO teach_back_rules (id, case_id, reservation_resource_id, title, rule, applies_to, actor, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        rule.id,
        rule.caseId ?? null,
        rule.reservationResourceId ?? null,
        rule.title,
        rule.rule,
        rule.appliesTo,
        rule.actor,
        rule.createdAt
      );
    return rule;
  }

  public listTeachBackRules(): TeachBackRule[] {
    const rows = this.db
      .prepare(
        `SELECT id, case_id, reservation_resource_id, title, rule, applies_to, actor, created_at
         FROM teach_back_rules
         ORDER BY created_at DESC, rowid DESC`
      )
      .all() as Array<{
        id: string;
        case_id: string | null;
        reservation_resource_id: string | null;
        title: string;
        rule: string;
        applies_to: string;
        actor: string;
        created_at: string;
      }>;
    return rows.map((r) => ({
      id: r.id,
      ...(r.case_id ? { caseId: r.case_id } : {}),
      ...(r.reservation_resource_id ? { reservationResourceId: r.reservation_resource_id } : {}),
      title: r.title,
      rule: r.rule,
      appliesTo: r.applies_to,
      actor: r.actor,
      createdAt: r.created_at,
    }));
  }

  public clearTeachBackRules(): void {
    this.db.exec('DELETE FROM teach_back_rules;');
  }

  /** Clears all live Layer 3 projection tables so a fresh snapshot/replay can run cleanly. */
  public resetLiveState(): void {
    this.db.exec(`
      DELETE FROM events;
      DELETE FROM incidents;
      DELETE FROM tickets;
      DELETE FROM approvals;
      DELETE FROM timers;
      DELETE FROM turnover_locks;
      DELETE FROM conflicts;
      DELETE FROM outbound_syncs;
      DELETE FROM unit_holds;
      DELETE FROM audit_logs;
      DELETE FROM clock_state;
      DELETE FROM teach_back_rules;
    `);
  }

  /** Alias for resetLiveState() for backward/cross-layer compatibility. */
  public resetDynamicState(): void {
    this.resetLiveState();
  }

  /** Clears ALL tables (both seeded snapshot and live engine tables). */
  public resetAll(): void {
    this.resetLiveState();
    this.db.exec(`
      DELETE FROM locations;
      DELETE FROM reservations;
      DELETE FROM conversations;
      DELETE FROM smart_lock_devices;
      DELETE FROM access_codes;
      DELETE FROM jobs;
      DELETE FROM knowledge_entries;
      DELETE FROM people_teams;
      DELETE FROM emails;
      DELETE FROM situations;
    `);
  }

  public close(): void {
    this.db.close();
  }
}
