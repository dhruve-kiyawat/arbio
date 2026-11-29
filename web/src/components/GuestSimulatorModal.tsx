/**
 * Arbio Ark Guest Message Simulator Modal (Light & Dark Theme)
 */

import React, { useEffect, useState } from 'react';
import { X, Send, ShieldCheck, ShieldAlert } from 'lucide-react';
import { api, type ReservationSummary } from '../api';
import type { CompiledGuestContext } from '../../../shared/types';

interface Props {
  reservations: ReservationSummary[];
  onClose: () => void;
  onEventIngested: (incidentId?: string) => Promise<void>;
}

export const GuestSimulatorModal: React.FC<Props> = ({ reservations, onClose, onEventIngested }) => {
  const [selectedRsv, setSelectedRsv] = useState<string>('rsv-198d6c3f0eda');
  const [text, setText] = useState('Hi! Is everything warm and ready for my late check-in tonight?');
  const [useAi, setUseAi] = useState(true);
  const [context, setContext] = useState<CompiledGuestContext | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedRsv) return;
    api.getContext(selectedRsv).then(setContext).catch(() => setContext(null));
  }, [selectedRsv]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSend = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setResult(null);
    setErrorMsg(null);
    try {
      const out = await api.simulateGuestMessage({
        reservationResourceId: selectedRsv,
        text: text.trim(),
        useAiExtraction: useAi,
      });
      if (out.guestContext) setContext(out.guestContext);
      setResult(`Message logged and linked to case "${out.incident?.title || 'New case'}".`);
      await onEventIngested(out.incident?.id);
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to send simulated guest message.');
    } finally {
      setBusy(false);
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
        aria-label="Simulate Guest Message"
        className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-[20px] border shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)', color: 'var(--ops-ink)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--ops-line)' }}
        >
          <div>
            <span className="ark-eyebrow-dot">Layer 1 → Layer 3 Intake Test</span>
            <h2 className="text-lg font-medium mt-0.5">Simulate Guest Message</h2>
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

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-2)' }}>
              Guest &amp; Apartment
            </label>
            <select
              value={selectedRsv}
              onChange={(e) => setSelectedRsv(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border text-xs"
              style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
            >
              {reservations.map((r) => (
                <option key={r.resource_id} value={r.resource_id}>
                  {r.guest_name} ({r.guest_language.toUpperCase()}) — {r.unit_name} ({r.arrival_date} → {r.departure_date})
                </option>
              ))}
            </select>
          </div>

          {context && (
            <div
              className="p-3.5 rounded-2xl border text-xs space-y-1"
              style={
                context.autoReplyPermit.allowed
                  ? { backgroundColor: 'var(--ops-ok-soft)', borderColor: 'var(--ops-ok)', color: 'var(--ops-ink)' }
                  : { backgroundColor: 'var(--ops-urgent-soft)', borderColor: 'var(--ops-urgent)', color: 'var(--ops-ink)' }
              }
            >
              <div className="font-medium flex items-center gap-1.5">
                {context.autoReplyPermit.allowed ? (
                  <>
                    <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--ops-ok)' }} />
                    Auto-reply chatbot is ALLOWED for this guest
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-4 h-4 shrink-0" style={{ color: 'var(--ops-urgent)' }} />
                    Auto-reply chatbot is PAUSED — human agent required
                  </>
                )}
              </div>
              {context.autoReplyPermit.blockedReasons.map((r, i) => (
                <div key={i} style={{ color: 'var(--ops-ink-2)' }}>
                  • {r}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="ark-mono text-[10px]" style={{ color: 'var(--ops-ink-2)' }}>
              Message (English, German, French, Italian…)
            </label>
            <textarea
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Write a guest message to test intake & permit checks..."
              className="w-full px-3 py-2.5 rounded-xl border text-xs"
              style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink)' }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--ops-ink-2)' }}>
              <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} />
              Classify with Gemini / LangChain
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={handleSend}
              className="px-5 py-2.5 rounded-full ark-mono text-[11px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
              style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
            >
              <Send className="w-3.5 h-3.5" />
              Send Message
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl border text-xs"
              style={{ backgroundColor: 'var(--ops-urgent-soft)', borderColor: 'var(--ops-urgent)' }}
            >
              {errorMsg}
            </div>
          )}

          {result && (
            <div
              role="status"
              className="p-3 rounded-xl border text-xs"
              style={{ backgroundColor: 'var(--ops-lime-soft)', borderColor: 'var(--ops-lime-border)' }}
            >
              {result}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
