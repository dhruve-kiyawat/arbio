/**
 * Arbio Ark 4-Column Live Team Board (Layer 3 · Execution & Approvals Kanban)
 *
 * Official Arbio monochrome + #ddf299 electric lime aesthetic (Light & Dark themes).
 * Responsive without cramped horizontal overflow; includes Finance (finops) lane and waiting_approval status.
 */

import React, { useState } from 'react';
import { CheckCircle2, AlertOctagon, Clock, ShieldCheck } from 'lucide-react';
import type { IncidentDetail, TicketRecord } from '../../../shared/types';
import { teamLabel } from '../labels';
import { api } from '../api';

interface Props {
  incidents: IncidentDetail[];
  onSelectIncident: (incidentId: string) => void;
  onRefresh: () => Promise<void>;
  compact?: boolean;
}

const TEAMS = [
  { id: 'all', label: 'All Teams' },
  { id: 'property_management_de', label: 'PM Berlin' },
  { id: 'property_management_at', label: 'PM Vienna' },
  { id: 'guest_comm_de_at', label: 'Guest Comms' },
  { id: 'guest_experience', label: 'Guest Experience' },
  { id: 'central_ops', label: 'Central Ops' },
  { id: 'finops', label: 'Finance' },
  { id: 'CleanCrew Berlin', label: 'Cleaners (DE)' },
  { id: 'Sauber & Co Wien', label: 'Cleaners (AT)' },
];

function blockedStatusMeta(ticket: TicketRecord, replanCount: number) {
  if (ticket.status === 'waiting_approval') {
    return {
      label: 'Waiting Approval',
      bg: 'var(--ops-high-soft)',
      border: 'var(--ops-high)',
      ink: 'var(--ops-high)',
    };
  }
  if (ticket.status === 'waiting_owner') {
    return {
      label: 'Waiting Owner',
      bg: 'var(--ops-high-soft)',
      border: 'var(--ops-high)',
      ink: 'var(--ops-high)',
    };
  }
  if (ticket.status === 'verification_failed') {
    return {
      label: 'Verification Failed',
      bg: 'var(--ops-urgent-soft)',
      border: 'var(--ops-urgent)',
      ink: 'var(--ops-urgent)',
    };
  }
  return {
    label: replanCount > 0 ? 'Auto Re-Planned' : 'Blocked',
    bg: 'var(--ops-urgent-soft)',
    border: 'var(--ops-urgent)',
    ink: 'var(--ops-urgent)',
  };
}

