/**
 * Unified 3-Layer Live Stage (Built for Stage Demos in Front of 100+ People)
 *
 * Left Column: Real Arbio Guest Phone (Layer 1 · Front Desk on official Arbio reservation page)
 *   - Toggle between:
 *       1) "Live Demo" — pick ANY real apartment/guest and type ANY unseen question/problem
 *          (hits real Layer 3 Grounded Context + Gemini + live SQLite Incident creation!)
 *       2) "Test Scripts" — run the 6 interactive guest walkthroughs (Anna, Daniel, Hoffmann, Henrik, Carlos, Owen)
 *
 * Right Column: Synchronized Layer 2 (Sous) & Layer 3 (Buildings / Team Board)
 *   - Updates LIVE in real time via SSE & BroadcastChannel as the guest interacts on the phone!
 *   - Both L1 & L2 iframes stay mounted across theme toggles and pane switches, syncing theme live via postMessage.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  /** Unmount Live Stage's hidden Sous iframe while top-level L2 · Sous tab is open so only one sous.html runs at a time */
  suppressSousFrame?: boolean;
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

const INITIAL_LIVE_RSV = 'rsv-7d4f21c4d58c'; // Carlos Medina (Kanalblick Loft)

function syncThemeToIframe(iframe: HTMLIFrameElement | null, nextTheme: 'light' | 'dark') {
  if (!iframe?.contentWindow) return;
  try {
    iframe.contentWindow.postMessage({ type: 'arbio:theme', theme: nextTheme }, window.location.origin);
  } catch {
    // Ignore cross-frame messaging errors before load
  }
  try {
    const fd = (iframe.contentWindow as any)?.FD;
    if (fd?.setTheme) fd.setTheme(nextTheme);
  } catch {
    // Ignore before FD initializes
  }
  try {
    const docEl = iframe.contentDocument?.documentElement;
    if (docEl) docEl.setAttribute('data-theme', nextTheme);
  } catch {
    // Ignore before document is ready
  }
}

