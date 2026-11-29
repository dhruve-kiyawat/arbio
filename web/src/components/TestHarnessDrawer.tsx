/**
 * Collapsible Test & Replay Harness Drawer (Arbio mock-nav pattern)
 *
 * Keeps all scenario testing, replay clock jumps, unseen email injection, RAG diffs,
 * and Sous teach-back rule inspection neatly separated from the minimal live product UI.
 */

import React, { useEffect, useState } from 'react';
import {
  X,
  Play,
  RotateCcw,
  Clock,
  Mail,
  MessageSquarePlus,
  SearchCheck,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import type { SystemSnapshotResponse } from '../../../shared/types';
import { api } from '../api';
import { formatSimTime } from '../labels';

interface Props {
  snapshot: SystemSnapshotResponse;
  sseVersion?: number;
  busy: boolean;
  onClose: () => void;
  onStep: () => void;
  onAdvance: (iso: string) => void;
  onReset: () => void;
  onOpenGuestSim: () => void;
  onOpenRagInspector: () => void;
  onEmailIngested: (incId?: string) => Promise<void>;
}

const TIME_STOPS = [
  { label: 'Sat 10:30 · Cleaning delay', iso: '2026-11-28T10:30:00+01:00' },
  { label: 'Sat 11:45 · €180 weekend callout', iso: '2026-11-28T11:45:00+01:00' },
  { label: 'Sat 13:30 · 50-min cleaning finish', iso: '2026-11-28T13:30:00+01:00' },
  { label: 'Sat 17:00 · Boiler part delayed (Re-plan)', iso: '2026-11-28T17:00:00+01:00' },
  { label: 'Sat 18:35 · Lock battery drops to 5%', iso: '2026-11-28T18:35:00+01:00' },
  { label: 'Sun 00:45 · Midnight arrival & night phone', iso: '2026-11-29T00:45:00+01:00' },
  { label: 'Fri 4 Dec · Full week replay', iso: '2026-12-04T16:00:00+01:00' },
];

type TeachBackDisplayRule = {
  id: string;
  agent?: string;
  actor?: string;
  reason?: string;
  title?: string;
  appliesTo?: string;
  proposedRule?: string;
  rule?: string;
  overrideSummary?: string;
  createdAt: string;
};

export const TestHarnessDrawer: React.FC<Props> = ({
  snapshot,
  sseVersion = 0,
  busy,
  onClose,
  onStep,
  onAdvance,
  onReset,
  onOpenGuestSim,
  onOpenRagInspector,
  onEmailIngested,
}) => {
  const { clock } = snapshot;
  const [emailSubject, setEmailSubject] = useState('Aufzug außer Betrieb — Hofgarten Residenz Wien');
  const [emailBody, setEmailBody] = useState(
    'Sehr geehrte Damen und Herren, der Aufzug im gesamten Hofgarten Gebäude ist bis Montag 14:00 außer Betrieb. Bitte informieren Sie Ihre Gäste.'
  );
  const [emailSending, setEmailSending] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [rules, setRules] = useState<TeachBackDisplayRule[]>([]);

  // Live refresh teach-back rules when opened, on SSE mutations, and after clock steps/reset
  useEffect(() => {
    let active = true;
    api
      .getTeachBackRules()
      .then((list) => {
        if (active) setRules(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [clock.currentTime, snapshot.incidents.length, snapshot.stats.pendingApprovals, sseVersion]);

  // Escape-to-close keyboard handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleInjectEmail = async () => {
    setEmailSending(true);
    setEmailFeedback(null);
    try {
      const out = await api.ingestEmail({
        fromName: 'HV Hausverwaltung',
        fromEmail: 'service@hv-wien.example',
        subject: emailSubject,
        body: emailBody,
      });
      setEmailFeedback({
        kind: 'ok',
        text: out.incident
          ? `Entity-matched & opened ${out.incident.primaryScopeType}-scope case: "${out.incident.title}"`
          : 'Email processed.',
      });
      await onEmailIngested(out.incident?.id);
    } catch (e: any) {
      setEmailFeedback({
        kind: 'error',
        text: e?.message || 'Unable to ingest email.',
      });
    } finally {
      setEmailSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" style={{ backgroundColor: 'rgba(18,18,18,0.45)' }}>
      <div className="absolute inset-0" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Simulation and Verification"
        className="relative z-10 w-full max-w-md h-full border-l flex flex-col overflow-hidden shadow-2xl"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)', color: 'var(--ops-ink)' }}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--ops-line)' }}
        >
          <div>
            <span className="ark-eyebrow-dot">Scenario Test &amp; Replay Harness</span>
            <h2 className="text-lg font-medium mt-1">Simulation &amp; Verification</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center hover:opacity-70"
            style={{ backgroundColor: 'var(--ops-panel-2)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* 1. Saturday Replay Clock */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="ark-eyebrow-dot">Replay Clock (Testing S01–S14)</span>
              <span className="ark-mono text-xs font-medium">{formatSimTime(clock.currentTime)}</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || !clock.nextScheduledEvent}
                onClick={onStep}
                className="flex-1 py-2.5 px-4 rounded-full ark-mono text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 transition"
                style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Next Event
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onReset}
                className="py-2.5 px-4 rounded-full border ark-mono text-xs flex items-center gap-1.5 transition"
                style={{ borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>

            {clock.nextScheduledEvent && (
              <div
                className="p-3 rounded-xl border text-xs"
                style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
              >
                <span className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                  Up next · {clock.nextScheduledEvent.at.slice(11, 16)}
                </span>
                <p className="mt-1 line-clamp-2" style={{ color: 'var(--ops-ink-2)' }}>
                  {clock.nextScheduledEvent.text}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-1.5">
              {TIME_STOPS.map((stop) => {
                const passed = clock.currentTime >= stop.iso;
                return (
                  <button
                    type="button"
                    key={stop.iso}
                    disabled={busy || passed}
                    onClick={() => onAdvance(stop.iso)}
                    className="w-full text-left px-3 py-2 rounded-xl border text-xs flex items-center justify-between transition disabled:opacity-40"
                    style={{
                      backgroundColor: passed ? 'transparent' : 'var(--ops-panel-2)',
                      borderColor: 'var(--ops-line)',
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 opacity-60" />
                      {stop.label}
                    </span>
                    {passed && <CheckCircle2 className="w-3.5 h-3.5" style={{ color: 'var(--ops-ok)' }} />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Quick Verification Tools */}
          <section className="space-y-2.5 pt-4 border-t" style={{ borderColor: 'var(--ops-line)' }}>
            <span className="ark-eyebrow-dot">Truth &amp; Intake Inspectors</span>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenRagInspector();
                }}
                className="w-full text-left p-3.5 rounded-2xl border flex items-center gap-3 transition hover:opacity-85"
                style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
              >
                <SearchCheck className="w-4 h-4 shrink-0" />
                <div>
                  <div className="text-xs font-medium">Naive RAG vs. Truth-Checked RAG</div>
                  <div className="text-[11px]" style={{ color: 'var(--ops-ink-3)' }}>
                    Inspect quarantined stale KB &amp; 1-click patch
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenGuestSim();
                }}
                className="w-full text-left p-3.5 rounded-2xl border flex items-center gap-3 transition hover:opacity-85"
                style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
              >
                <MessageSquarePlus className="w-4 h-4 shrink-0" />
                <div>
                  <div className="text-xs font-medium">Raw Guest Intake &amp; Permit Check</div>
                  <div className="text-[11px]" style={{ color: 'var(--ops-ink-3)' }}>
                    Test Layer 3 auto-reply locks &amp; LangChain extraction
                  </div>
                </div>
              </button>
            </div>
          </section>

          {/* 3. Inject Unseen Landlord / HV Email (Proves 100% Generality!) */}
          <section className="space-y-2.5 pt-4 border-t" style={{ borderColor: 'var(--ops-line)' }}>
            <span className="ark-eyebrow-dot">Inject Unseen Ops Email</span>
            <p className="text-xs" style={{ color: 'var(--ops-ink-2)' }}>
              Test brand-new plain-text emails not in S01–S14. EntityMatcher links them to the building and discovers all affected guests automatically.
            </p>
            <input
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              aria-label="Email subject"
              placeholder="Email subject..."
              className="w-full px-3 py-2 rounded-xl border text-xs"
              style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
            />
            <textarea
              rows={3}
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
              aria-label="Email body"
              placeholder="Email body..."
              className="w-full px-3 py-2 rounded-xl border text-xs"
              style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
            />
            <button
              type="button"
              disabled={emailSending}
              onClick={handleInjectEmail}
              className="w-full py-2.5 px-4 rounded-full ark-mono text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              style={{ backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }}
            >
              <Mail className="w-3.5 h-3.5" />
              Ingest Email into Layer 3
            </button>
            {emailFeedback && (
              <div
                role={emailFeedback.kind === 'error' ? 'alert' : 'status'}
                className="p-3 rounded-xl border text-xs"
                style={
                  emailFeedback.kind === 'error'
                    ? { backgroundColor: 'var(--ops-urgent-soft)', borderColor: 'var(--ops-urgent)' }
                    : { backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }
                }
              >
                {emailFeedback.text}
              </div>
            )}
          </section>

          {/* 4. Learned Teach-Back Rules from Sous (Layer 2 -> Layer 3) */}
          <section className="space-y-2.5 pt-4 border-t" style={{ borderColor: 'var(--ops-line)' }}>
            <span className="ark-eyebrow-dot">Sous Teach-Back Rule Candidates ({rules.length})</span>
            {rules.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--ops-ink-3)' }}>
                Override a compensation suggestion in Sous (e.g. Owen&apos;s case) to see captured playbook rules flow here live.
              </p>
            ) : (
              <div className="space-y-2">
                {rules.map((r) => {
                  const actor = r.agent || r.actor || 'Sous Agent';
                  const tag = r.reason || r.title || r.appliesTo || 'Playbook rule';
                  const body = r.proposedRule || r.rule || r.overrideSummary || '';
                  return (
                    <div
                      key={r.id}
                      className="p-3 rounded-xl border text-xs space-y-1"
                      style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
                    >
                      <div className="flex items-center justify-between gap-2 ark-mono text-[10px]">
                        <span className="flex items-center gap-1 shrink-0">
                          <Sparkles className="w-3 h-3" /> {actor}
                        </span>
                        <span className="truncate">{tag}</span>
                      </div>
                      <p>{body}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
};
