/**
 * Arbio Ark 4-Column Live Team Board (Layer 3 · Execution & Approvals Kanban)
 *
 * Official Arbio monochrome + #ddf299 electric lime aesthetic (Light & Dark themes).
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
}

const TEAMS = [
  { id: 'all', label: 'All Teams' },
  { id: 'property_management_de', label: 'PM Berlin' },
  { id: 'property_management_at', label: 'PM Vienna' },
  { id: 'guest_comm_de_at', label: 'Guest Comms' },
  { id: 'guest_experience', label: 'Guest Experience' },
  { id: 'central_ops', label: 'Central Ops' },
  { id: 'CleanCrew Berlin', label: 'Cleaners (DE)' },
  { id: 'Sauber & Co Wien', label: 'Cleaners (AT)' },
];

export const TeamBoardView: React.FC<Props> = ({ incidents, onSelectIncident, onRefresh }) => {
  const [team, setTeam] = useState('all');
  const [busyId, setBusyId] = useState<string | null>(null);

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
  const blocked = allTickets.filter(
    (x) =>
      x.ticket.status === 'blocked' ||
      x.ticket.status === 'verification_failed' ||
      x.ticket.status === 'waiting_owner'
  );
  const done = allTickets.filter((x) => x.ticket.status === 'done');

  const quickApprove = async (e: React.MouseEvent, approvalId: string) => {
    e.stopPropagation();
    setBusyId(approvalId);
    try {
      await api.decideApproval(approvalId, 'approved', 'Ops Lead');
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden ark-canvas">
      {/* Ark Filter Strip */}
      <div
        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {TEAMS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTeam(t.id)}
              className="px-3 py-1 rounded-full ark-mono text-[10px] transition"
              style={
                team === t.id
                  ? { backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)', fontWeight: 600 }
                  : {
                      backgroundColor: 'var(--ops-panel-2)',
                      color: 'var(--ops-ink-2)',
                      border: '1px solid var(--ops-line)',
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

      {/* 4 Columns */}
      <div className="flex-1 overflow-x-auto p-5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 min-w-[860px] h-full">
          {/* Column 1: Needs Decision */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 overflow-hidden"
            style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3">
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
                  onClick={() => onSelectIncident(incident.id)}
                  className="p-3.5 rounded-2xl border cursor-pointer transition space-y-2.5 hover:opacity-90"
                  style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line-2)' }}
                >
                  <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                    {incident.displayMeta.scopeLabel} · {teamLabel(approval.requiredTeam)}
                  </div>
                  <div className="text-sm font-medium leading-snug">{approval.title}</div>
                  <button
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
            className="flex flex-col rounded-[20px] border p-3.5 overflow-hidden"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3">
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
            </div>
          </div>

          {/* Column 3: Blocked / Re-Planned */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 overflow-hidden"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3">
              <span className="ark-mono text-[11px] flex items-center gap-1.5" style={{ color: 'var(--ops-urgent)' }}>
                <AlertOctagon className="w-3.5 h-3.5" /> Blocked / Re-Planned
              </span>
              <span
                className="ark-mono text-[11px] px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--ops-urgent-soft)', color: 'var(--ops-urgent)' }}
              >
                {blocked.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {blocked.map(({ ticket, incident }) => (
                <button
                  key={ticket.id}
                  onClick={() => onSelectIncident(incident.id)}
                  className="w-full text-left p-3.5 rounded-2xl border transition space-y-2 hover:opacity-90"
                  style={{ backgroundColor: 'var(--ops-urgent-soft)', borderColor: 'var(--ops-urgent)' }}
                >
                  <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-urgent)' }}>
                    {incident.displayMeta.scopeLabel} · {incident.replanCount > 0 ? 'Auto Re-Planned' : 'Blocked'}
                  </div>
                  <div className="text-sm font-medium leading-snug">{ticket.title}</div>
                  {ticket.blockedBy && (
                    <div className="text-xs" style={{ color: 'var(--ops-ink-2)' }}>
                      {ticket.blockedBy}
                    </div>
                  )}
                </button>
              ))}
              {blocked.length === 0 && (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--ops-ink-3)' }}>
                  Nothing blocked — open Test &amp; Replay and jump to 17:00 to watch dynamic re-planning.
                </div>
              )}
            </div>
          </div>

          {/* Column 4: Done */}
          <div
            className="flex flex-col rounded-[20px] border p-3.5 overflow-hidden"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div className="flex items-center justify-between px-1 pb-3">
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
                  key={ticket.id}
                  onClick={() => onSelectIncident(incident.id)}
                  className="w-full text-left p-3.5 rounded-2xl border transition space-y-1.5 opacity-80 hover:opacity-100"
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
