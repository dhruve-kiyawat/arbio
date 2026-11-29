/**
 * Arbio Ark Truth & RAG Inspector Modal (Light & Dark Theme)
 *
 * Shows technical judges how Layer 3 reconciles facts & prevents stale RAG hallucinations:
 *   - Verified Facts for any apartment (with outdated notes highlighted)
 *   - Side-by-side Naive MongoDB Vector RAG vs. Layer 3 Truth-Reconciled LangChain RAG
 *   - 1-click Knowledge Base self-healing patch
 */

import React, { useEffect, useState } from 'react';
import { X, CheckCircle2, Sparkles, Search, AlertTriangle } from 'lucide-react';
import { api, type ReservationSummary } from '../api';
import type { CompiledGuestContext, RagComparisonResult } from '../../../shared/types';

interface Props {
  reservations: ReservationSummary[];
  initialReservationId?: string;
  onClose: () => void;
  onPatched: () => Promise<void>;
}

export const ContextInspectorModal: React.FC<Props> = ({
  reservations,
  initialReservationId,
  onClose,
  onPatched,
}) => {
  const [rsvId, setRsvId] = useState(
    initialReservationId || reservations[0]?.resource_id || 'rsv-c3c3c18f9dec'
  );
  const [ctx, setCtx] = useState<CompiledGuestContext | null>(null);
  const [ragQuery, setRagQuery] = useState('Morning, the internet is down since 8:30, which router do I restart?');
  const [ragResult, setRagResult] = useState<RagComparisonResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = async (id: string, q: string) => {
    setErrorMsg(null);
    try {
      const [c, r] = await Promise.all([api.getContext(id), api.compareRag(id, q)]);
      setCtx(c);
      setRagResult(r);
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to load verified context.');
    }
  };

  useEffect(() => {
    if (initialReservationId) setRsvId(initialReservationId);
  }, [initialReservationId]);

  useEffect(() => {
    if (rsvId) loadAll(rsvId, ragQuery);
  }, [rsvId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handlePatch = async (conflictId: string) => {
    setErrorMsg(null);
    try {
      await api.patchConflictKb(conflictId, 'Property Mgmt');
      await loadAll(rsvId, ragQuery);
      await onPatched();
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to patch stale KB note.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 backdrop-blur-sm flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(18,18,18,0.5)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Verified Facts and Truth-Checked RAG"
        className="w-full max-w-4xl max-h-[88vh] rounded-[20px] border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)', color: 'var(--ops-ink)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--ops-line)' }}
        >
          <div>
            <span className="ark-eyebrow-dot">Layer 3 Grounded Context Compiler</span>
            <h2 className="text-lg font-medium mt-0.5">Verified Facts &amp; Truth-Checked RAG</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center hover:opacity-75"
            style={{ backgroundColor: 'var(--ops-panel-2)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className="px-5 py-3 border-b flex items-center gap-3 shrink-0"
          style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
        >
          <select
            value={rsvId}
            onChange={(e) => setRsvId(e.target.value)}
            aria-label="Select reservation to inspect"
            className="flex-1 px-3 py-2 rounded-xl border text-xs"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
          >
            {reservations.map((r) => (
              <option key={r.resource_id} value={r.resource_id}>
                {r.guest_name} ({r.guest_language.toUpperCase()}) — {r.unit_name}
              </option>
            ))}
          </select>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mx-5 mt-4 p-3 rounded-xl border text-xs shrink-0"
            style={{ backgroundColor: 'var(--ops-urgent-soft)', borderColor: 'var(--ops-urgent)' }}
          >
            {errorMsg}
          </div>
        )}

        {ctx && (
          <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
            {/* Key Apartment Snapshot */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div
                className="p-3.5 rounded-2xl border space-y-1"
                style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
              >
                <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                  Apartment &amp; Building
                </div>
                <div className="font-medium text-sm">{ctx.unit.name}</div>
                <div style={{ color: 'var(--ops-ink-2)' }}>
                  {ctx.unit.buildingName} · {ctx.unit.city}
                </div>
                <div style={{ color: 'var(--ops-ink-3)' }}>
                  Max guests: {ctx.unit.maxOccupancy} · Pets allowed: {ctx.unit.maxPetsAllowed}
                </div>
              </div>

              <div
                className="p-3.5 rounded-2xl border space-y-1"
                style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
              >
                <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                  Live Wi-Fi &amp; Equipment
                </div>
                <div className="font-medium text-sm" style={{ color: 'var(--ops-ok)' }}>
                  {ctx.unit.wifiDetails?.ssid || 'N/A'}
                </div>
                <div style={{ color: 'var(--ops-ink-2)' }}>
                  {ctx.unit.wifiDetails?.instructions || ctx.unit.wifiDetails?.routerLocation}
                </div>
                {ctx.unit.degradedAmenities.length > 0 && (
                  <div className="font-medium" style={{ color: 'var(--ops-urgent)' }}>
                    Out of order: {ctx.unit.degradedAmenities.map((a) => a.name).join(', ')}
                  </div>
                )}
              </div>

              <div
                className="p-3.5 rounded-2xl border space-y-1"
                style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
              >
                <div className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-3)' }}>
                  Chatbot Safety Gate
                </div>
                <div
                  className="font-medium text-sm"
                  style={{ color: ctx.autoReplyPermit.allowed ? 'var(--ops-ok)' : 'var(--ops-urgent)' }}
                >
                  {ctx.autoReplyPermit.allowed ? 'Auto-reply allowed' : 'Auto-reply paused'}
                </div>
                <div style={{ color: 'var(--ops-ink-2)' }}>
                  {ctx.autoReplyPermit.blockedReasons[0] || 'No active urgent or building-wide blockers.'}
                </div>
              </div>
            </div>

            {/* Detected Contradictions */}
            {ctx.conflicts.length > 0 && (
              <div className="space-y-2">
                <span className="ark-eyebrow-dot">Outdated Notes &amp; Contradictions</span>
                {ctx.conflicts.map((c) => (
                  <div
                    key={c.id}
                    className="p-3.5 rounded-2xl border flex items-start justify-between gap-3"
                    style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
                  >
                    <div className="space-y-1">
                      <div className="font-medium" style={{ color: 'var(--ops-ok)' }}>
                        ✓ True now: {c.authoritativeSummary}
                      </div>
                      <div className="line-through" style={{ color: 'var(--ops-ink-3)' }}>
                        ✗ Outdated: {c.conflictingSummary}
                      </div>
                    </div>
                    {!c.resolved && c.proposedKnowledgePatch ? (
                      <button
                        type="button"
                        onClick={() => handlePatch(c.id)}
                        className="shrink-0 px-3.5 py-1.5 rounded-full ark-mono text-[10px] font-semibold flex items-center gap-1"
                        style={{ backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }}
                      >
                        <Sparkles className="w-3 h-3" /> Patch KB
                      </button>
                    ) : (
                      <span className="ark-mono text-[10px] font-semibold" style={{ color: 'var(--ops-ok)' }}>
                        {c.resolved ? 'Patched ✓' : 'Flagged'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Side-by-Side RAG Comparison */}
            <div
              className="p-4 rounded-2xl border space-y-3"
              style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
            >
              <div className="flex items-center justify-between">
                <span className="ark-eyebrow-dot flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5" />
                  Naive Vector Search vs. Layer 3 Truth-Checked Search
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  value={ragQuery}
                  onChange={(e) => setRagQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') loadAll(rsvId, ragQuery);
                  }}
                  className="flex-1 px-3 py-2 rounded-xl border text-xs"
                  style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
                  placeholder="Ask a guest question (e.g. internet down, washing machine, dog)…"
                />
                <button
                  type="button"
                  onClick={() => loadAll(rsvId, ragQuery)}
                  className="px-4 py-2 rounded-full ark-mono text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
                >
                  Compare
                </button>
              </div>
              {ragResult && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div
                    className="p-3.5 rounded-2xl border space-y-2"
                    style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-urgent)' }}
                  >
                    <div className="ark-mono text-[10px] font-semibold" style={{ color: 'var(--ops-urgent)' }}>
                      Naive Vector RAG (Includes Stale Notes)
                    </div>
                    {ragResult.naiveVectorHits.map((h) => (
                      <div
                        key={h.documentId}
                        className="p-2.5 rounded-xl border"
                        style={
                          h.quarantined
                            ? { backgroundColor: 'var(--ops-urgent-soft)', borderColor: 'var(--ops-urgent)' }
                            : { backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }
                        }
                      >
                        <div className="font-medium flex items-center justify-between gap-2">
                          <span>{h.title}</span>
                          {h.quarantined && (
                            <span
                              className="ark-mono text-[10px] font-semibold flex items-center gap-0.5 shrink-0"
                              style={{ color: 'var(--ops-urgent)' }}
                            >
                              <AlertTriangle className="w-3 h-3" /> Stale
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] line-clamp-2 mt-0.5" style={{ color: 'var(--ops-ink-2)' }}>
                          {h.snippet}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div
                    className="p-3.5 rounded-2xl border space-y-2"
                    style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-ok)' }}
                  >
                    <div className="ark-mono text-[10px] font-semibold" style={{ color: 'var(--ops-ok)' }}>
                      Layer 3 Truth-Checked RAG ({ragResult.quarantinedCount} Stale Stripped)
                    </div>
                    {ragResult.reconciledSafeHits.map((h) => (
                      <div
                        key={h.documentId}
                        className="p-2.5 rounded-xl border"
                        style={{ backgroundColor: 'var(--ops-ok-soft)', borderColor: 'var(--ops-line)' }}
                      >
                        <div className="font-medium flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ops-ok)' }} />
                          <span>{h.title}</span>
                        </div>
                        <div className="text-[11px] line-clamp-2 mt-0.5" style={{ color: 'var(--ops-ink-2)' }}>
                          {h.snippet}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