export const TeamBoardView: React.FC<Props> = ({ incidents, onSelectIncident, onRefresh, compact }) => {
  const [team, setTeam] = useState('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pendingApprovals = incidents.flatMap((inc) =>
    inc.approvals
      .filter((a) => a.status === 'pending' && (team === 'all' || a.requiredTeam === team))
      .map((a) => ({ approval: a, incident: inc }))
  );

  const allTickets: Array<{ ticket: TicketRecord; incident: IncidentDetail }> = incidents.flatMap((inc) =>
    inc.tickets
      .filter((t) => team === 'all' || t.ownerTeam === team)
      .map((t) => ({ ticket: t, incident: inc }))
  );

  const inProgress = allTickets.filter((x) => x.ticket.status === 'open' || x.ticket.status === 'in_progress');
  const blockedOrWaiting = allTickets.filter(
    (x) =>
      x.ticket.status === 'blocked' ||
      x.ticket.status === 'verification_failed' ||
      x.ticket.status === 'waiting_owner' ||
      x.ticket.status === 'waiting_approval'
  );
  const done = allTickets.filter((x) => x.ticket.status === 'done');

  const quickApprove = async (e: React.MouseEvent, approvalId: string) => {
    e.stopPropagation();
    setBusyId(approvalId);
    setErrorMsg(null);
    try {
      await api.decideApproval(approvalId, 'approved', 'Ops Lead');
      await onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden ark-canvas">
      {/* Ark Filter Strip */}
      <div
        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b shrink-0"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {TEAMS.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => setTeam(t.id)}
              className="px-3 py-1 rounded-full ark-mono text-[10px] border transition"
              style={
                team === t.id
                  ? {
                      backgroundColor: 'var(--ops-ink)',
                      color: 'var(--ops-panel)',
                      borderColor: 'var(--ops-ink)',
                      fontWeight: 600,
                    }
                  : {
                      backgroundColor: 'var(--ops-panel-2)',
                      color: 'var(--ops-ink-2)',
                      borderColor: 'var(--ops-line)',
                    }
              }
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
          Click any card to inspect
        </span>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mx-5 mt-3 px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 shrink-0"
          style={{
            backgroundColor: 'var(--ops-urgent-soft)',
            borderColor: 'var(--ops-urgent)',
            color: 'var(--ops-ink)',
          }}
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="ark-mono text-[10px] underline"
            style={{ color: 'var(--ops-urgent)' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Responsive 4-Column Kanban (no forced min-w-[860px] horizontal clipping) */}
      <div className="flex-1 overflow-y-auto p-5">
        <div
          className={`grid grid-cols-1 md:grid-cols-2 ${
            compact ? '2xl:grid-cols-4 2xl:h-full' : 'xl:grid-cols-4 xl:h-full'
          } gap-4 min-w-0`}
        >
          {/* Column 1: Needs Decision */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 min-w-0 min-h-[260px] overflow-hidden"
            style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3 shrink-0">
              <span className="ark-mono text-[11px] font-medium flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" /> Needs Decision
              </span>
              <span
                className="ark-mono text-[11px] px-2 py-0.5 rounded-full font-semibold"
                style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
              >
                {pendingApprovals.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {pendingApprovals.map(({ approval, incident }) => (
                <div
                  key={approval.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectIncident(incident.id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onSelectIncident(incident.id);
                    }
                  }}
                  className="p-3.5 rounded-2xl border cursor-pointer transition space-y-2.5 hover:opacity-90"
                  style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line-2)' }}
                >
                  <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                    {incident.displayMeta.scopeLabel} · {teamLabel(approval.requiredTeam)}
                  </div>
                  <div className="text-sm font-medium leading-snug">{approval.title}</div>
                  <button
                    type="button"
                    disabled={busyId === approval.id}
                    onClick={(e) => quickApprove(e, approval.id)}
                    className="w-full py-2 rounded-full ark-mono text-[11px] font-semibold disabled:opacity-50 transition"
                    style={{ backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }}
                  >
                    Approve &amp; Execute
                  </button>
                </div>
              ))}
              {pendingApprovals.length === 0 && (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--ops-ink-3)' }}>
                  No pending approvals
                </div>
              )}
            </div>
          </div>

          {/* Column 2: In Progress */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 min-w-0 min-h-[260px] overflow-hidden"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3 shrink-0">
              <span className="ark-mono text-[11px] flex items-center gap-1.5" style={{ color: 'var(--ops-ink-2)' }}>
                <Clock className="w-3.5 h-3.5" /> In Progress
              </span>
              <span
                className="ark-mono text-[11px] px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--ops-panel-2)', color: 'var(--ops-ink)' }}
              >
                {inProgress.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {inProgress.map(({ ticket, incident }) => (
                <button
                  type="button"
                  key={ticket.id}
                  onClick={() => onSelectIncident(incident.id)}
                  className="w-full text-left p-3.5 rounded-2xl border transition space-y-2 hover:opacity-90"
                  style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="ark-mono text-[10px] truncate" style={{ color: 'var(--ops-ink-3)' }}>
                      {incident.displayMeta.scopeLabel}
                    </span>
                    {ticket.urgency === 'urgent' && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: 'var(--ops-urgent)' }}
                      />
                    )}
                  </div>
                  <div className="text-sm font-medium leading-snug">{ticket.title}</div>
                  <div className="flex items-center justify-between text-[11px] pt-0.5" style={{ color: 'var(--ops-ink-2)' }}>
                    <span
                      className="ark-mono text-[10px] px-2 py-0.5 rounded-md border"
                      style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
                    >
                      {teamLabel(ticket.ownerTeam)}
                    </span>
                    <span>{ticket.assignedPerson?.split(' ')[0]}</span>
                  </div>
                </button>
              ))}
              {inProgress.length === 0 && (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--ops-ink-3)' }}>
                  No active tasks for this filter
                </div>
              )}
            </div>
          </div>

          {/* Column 3: Blocked / Waiting */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 min-w-0 min-h-[260px] overflow-hidden"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3 shrink-0">
              <span className="ark-mono text-[11px] flex items-center gap-1.5" style={{ color: 'var(--ops-urgent)' }}>
                <AlertOctagon className="w-3.5 h-3.5" /> Blocked / Waiting
              </span>
              <span
                className="ark-mono text-[11px] px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--ops-urgent-soft)', color: 'var(--ops-urgent)' }}
              >
                {blockedOrWaiting.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {blockedOrWaiting.map(({ ticket, incident }) => {
                const meta = blockedStatusMeta(ticket, incident.replanCount);
                return (
                  <button
                    type="button"
                    key={ticket.id}
                    onClick={() => onSelectIncident(incident.id)}
                    className="w-full text-left p-3.5 rounded-2xl border transition space-y-2 hover:opacity-90"
                    style={{ backgroundColor: meta.bg, borderColor: meta.border }}
                  >
                    <div className="ark-mono text-[10px]" style={{ color: meta.ink }}>
                      {incident.displayMeta.scopeLabel} · {meta.label}
                    </div>
                    <div className="text-sm font-medium leading-snug">{ticket.title}</div>
                    {ticket.blockedBy && (
                      <div className="text-xs" style={{ color: 'var(--ops-ink-2)' }}>
                        {ticket.blockedBy}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] pt-0.5" style={{ color: 'var(--ops-ink-2)' }}>
                      <span
                        className="ark-mono text-[10px] px-2 py-0.5 rounded-md border"
                        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
                      >
                        {teamLabel(ticket.ownerTeam)}
                      </span>
                      <span>{ticket.assignedPerson?.split(' ')[0]}</span>
                    </div>
                  </button>
                );
              })}
              {blockedOrWaiting.length === 0 && (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--ops-ink-3)' }}>
                  Nothing blocked — open Test &amp; Replay and jump to 17:00 to watch dynamic re-planning.
                </div>
              )}
            </div>
          </div>

          {/* Column 4: Done */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 min-w-0 min-h-[260px] overflow-hidden"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3 shrink-0">
              <span className="ark-mono text-[11px] flex items-center gap-1.5" style={{ color: 'var(--ops-ok)' }}>
                <CheckCircle2 className="w-3.5 h-3.5" /> Done
              </span>
              <span
                className="ark-mono text-[11px] px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--ops-ok-soft)', color: 'var(--ops-ok)' }}
              >
                {done.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {done.map(({ ticket, incident }) => (
                <button
                  type="button"
                  key={ticket.id}
                  onClick={() => onSelectIncident(incident.id)}
                  className="w-full text-left p-3.5 rounded-2xl border transition space-y-1.5 opacity-85 hover:opacity-100"
                  style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
                >
                  <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                    {incident.displayMeta.scopeLabel}
                  </div>
                  <div className="text-sm line-through leading-snug" style={{ color: 'var(--ops-ink-2)' }}>
                    {ticket.title}
                  </div>
                  <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ok)' }}>
                    {teamLabel(ticket.ownerTeam)}
                  </div>
                </button>
              ))}
              {done.length === 0 && (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--ops-ink-3)' }}>
                  Completed tasks appear here
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
