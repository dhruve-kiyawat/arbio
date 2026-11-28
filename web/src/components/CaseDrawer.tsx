/**
 * Arbio Ark Case Focus Drawer / Panel (Light & Dark Theme)
 *
 * Official Arbio monochrome + #ddf299 electric lime aesthetic:
 *   - Crisp headline, guest pills, 3-step Close Guard bar (Verify -> Tell Guest -> Close)
 *   - Decision Card (Approvals & Process 10 Relocation Saga Commit/Rollback)
 *   - Guest-Safe Update + 1-click Gemini Draft
 *   - Simple Team Checklist + collapsed Internal Details accordion
 */

import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { IncidentDetail, TurnoverLockRecord } from '../../../shared/types';
import { api } from '../api';
import { teamLabel } from '../labels';

interface Props {
  incident: IncidentDetail;
  turnoverLock?: TurnoverLockRecord;
  asModal?: boolean;
  onCloseDrawer?: () => void;
  onRefresh: () => Promise<void>;
  onInspectGuest: (rsvId: string) => void;
}

export const CaseDrawer: React.FC<Props> = ({
  incident,
  turnoverLock,
  asModal,
  onCloseDrawer,
  onRefresh,
  onInspectGuest,
}) => {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [closeBlockers, setCloseBlockers] = useState<string[] | null>(null);
  const [aiDraft, setAiDraft] = useState<{ draft: string; language: string } | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAiDraft(null);
    setCloseBlockers(null);
    setRejectingId(null);
    setOverrideReason('');
    setShowMore(false);
  }, [incident.id]);

  const toggleTicketDone = async (ticketId: string, currentlyDone: boolean) => {
    setBusy(true);
    try {
      await api.updateTicketStatus(ticketId, currentlyDone ? 'open' : 'done', 'Ops Lead');
      await onRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (approvalId: string) => {
    setBusy(true);
    try {
      await api.decideApproval(approvalId, 'approved', 'Ops Lead');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (approvalId: string) => {
    if (overrideReason.trim().length < 3) {
      alert('Enter a short reason for the team.');
      return;
    }
    setBusy(true);
    try {
      await api.decideApproval(approvalId, 'rejected', 'Ops Lead', overrideReason.trim());
      setRejectingId(null);
      setOverrideReason('');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRelocationConsent = async (accepted: boolean) => {
    setBusy(true);
    try {
      await api.resolveRelocationConsent(incident.id, accepted, 'Guest Comms');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    setBusy(true);
    try {
      await api.verifyFix(incident.id, 'Property Mgmt', 'Verified');
      setCloseBlockers(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleNotify = async () => {
    setBusy(true);
    try {
      await api.notifyGuest(incident.id, 'Guest Comms', aiDraft?.draft || incident.guestSafeStatus);
      setCloseBlockers(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async () => {
    setBusy(true);
    try {
      const res = await api.closeIncident(incident.id, 'Ops Lead');
      if (!res.closed) setCloseBlockers(res.closeCheck.blockers);
      else {
        setCloseBlockers(null);
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDraftReply = async () => {
    const rsvId = incident.affectedReservationIds[0];
    if (!rsvId) return;
    setBusy(true);
    try {
      const res = await api.draftGuestReply(rsvId, incident.id);
      setAiDraft({ draft: res.draft, language: res.language });
    } finally {
      setBusy(false);
    }
  };

  const pendingApprovals = incident.approvals.filter((a) => a.status === 'pending');
  const activeHolds = (incident.unitHolds || []).filter((h) => h.status === 'held');

  const content = (
    <div className="space-y-6" style={{ color: 'var(--ops-ink)' }}>
      {/* Top Header */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="ark-mono text-[10px] px-2.5 py-0.5 rounded-full font-semibold"
                style={
                  incident.severity === 'urgent'
                    ? { backgroundColor: 'var(--ops-urgent-soft)', color: 'var(--ops-urgent)' }
                    : incident.severity === 'high'
                      ? { backgroundColor: 'var(--ops-high-soft)', color: 'var(--ops-high)' }
                      : { backgroundColor: 'var(--ops-info-soft)', color: 'var(--ops-info)' }
                }
              >
                {incident.severity}
              </span>
              <span className="ark-mono text-[11px]" style={{ color: 'var(--ops-ink-2)' }}>
                {incident.displayMeta.scopeLabel}
                {incident.displayMeta.city ? ` · ${incident.displayMeta.city}` : ''}
              </span>
              {incident.replanCount > 0 && (
                <span
                  className="ark-mono text-[10px] px-2.5 py-0.5 rounded-full font-semibold"
                  style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
                >
                  Auto Re-Planned
                </span>
              )}
            </div>
            <h2 className="text-2xl font-normal tracking-tight leading-snug">{incident.title}</h2>
          </div>

          {asModal && onCloseDrawer && (
            <button
              onClick={onCloseDrawer}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0 transition hover:opacity-75"
              style={{ backgroundColor: 'var(--ops-panel-2)', color: 'var(--ops-ink)' }}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Affected Guests */}
        <div className="flex flex-wrap items-center gap-2">
          {incident.displayMeta.guestNames.map((g) => (
            <button
              key={g.reservationId}
              onClick={() => onInspectGuest(g.reservationId)}
              className="px-3 py-1.5 rounded-full border text-xs flex items-center gap-1.5 transition hover:opacity-80"
              style={{
                backgroundColor: 'var(--ops-panel)',
                borderColor: 'var(--ops-line-2)',
                color: 'var(--ops-ink)',
              }}
            >
              <User className="w-3.5 h-3.5 opacity-60" />
              <span className="font-medium">{g.guestName}</span>
              <span style={{ color: 'var(--ops-ink-3)' }}>· {g.unitName}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Visual 3-Step Close Guard Bar */}
      <div
        className="p-2.5 rounded-2xl border flex flex-wrap items-center gap-2"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        <button
          disabled={busy || incident.status === 'closed'}
          onClick={handleVerify}
          className="flex-1 min-w-[130px] py-2 px-3 rounded-full ark-mono text-[11px] flex items-center justify-center gap-1.5 transition"
          style={
            incident.fixVerifiedAt
              ? { backgroundColor: 'var(--ops-ok-soft)', color: 'var(--ops-ok)', fontWeight: 600 }
              : {
                  backgroundColor: 'var(--ops-panel-2)',
                  color: 'var(--ops-ink)',
                  border: '1px solid var(--ops-line)',
                }
          }
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {incident.fixVerifiedAt ? '1. Verified ✓' : '1. Verify Fix'}
        </button>
        <button
          disabled={busy || incident.status === 'closed'}
          onClick={handleNotify}
          className="flex-1 min-w-[130px] py-2 px-3 rounded-full ark-mono text-[11px] flex items-center justify-center gap-1.5 transition"
          style={
            incident.guestNotifiedAfterFixAt
              ? { backgroundColor: 'var(--ops-ok-soft)', color: 'var(--ops-ok)', fontWeight: 600 }
              : {
                  backgroundColor: 'var(--ops-panel-2)',
                  color: 'var(--ops-ink)',
                  border: '1px solid var(--ops-line)',
                }
          }
        >
          <Send className="w-3.5 h-3.5" />
          {incident.guestNotifiedAfterFixAt ? '2. Told Guest ✓' : '2. Tell Guest'}
        </button>
        <button
          disabled={busy || incident.status === 'closed'}
          onClick={handleClose}
          className="flex-1 min-w-[130px] py-2 px-3 rounded-full ark-mono text-[11px] flex items-center justify-center gap-1.5 transition"
          style={
            incident.status === 'closed'
              ? { backgroundColor: 'var(--ops-ok)', color: '#ffffff', fontWeight: 600 }
              : incident.closeCheck.canClose
                ? { backgroundColor: 'var(--ops-lime)', color: '#121212', fontWeight: 600 }
                : {
                    backgroundColor: 'var(--ops-panel-2)',
                    color: 'var(--ops-ink-3)',
                    border: '1px solid var(--ops-line)',
                  }
          }
        >
          {incident.closeCheck.canClose || incident.status === 'closed' ? (
            <CheckCircle2 className="w-3.5 h-3.5" />
          ) : (
            <Lock className="w-3.5 h-3.5" />
          )}
          {incident.status === 'closed' ? 'Closed' : '3. Close Case'}
        </button>
      </div>

      {closeBlockers && closeBlockers.length > 0 && (
        <div
          className="p-3.5 rounded-2xl border text-xs space-y-1"
          style={{
            backgroundColor: 'var(--ops-high-soft)',
            borderColor: 'var(--ops-high)',
            color: 'var(--ops-ink)',
          }}
        >
          <div className="ark-mono text-[10px] font-semibold" style={{ color: 'var(--ops-high)' }}>
            Close Guard Blockers
          </div>
          {closeBlockers.map((b, i) => (
            <div key={i}>• {b}</div>
          ))}
        </div>
      )}

      {/* Turnover Timeline */}
      {turnoverLock && (
        <div
          className="p-4 rounded-2xl border text-xs space-y-1"
          style={{
            backgroundColor: 'var(--ops-info-soft)',
            borderColor: 'var(--ops-info)',
          }}
        >
          <div className="ark-mono text-[10px] font-semibold" style={{ color: 'var(--ops-info)' }}>
            Turnover Lock · Out {turnoverLock.checkoutTime} → Clean {turnoverLock.earliestCleanStart} → Ready{' '}
            {turnoverLock.earliestReadyTime}
          </div>
          {turnoverLock.conflicts.map((c, i) => (
            <div key={i}>• {c}</div>
          ))}
        </div>
      )}

      {/* Prominent Decision Cards (Approvals & Process 10 Relocation Hold) */}
      {(pendingApprovals.length > 0 || activeHolds.length > 0) && (
        <div className="space-y-3">
          {activeHolds.map((h) => (
            <div
              key={h.id}
              className="p-5 rounded-2xl border-2 space-y-3"
              style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
            >
              <span className="ark-eyebrow-dot">Process 10 Relocation Hold</span>
              <div className="text-sm font-medium">
                Alternative apartment held ({h.startDate} → {h.endDate}) — Did the guest accept?
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={busy}
                  onClick={() => handleRelocationConsent(true)}
                  className="px-4 py-2 rounded-full ark-mono text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }}
                >
                  Commit Move &amp; Send Guide
                </button>
                <button
                  disabled={busy}
                  onClick={() => handleRelocationConsent(false)}
                  className="px-4 py-2 rounded-full border ark-mono text-[11px]"
                  style={{ borderColor: 'var(--ops-urgent)', color: 'var(--ops-urgent)' }}
                >
                  Rollback Hold &amp; Refund
                </button>
              </div>
            </div>
          ))}

          {pendingApprovals.map((apr) => (
            <div
              key={apr.id}
              className="p-5 rounded-2xl border-2 space-y-3"
              style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-ink)' }}
            >
              <div>
                <span className="ark-eyebrow-dot">{teamLabel(apr.requiredTeam)} · Approval Required</span>
                <div className="text-base font-medium mt-1">{apr.title}</div>
                <p className="text-xs mt-1" style={{ color: 'var(--ops-ink-2)' }}>
                  {apr.reason}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  disabled={busy}
                  onClick={() => handleApprove(apr.id)}
                  className="px-5 py-2 rounded-full ark-mono text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }}
                >
                  Approve &amp; Execute
                </button>
                <button
                  disabled={busy}
                  onClick={() => setRejectingId(rejectingId === apr.id ? null : apr.id)}
                  className="px-4 py-2 rounded-full border ark-mono text-[11px]"
                  style={{ borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
                >
                  Decline
                </button>
              </div>

              {rejectingId === apr.id && (
                <div className="flex gap-2 pt-1">
                  <input
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Reason / override instruction..."
                    className="flex-1 px-3 py-2 rounded-xl border text-xs"
                    style={{
                      backgroundColor: 'var(--ops-panel)',
                      borderColor: 'var(--ops-line-2)',
                      color: 'var(--ops-ink)',
                    }}
                  />
                  <button
                    onClick={() => handleReject(apr.id)}
                    className="px-4 py-2 rounded-full ark-mono text-[11px] font-semibold text-white"
                    style={{ backgroundColor: 'var(--ops-urgent)' }}
                  >
                    Confirm
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Guest-Safe Update Card */}
      <div
        className="p-5 rounded-2xl border space-y-3"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="ark-eyebrow-dot">Guest-Safe Projection (Layer 1)</span>
          {incident.affectedReservationIds.length > 0 && (
            <button
              disabled={busy}
              onClick={handleDraftReply}
              className="px-3.5 py-1.5 rounded-full ark-mono text-[10px] font-semibold flex items-center gap-1.5 transition"
              style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
            >
              <Sparkles className="w-3 h-3" /> Draft with Gemini
            </button>
          )}
        </div>
        <p className="text-sm leading-relaxed" style={{ color: 'var(--ops-ink-2)' }}>
          {incident.guestSafeStatus}
        </p>
        {aiDraft && (
          <div
            className="p-4 rounded-xl border text-sm whitespace-pre-line space-y-1.5"
            style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
          >
            <div className="ark-mono text-[10px] font-semibold">
              Gemini Draft ({aiDraft.language.toUpperCase()}) · Zero internal notes leaked
            </div>
            <div>{aiDraft.draft}</div>
          </div>
        )}
      </div>

      {/* Team Tasks */}
      <div className="space-y-2.5">
        <span className="ark-eyebrow-dot">Team Checklist ({incident.tickets.length})</span>
        <div
          className="rounded-2xl border divide-y overflow-hidden"
          style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
        >
          {incident.tickets.map((t) => {
            const isDone = t.status === 'done';
            const isBlocked = t.status === 'blocked' || t.status === 'verification_failed';
            return (
              <div
                key={t.id}
                className="p-4 flex items-start gap-3.5 border-b last:border-b-0"
                style={{ borderColor: 'var(--ops-line)' }}
              >
                <button
                  disabled={busy}
                  onClick={() => toggleTicketDone(t.id, isDone)}
                  className="mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition"
                  style={
                    isDone
                      ? { backgroundColor: 'var(--ops-ink)', borderColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }
                      : isBlocked
                        ? { borderColor: 'var(--ops-urgent)', backgroundColor: 'var(--ops-urgent-soft)' }
                        : { borderColor: 'var(--ops-line-2)' }
                  }
                >
                  {isDone && <Check className="w-3.5 h-3.5" />}
                </button>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className={`text-sm font-medium ${isDone ? 'line-through opacity-50' : ''}`}>
                    {t.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--ops-ink-2)' }}>
                    <span
                      className="ark-mono text-[10px] px-2 py-0.5 rounded-md border"
                      style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
                    >
                      {teamLabel(t.ownerTeam)}
                    </span>
                    {t.assignedPerson && <span>{t.assignedPerson}</span>}
                    {isBlocked && (
                      <span style={{ color: 'var(--ops-urgent)' }}>· {t.blockedBy || 'Needs attention'}</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Collapsed Internal Details */}
      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        <button
          onClick={() => setShowMore(!showMore)}
          className="w-full px-4 py-3 flex items-center justify-between ark-mono text-[11px] transition"
          style={{ color: 'var(--ops-ink-2)' }}
        >
          <span className="flex items-center gap-1.5">
            {showMore ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            Internal notes, guardrails &amp; outbound syncs ({incident.outboundSyncs.length})
          </span>
        </button>

        {showMore && (
          <div
            className="p-4 border-t space-y-4 text-xs"
            style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)', color: 'var(--ops-ink-2)' }}
          >
            <div>
              <div className="ark-mono text-[10px] mb-1" style={{ color: 'var(--ops-ink)' }}>
                Internal Context (Hidden from Guest)
              </div>
              <p className="whitespace-pre-line">{incident.internalSummary}</p>
            </div>
            {incident.policyWarnings.length > 0 && (
              <div>
                <div className="ark-mono text-[10px] mb-1" style={{ color: 'var(--ops-ink)' }}>
                  Active Guardrails
                </div>
                {incident.policyWarnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}
            <div>
              <div className="ark-mono text-[10px] mb-1" style={{ color: 'var(--ops-ink)' }}>
                Outbound Syncs (Linear, Conduit, Channel Manager)
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {incident.outboundSyncs.map((s) => (
                  <div
                    key={s.id}
                    className="p-2 rounded-lg border font-mono text-[11px]"
                    style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
                  >
                    [{s.system}] {s.method} {s.endpoint}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div
        className="fixed inset-0 z-40 backdrop-blur-sm flex justify-end"
        style={{ backgroundColor: 'rgba(18,18,18,0.45)' }}
        onClick={onCloseDrawer}
      >
        <div
          className="w-full max-w-2xl h-full overflow-y-auto p-6 shadow-2xl border-l ark-canvas"
          style={{ borderColor: 'var(--ops-line)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {content}
        </div>
      </div>
    );
  }

  return (
    <main className="flex-1 overflow-y-auto ark-canvas p-8">
      <div className="max-w-3xl mx-auto">{content}</div>
    </main>
  );
};