export const LiveStageView: React.FC<Props> = ({
  portfolio,
  snapshot,
  conflicts,
  reservations,
  theme,
  suppressSousFrame = false,
  onSelectIncident,
  onOpenRagInspector,
  onRefresh,
}) => {
  const [phoneMode, setPhoneMode] = useState<PhoneMode>('live');
  const [rightPane, setRightPane] = useState<RightPane>('buildings');
  const [sousMounted, setSousMounted] = useState<boolean>(false);
  const [liveRsvId, setLiveRsvId] = useState<string>(INITIAL_LIVE_RSV);
  const [guidedId, setGuidedId] = useState<string>('anna');
  const [phoneScale, setPhoneScale] = useState<number>(0.76);
  const phoneFrameRef = useRef<HTMLIFrameElement | null>(null);
  const sousFrameRef = useRef<HTMLIFrameElement | null>(null);

  // Static initial iframe URL — NEVER interpolate `theme` or remount via `key`, so live chat/state persists!
  const initialStaySrcRef = useRef<string>(
    `/prototype/stay.html?mode=live&rsv=${encodeURIComponent(INITIAL_LIVE_RSV)}`
  );
  const phoneLoadedRef = useRef<boolean>(false);
  const lastAppliedPhoneRef = useRef<{ mode: PhoneMode; rsv: string; guided: string }>({
    mode: 'live',
    rsv: INITIAL_LIVE_RSV,
    guided: 'anna',
  });
  const desiredPhoneRef = useRef<{ mode: PhoneMode; rsv: string; guided: string }>({
    mode: 'live',
    rsv: INITIAL_LIVE_RSV,
    guided: 'anna',
  });
  desiredPhoneRef.current = { mode: phoneMode, rsv: liveRsvId, guided: guidedId };
  const themeRef = useRef(theme);
  themeRef.current = theme;

  // Responsive phone scaling (fits cleanly above the fold on 720p, 768p, 900p & 1080p projectors)
  useEffect(() => {
    const computeScale = () => {
      const chromeH = phoneMode === 'live' ? 320 : 250;
      const byHeight = (window.innerHeight - chromeH) / 868;
      const byWidth = 378 / 414;
      setPhoneScale(Math.min(0.84, Math.max(0.46, Math.min(byHeight, byWidth))));
    };
    computeScale();
    window.addEventListener('resize', computeScale);
    return () => window.removeEventListener('resize', computeScale);
  }, [phoneMode]);

  // Apply reservation / scenario selection in-place inside the single mounted stay.html iframe
  const applyPhoneSelection = useCallback((mode: PhoneMode, rsv: string, guided: string) => {
    const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
    if (!fd) return;
    Promise.resolve(fd.ready)
      .then(() => {
        if (mode === 'live') fd.loadLiveReservation?.(rsv);
        else fd.loadScenario?.(guided);
        lastAppliedPhoneRef.current = { mode, rsv, guided };
        syncThemeToIframe(phoneFrameRef.current, themeRef.current);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!phoneLoadedRef.current) return;
    const prev = lastAppliedPhoneRef.current;
    if (prev.mode === phoneMode && prev.rsv === liveRsvId && prev.guided === guidedId) return;
    applyPhoneSelection(phoneMode, liveRsvId, guidedId);
  }, [phoneMode, liveRsvId, guidedId, applyPhoneSelection]);

  // Live theme sync into BOTH iframes via postMessage + direct API (zero reloads!)
  useEffect(() => {
    syncThemeToIframe(phoneFrameRef.current, theme);
    syncThemeToIframe(sousFrameRef.current, theme);
  }, [theme]);

  // Keep Sous mounted once opened so pane switches preserve Sous state and FDBus sync
  useEffect(() => {
    if (rightPane === 'sous' && !sousMounted) {
      setSousMounted(true);
    }
  }, [rightPane, sousMounted]);

  // Listen for `sous.load` on BroadcastChannel("arbio-demo-bus") so clicking "Play it in the visitor demo" in Sous works
  useEffect(() => {
    const handleBusMessage = (msg: any) => {
      if (msg?.type === 'sous.load' && msg?.data?.id) {
        const nextId = String(msg.data.id);
        setPhoneMode('guided');
        setGuidedId(nextId);
      }
    };

    let ch: BroadcastChannel | null = null;
    try {
      if ('BroadcastChannel' in window) {
        ch = new BroadcastChannel('arbio-demo-bus');
        ch.onmessage = (e) => handleBusMessage(e.data);
      }
    } catch {
      ch = null;
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'arbio-demo-bus' || !e.newValue) return;
      try {
        handleBusMessage(JSON.parse(e.newValue));
      } catch {
        // Ignore malformed payloads
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      try {
        ch?.close();
      } catch {
        // Ignore close error
      }
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handlePhoneLoad = () => {
    phoneLoadedRef.current = true;
    syncThemeToIframe(phoneFrameRef.current, themeRef.current);
    const target = desiredPhoneRef.current;
    const initial = lastAppliedPhoneRef.current;
    if (target.mode !== initial.mode || target.rsv !== initial.rsv || target.guided !== initial.guided) {
      applyPhoneSelection(target.mode, target.rsv, target.guided);
    }
  };

  const handleSousLoad = () => {
    syncThemeToIframe(sousFrameRef.current, themeRef.current);
  };

  const sendPromptToPhone = (promptText: string) => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      if (!fd) return;
      Promise.resolve(fd.ready)
        .then(() => {
          if (fd.openChat) fd.openChat();
          if (fd.engine?.freeText) fd.engine.freeText(promptText);
        })
        .catch(() => {});
    } catch {
      // Ignore if iframe not ready
    }
  };

  const stepGuidedPhone = () => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      if (!fd) return;
      Promise.resolve(fd.ready)
        .then(() => {
          const st = fd.engine?.state?.();
          if (st?.done) fd.loadScenario?.(guidedId);
          else fd.engine?.next?.();
        })
        .catch(() => {});
    } catch {
      // Ignore if iframe not ready
    }
  };

  const resetPhone = () => {
    try {
      const fd = (phoneFrameRef.current?.contentWindow as any)?.FD;
      if (!fd) return;
      Promise.resolve(fd.ready)
        .then(() => {
          if (phoneMode === 'guided' && fd.loadScenario) fd.loadScenario(guidedId);
          else if (phoneMode === 'live' && fd.loadLiveReservation) fd.loadLiveReservation(liveRsvId);
          syncThemeToIframe(phoneFrameRef.current, themeRef.current);
        })
        .catch(() => {});
    } catch {
      // Ignore if iframe not ready
    }
  };

  const scaledW = Math.round(414 * phoneScale);
  const scaledH = Math.round(868 * phoneScale);
  const simTimeShort = snapshot.clock.currentTime.slice(11, 16) || '10:00';
  const { stats } = snapshot;

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden ark-canvas">
      {/* LEFT STAGE COLUMN: Layer 1 Guest Phone */}
      <aside
        className="w-full lg:w-[410px] xl:w-[430px] shrink-0 border-b lg:border-b-0 lg:border-r flex flex-col items-center p-4 gap-3 lg:overflow-y-auto"
        style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
      >
        {/* Clean Mode Switcher: Free Live Demo vs. Guided Test Scripts */}
        <div className="w-full flex items-center justify-between gap-2">
          <span className="ark-eyebrow-dot">Layer 1 · Guest Phone</span>
          <div
            className="inline-flex p-0.5 rounded-full border text-[10px] ark-mono"
            style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
          >
            <button
              type="button"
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
              type="button"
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
            <div className="flex items-center gap-2">
              <select
                value={liveRsvId}
                onChange={(e) => setLiveRsvId(e.target.value)}
                className="flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs font-medium"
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
              <button
                type="button"
                onClick={resetPhone}
                className="p-2 rounded-xl border shrink-0 transition hover:opacity-80"
                style={{ borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink-2)' }}
                title="Reset live guest chat"
                aria-label="Reset live guest chat"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 1-Tap Live Demo Prompts */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_LIVE_PROMPTS.map((q) => (
                <button
                  type="button"
                  key={q}
                  onClick={() => sendPromptToPhone(q)}
                  className="px-2.5 py-1 rounded-full border text-[11px] flex items-center gap-1 transition hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--ops-panel-2)',
                    borderColor: 'var(--ops-line)',
                    color: 'var(--ops-ink-2)',
                  }}
                  title={q}
                >
                  <Send className="w-2.5 h-2.5 shrink-0" />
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
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs font-medium"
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
              type="button"
              onClick={stepGuidedPhone}
              className="px-3 py-2 rounded-xl text-[11px] ark-mono flex items-center gap-1 shrink-0 transition"
              style={{ backgroundColor: 'var(--ops-lime)', color: '#121212', fontWeight: 600 }}
            >
              <Play className="w-3 h-3 fill-current" />
              Next
            </button>
            <button
              type="button"
              onClick={resetPhone}
              className="p-2 rounded-xl border shrink-0 transition hover:opacity-80"
              style={{ borderColor: 'var(--ops-line-2)', color: 'var(--ops-ink-2)' }}
              title="Restart test script"
              aria-label="Restart test script"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Scaled Sleek Phone Frame with Dedicated 44px Status Bar */}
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
              {/* Reserved 44px iOS Status Bar so Dynamic Island never overlaps stay.html */}
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: '44px',
                  zIndex: 5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '2px 26px 0 30px',
                  fontSize: '13px',
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  pointerEvents: 'none',
                  background: theme === 'dark' ? '#121212' : '#ffffff',
                  color: theme === 'dark' ? '#ffffff' : '#121212',
                }}
              >
                <span>{simTimeShort}</span>
                <span style={{ fontSize: '11px', opacity: 0.78 }}>5G · 86%</span>
              </div>
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '8px',
                  transform: 'translateX(-50%)',
                  width: '110px',
                  height: '28px',
                  borderRadius: '20px',
                  background: '#000000',
                  zIndex: 6,
                  pointerEvents: 'none',
                }}
              />
              <iframe
                ref={phoneFrameRef}
                src={initialStaySrcRef.current}
                onLoad={handlePhoneLoad}
                title="Arbio Layer 1 Front Desk Guest Phone"
                style={{
                  position: 'absolute',
                  top: '44px',
                  left: 0,
                  width: '390px',
                  height: '800px',
                  border: 0,
                }}
              />
            </div>
          </div>
        </div>

        <p className="text-[11px] text-center leading-relaxed max-w-xs" style={{ color: 'var(--ops-ink-3)' }}>
          {phoneMode === 'live'
            ? 'Live Demo: every message hits Layer 3 Truth Compiler + Gemini and updates Ops & Sous live.'
            : 'Test Scripts: click Next to step through the scripted guest story, or approve live in Sous.'}
        </p>
      </aside>

      {/* RIGHT STAGE COLUMN: Synchronized Layer 2 (Sous) or Layer 3 (Buildings / Team Board) */}
      <section className="flex-1 flex flex-col min-w-0 min-h-[600px] lg:min-h-0 overflow-hidden">
        <div
          className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
        >
          <div
            className="inline-flex items-center p-0.5 rounded-full border gap-0.5"
            style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
          >
            {(
              [
                ['buildings', 'L3 · Buildings', Building2, stats.openIncidents],
                ['board', 'L3 · Team Board', Columns3, stats.pendingApprovals],
                ['sous', 'L2 · Sous Copilot', Headphones, stats.pendingApprovals],
              ] as const
            ).map(([id, label, Icon, count]) => {
              const active = rightPane === id;
              return (
                <button
                  type="button"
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
                  {count > 0 && (
                    <span
                      className="px-1.5 py-0.5 rounded-full text-[10px] leading-none font-semibold"
                      style={
                        active
                          ? { backgroundColor: 'var(--ops-lime)', color: '#121212' }
                          : { backgroundColor: 'var(--ops-panel)', color: 'var(--ops-ink)' }
                      }
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] ark-mono" style={{ color: 'var(--ops-ink-2)' }}>
            <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ops-ok)' }} />
            <span>
              Live Cross-Layer Sync · {stats.openIncidents} Open · {stats.pendingApprovals} Pending
            </span>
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
              compact
            />
          )}

          {/* Keep Sous mounted across right-pane switches on Live Stage, but suppress while full L2 · Sous tab is active */}
          {sousMounted && !suppressSousFrame && (
            <iframe
              ref={sousFrameRef}
              src="/prototype/sous.html?embed=1"
              onLoad={handleSousLoad}
              title="Arbio Layer 2 Sous Agent Copilot"
              className={rightPane === 'sous' ? 'w-full h-full flex-1 border-0' : 'hidden'}
            />
          )}
        </div>
      </section>
    </div>
  );
};
