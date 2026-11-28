/**
 * Unified 3-Layer Live Stage (Built for Stage Demos in Front of 100+ People)
 *
 * Left Column: Real Arbio Guest Phone (Layer 1 · Front Desk on official Arbio reservation page)
 *   - Toggle between:
 *       1) "Live Demo (Any Guest)" — pick ANY real apartment/guest and type ANY unseen question/problem
 *          (hits real Layer 3 Grounded Context + Gemini + live SQLite Incident creation!)
 *       2) "Guided Scenarios" — run the 6 interactive guest walkthroughs (Anna, Daniel, Hoffmann, Henrik, Carlos, Owen)
 *
 * Right Column: Synchronized Layer 2 (Sous) & Layer 3 (Buildings / Team Board)
 *   - Updates LIVE in real time via SSE & BroadcastChannel as the guest interacts on the phone!
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Columns3,
  Headphones,
  Play,
  RotateCcw,
  Sparkles,
  Send,
} from 'lucide-react';
import type { ConflictRecord, SystemSnapshotResponse } from '../../../shared/types';
import type { PortfolioProperty, ReservationSummary } from '../api';
import { BuildingsView } from './BuildingsView';
import { TeamBoardView } from './TeamBoardView';

interface Props {
  portfolio: PortfolioProperty[];
  snapshot: SystemSnapshotResponse;
  conflicts: ConflictRecord[];
  reservations: ReservationSummary[];
  theme: 'light' | 'dark';
  onSelectIncident: (incidentId: string) => void;
  onOpenRagInspector: (rsvId?: string) => void;
  onRefresh: () => Promise<void>;
}

type PhoneMode = 'live' | 'guided';
type RightPane = 'buildings' | 'board' | 'sous';

const GUIDED_SCENARIOS = [
  { id: 'anna', label: 'S01 · Anna (Heating F.28)' },
  { id: 'daniel', label: 'S02 · Daniel (Midnight Lockout)' },
  { id: 'hoffmann', label: 'S06 · Hoffmann (03:12 Voice)' },
  { id: 'henrik', label: 'S09 · Henrik (Router Photo)' },
  { id: 'carlos', label: 'S05 · Carlos (Broken Washer)' },
  { id: 'owen', label: 'S12 · Owen (Old Promise)' },
];

const QUICK_LIVE_PROMPTS = [
  'Is the washing machine working?',
  'There is no hot water in the shower!',
  'The bathroom sink is leaking water onto the floor.',
  'I want to talk to a person',
];

export const LiveStageView: React.FC<Props> = ({
  portfolio,
  snapshot,
  conflicts,
  reservations,
  theme,
  onSelectIncident,
  onOpenRagInspector,
  onRefresh,
}) => {
  const [phoneMode, setPhoneMode] = useState<PhoneMode>('live');
  const [rightPane, setRightPane] = useState<RightPane>('buildings');
  const [liveRsvId, setLiveRsvId] = useState<string>('rsv-7d4f21c4d58c'); // Carlos Medina (Kanalblick Loft)
  const [guidedId, setGuidedId] = useState<string>('anna');
  const [phoneScale, setPhoneScale] = useState<number>(0.78);
  const phoneFrameRef = useRef<HTMLIFrameElement | null>(null);
  const sousFrameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const computeScale = () => {
      const availH = Math.max(460, window.innerHeight - 210);
      setPhoneScale(Math.min(0.86, Math.max(0.56, availH / 868)));
    };
    computeScale();
    window.addEventListener('resize', computeScale);
    return () => window.removeEventListener('resize', computeScale);
  }, []);

  // Sync Ark light/dark theme into embedded Layer 1 & Layer 2 frames
  useEffect(() => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      if (fd?.setTheme) fd.setTheme(theme);
    } catch {
      // Ignore before iframe loads
    }
    try {
      const sDoc = sousFrameRef.current?.contentDocument?.documentElement;
      if (sDoc) sDoc.setAttribute('data-theme', theme);
    } catch {
      // Ignore before iframe loads
    }
  }, [theme]);

  const staySrc =
    phoneMode === 'live'
      ? `/prototype/stay.html?mode=live&rsv=${encodeURIComponent(liveRsvId)}&theme=${theme}`
      : `/prototype/stay.html?s=${encodeURIComponent(guidedId)}&theme=${theme}`;

  const sendPromptToPhone = (promptText: string) => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      if (fd?.openChat) fd.openChat();
      if (fd?.engine?.freeText) fd.engine.freeText(promptText);
    } catch {
      // Ignore if iframe not ready
    }
  };

  const stepGuidedPhone = () => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      const st = fd?.engine?.state?.();
      if (st?.done) fd.loadScenario(guidedId);
      else fd?.engine?.next?.();
    } catch {
      // Ignore if iframe not ready
    }
  };

  const resetGuidedPhone = () => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      if (phoneMode === 'guided' && fd?.loadScenario) fd.loadScenario(guidedId);
      else if (phoneMode === 'live' && fd?.loadLiveReservation) fd.loadLiveReservation(liveRsvId);
    } catch {
      // Ignore if iframe not ready
    }
  };

  const scaledW = Math.round(414 * phoneScale);
  const scaledH = Math.round(868 * phoneScale);

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden ark-canvas">
      {/* LEFT STAGE COLUMN: Layer 1 Guest Phone */}
      <aside
        className="w-full lg:w-[410px] xl:w-[430px] shrink-0 border-b lg:border-b-0 lg:border-r flex flex-col items-center p-4 gap-3 overflow-y-auto"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        {/* Clean Mode Switcher: Free Live Demo vs. Guided Test Scenarios */}
        <div className="w-full flex items-center justify-between gap-2">
          <span className="ark-eyebrow-dot">Layer 1 · Guest Phone</span>
          <div
            className="inline-flex p-0.5 rounded-full border text-[10px] ark-mono"
            style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
          >
            <button
              onClick={() => setPhoneMode('live')}
              className="px-2.5 py-1 rounded-full transition"
              style={
                phoneMode === 'live'
                  ? { backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)', fontWeight: 600 }
                  : { color: 'var(--ops-ink-2)' }
              }
            >
              Live Demo
            </button>
            <button
              onClick={() => setPhoneMode('guided')}
              className="px-2.5 py-1 rounded-full transition"
              style={
                phoneMode === 'guided'
                  ? { backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)', fontWeight: 600 }
                  : { color: 'var(--ops-ink-2)' }
              }
            >
              Test Scripts
            </button>
          </div>
        </div>

        {/* Picker Bar */}
        {phoneMode === 'live' ? (
          <div className="w-full space-y-2">
            <select
              value={liveRsvId}
              onChange={(e) => setLiveRsvId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-xs font-medium"
              style={{
                backgroundColor: 'var(--ops-panel-2)',
                borderColor: 'var(--ops-line-2)',
                color: 'var(--ops-ink)',
              }}
              aria-label="Pick any guest reservation for live demo"
            >
              {reservations.map((r) => (
                <option key={r.resource_id} value={r.resource_id}>
                  {r.guest_name} ({r.guest_language.toUpperCase()}) · {r.unit_name}
                </option>
              ))}
            </select>

            {/* 1-Tap Live Demo Prompts */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_LIVE_PROMPTS.map((q) => (
                <button
                  key={q}
                  onClick={() => sendPromptToPhone(q)}
                  className="px-2.5 py-1 rounded-full border text-[11px] flex items-center gap-1 transition hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--ops-panel-2)',
                    borderColor: 'var(--ops-line)',
                    color: 'var(--ops-ink-2)',
                  }}
                  title="Send this live message from the guest's phone to Layer 3 + Gemini"
                >
                  <Send className="w-2.5 h-2.5" />
                  <span className="truncate max-w-[165px]">{q}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="w-full flex items-center gap-2">
            <select
              value={guidedId}
              onChange={(e) => setGuidedId(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border text-xs font-medium"
              style={{
                backgroundColor: 'var(--ops-panel-2)',
                borderColor: 'var(--ops-line-2)',
                color: 'var(--ops-ink)',
              }}
              aria-label="Pick guided test scenario"
            >
              {GUIDED_SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <button
              onClick={stepGuidedPhone}
              className="px-3 py-2 rounded-xl text-[11px] ark-mono flex items-center gap-1 shrink-0 transition"
              style={{ backgroundColor: 'var(--ops-lime)', color: '#121212', fontWeight: 600 }}
            >
              <Play className="w-3 h-3 fill-current" />
              Next
            </button>
            <button
              onClick={resetGuidedPhone}
              className="p-2 rounded-xl border shrink-0 transition"
              style={{ borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink-2)' }}
              title="Restart scenario"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Scaled Sleek Phone Frame */}
        <div
          className="relative shrink-0 mt-1"
          style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '414px',
              height: '868px',
              transform: `scale(${phoneScale})`,
              transformOrigin: 'top left',
              borderRadius: '54px',
              padding: '12px',
              background: '#0a0a0a',
              boxShadow: '0 0 0 1.5px #2e2e2e, 0 24px 64px rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '390px',
                height: '844px',
                borderRadius: '44px',
                overflow: 'hidden',
                background: theme === 'dark' ? '#121212' : '#ffffff',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '10px',
                  transform: 'translateX(-50%)',
                  width: '110px',
                  height: '28px',
                  borderRadius: '20px',
                  background: '#000',
                  zIndex: 6,
                }}
              />
              <iframe
                ref={phoneFrameRef}
                key={staySrc}
                src={staySrc}
                title="Arbio Layer 1 Front Desk Guest Phone"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '390px',
                  height: '844px',
                  border: 0,
                }}
              />
            </div>
          </div>
        </div>

        <p className="text-[11px] text-center leading-relaxed max-w-xs" style={{ color: 'var(--ops-ink-3)' }}>
          {phoneMode === 'live'
            ? 'Live Mode: every message hits Layer 3 Truth Compiler + Gemini and updates the Ops Brain & Sous on the right.'
            : 'Guided Mode: click Next to step through the scripted guest story, or approve live in Sous.'}
        </p>
      </aside>

      {/* RIGHT STAGE COLUMN: Synchronized Layer 2 (Sous) or Layer 3 (Buildings / Team Board) */}
      <section className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div
          className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
        >
          <div className="inline-flex items-center p-0.5 rounded-full border gap-0.5" style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}>
            {(
              [
                ['buildings', 'L3 · Buildings', Building2],
                ['board', 'L3 · Team Board', Columns3],
                ['sous', 'L2 · Sous Copilot', Headphones],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = rightPane === id;
              return (
                <button
                  key={id}
                  onClick={() => setRightPane(id)}
                  className="px-3.5 py-1.5 rounded-full text-[11px] ark-mono flex items-center gap-1.5 transition"
                  style={
                    active
                      ? { backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)', fontWeight: 600 }
                      : { color: 'var(--ops-ink-2)' }
                  }
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] ark-mono" style={{ color: 'var(--ops-ink-2)' }}>
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ops-ok)' }} />
            <span>SSE + FDBus Live Sync</span>
          </div>
        </div>

        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {rightPane === 'buildings' && (
            <BuildingsView
              portfolio={portfolio}
              snapshot={snapshot}
              conflicts={conflicts}
              onSelectIncident={onSelectIncident}
              onOpenRagInspector={onOpenRagInspector}
              compact
            />
          )}

          {rightPane === 'board' && (
            <TeamBoardView
              incidents={snapshot.incidents}
              onSelectIncident={onSelectIncident}
              onRefresh={onRefresh}
            />
          )}

          {rightPane === 'sous' && (
            <iframe
              ref={sousFrameRef}
              src={`/prototype/sous.html?embed=1&theme=${theme}`}
              title="Arbio Layer 2 Sous Agent Copilot"
              className="w-full h-full border-0"
            />
          )}
        </div>
      </section>
    </div>
  );
};
