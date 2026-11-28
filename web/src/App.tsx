/**
 * Arbio Unified 3-Layer Application Shell (Official Arbio Ark Design System)
 *
 * Unifies all three layers on one origin & one design language:
 *   - Live Stage: Layer 1 Guest Phone (Live Demo or Guided Test) side-by-side with Layer 3 Ops Brain / Layer 2 Sous
 *   - L1 · Guest: Full Layer 1 Arbio Front Desk prototype (index.html)
 *   - L2 · Sous:  Full Layer 2 Sous Agent Copilot (sous.html) synced live with L1 & L3
 *   - L3 · Ops:   Full Layer 3 Operational Control Plane (Buildings | Team Board | Cases)
 *
 * Testing & Replay controls live cleanly inside the collapsible TestHarnessDrawer so the product stays minimal.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Columns3, List } from 'lucide-react';
import { api, type PortfolioProperty, type ReservationSummary } from './api';
import { MinimalHeader, type TopWorkspace } from './components/MinimalHeader';
import { LiveStageView } from './components/LiveStageView';
import { BuildingsView } from './components/BuildingsView';
import { TeamBoardView } from './components/TeamBoardView';
import { CaseDrawer } from './components/CaseDrawer';
import { TestHarnessDrawer } from './components/TestHarnessDrawer';
import { GuestSimulatorModal } from './components/GuestSimulatorModal';
import { ContextInspectorModal } from './components/ContextInspectorModal';
import type { SystemSnapshotResponse } from '../../shared/types';
import { teamLabel } from './labels';

type L3SubView = 'buildings' | 'board' | 'cases';

export default function App() {
  const [workspace, setWorkspace] = useState<TopWorkspace>('stage');
  const [l3View, setL3View] = useState<L3SubView>('buildings');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('arbio-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [snapshot, setSnapshot] = useState<SystemSnapshotResponse | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioProperty[]>([]);
  const [reservations, setReservations] = useState<ReservationSummary[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showTestDrawer, setShowTestDrawer] = useState(false);
  const [showGuestSim, setShowGuestSim] = useState(false);
  const [inspectorRsvId, setInspectorRsvId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 4500);
  };

  const handleThemeChange = (nextTheme: 'light' | 'dark') => {
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    try {
      localStorage.setItem('arbio-theme', nextTheme);
      localStorage.setItem('fd-theme', nextTheme);
      localStorage.setItem('sous-theme', nextTheme);
    } catch {
      // Ignore storage failures
    }
  };

  const refresh = useCallback(async () => {
    const [snap, port] = await Promise.all([api.getSnapshot(), api.getPortfolio()]);
    setSnapshot(snap);
    setPortfolio(port);
    setSelectedIncidentId((prev) => {
      if (prev && snap.incidents.some((i) => i.id === prev)) return prev;
      return snap.incidents[0]?.id || null;
    });
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    Promise.all([api.getHealth(), api.getSnapshot(), api.getPortfolio(), api.getReservations()]).then(
      ([health, snap, port, resList]) => {
        setGeminiConfigured(health.geminiConfigured);
        setSnapshot(snap);
        setPortfolio(port);
        setReservations(resList);
        setSelectedIncidentId(snap.incidents[0]?.id || null);
      }
    );

    const sse = new EventSource('/api/stream');
    const onMutation = () => refresh().catch(() => {});
    sse.addEventListener('event_processed', onMutation);
    sse.addEventListener('approval_decided', onMutation);
    sse.addEventListener('incident_updated', onMutation);
    sse.addEventListener('incident_closed', onMutation);
    sse.addEventListener('ticket_updated', onMutation);
    sse.addEventListener('conflict_resolved', onMutation);
    sse.addEventListener('snapshot_reset', onMutation);
    return () => sse.close();
  }, [refresh]);

  const openCase = (incidentId: string) => {
    setSelectedIncidentId(incidentId);
    if (!(workspace === 'l3' && l3View === 'cases')) setDrawerOpen(true);
  };

  const handleAdvance = async (iso: string) => {
    setBusy(true);
    try {
      const out = await api.advanceClock(iso);
      setSnapshot(out.snapshot);
      setPortfolio(await api.getPortfolio());
      if (out.preventedEvents.length > 0) {
        showToast(`${out.preventedEvents.length} issue(s) prevented · ${out.preventedEvents[0].reason}`);
      } else {
        showToast(`Clock jumped to ${iso.slice(11, 16)} · ${out.firedEvents.length} update(s) applied.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStep = async () => {
    setBusy(true);
    try {
      const out = await api.stepClock();
      setSnapshot(out.snapshot);
      setPortfolio(await api.getPortfolio());
      if (out.preventedEvents.length > 0) showToast(out.preventedEvents[0].reason);
      else if (out.firedEvents[0]) showToast(`${out.firedEvents[0].at.slice(11, 16)} · ${out.firedEvents[0].text.slice(0, 90)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      const snap = await api.resetClock();
      setSnapshot(snap);
      setPortfolio(await api.getPortfolio());
      setDrawerOpen(false);
      showToast('Reset to Saturday 10:00.');
    } finally {
      setBusy(false);
    }
  };

  if (!snapshot) {
    return (
      <div className="h-screen flex items-center justify-center ark-canvas text-sm ark-mono">
        Loading Arbio…
      </div>
    );
  }

  const selectedIncident = snapshot.incidents.find((i) => i.id === selectedIncidentId) || snapshot.incidents[0];
  const matchingTurnoverLock = selectedIncident
    ? snapshot.turnoverLocks.find((l) => selectedIncident.unitResourceIds.includes(l.unitResourceId))
    : undefined;

  return (
    <div className="h-screen flex flex-col ark-canvas overflow-hidden">
      <MinimalHeader
        workspace={workspace}
        onChangeWorkspace={(w) => {
          setWorkspace(w);
          setDrawerOpen(false);
        }}
        snapshot={snapshot}
        theme={theme}
        onToggleTheme={handleThemeChange}
        onOpenTestDrawer={() => setShowTestDrawer(true)}
        geminiConfigured={geminiConfigured}
      />

      {toast && (
        <div
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full ark-mono text-[11px] shadow-2xl"
          style={{ backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }}
        >
          {toast}
        </div>
      )}

      {/* WORKSPACE 1: Unified 3-Layer Live Stage */}
      {workspace === 'stage' && (
        <LiveStageView
          portfolio={portfolio}
          snapshot={snapshot}
          conflicts={snapshot.conflicts}
          reservations={reservations}
          theme={theme}
          onSelectIncident={openCase}
          onOpenRagInspector={(rsvId) => setInspectorRsvId(rsvId || 'rsv-c3c3c18f9dec')}
          onRefresh={refresh}
        />
      )}

      {/* WORKSPACE 2: Full Layer 1 Guest Front Desk + Director Stage */}
      {workspace === 'l1' && (
        <iframe
          src="/prototype/index.html"
          title="Arbio Layer 1 Front Desk"
          className="flex-1 w-full border-0"
        />
      )}

      {/* WORKSPACE 3: Full Layer 2 Sous Agent Copilot */}
      {workspace === 'l2' && (
        <iframe
          src={`/prototype/sous.html?embed=1&theme=${theme}`}
          title="Arbio Layer 2 Sous Agent Copilot"
          className="flex-1 w-full border-0"
        />
      )}

      {/* WORKSPACE 4: Full Layer 3 Ops Control Plane */}
      {workspace === 'l3' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Clean Sub-Nav */}
          <div
            className="px-6 py-2.5 border-b flex items-center justify-between gap-4 shrink-0"
            style={{ backgroundColor: 'var(--ops-panel)', borderColor: 'var(--ops-line)' }}
          >
            <div
              className="inline-flex items-center p-0.5 rounded-full border gap-0.5"
              style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
            >
              {(
                [
                  ['buildings', 'Buildings', Building2],
                  ['board', 'Team Board', Columns3],
                  ['cases', 'Cases', List],
                ] as const
              ).map(([id, label, Icon]) => {
                const active = l3View === id;
                return (
                  <button
                    key={id}
                    onClick={() => {
                      setL3View(id);
                      setDrawerOpen(false);
                    }}
                    className="px-3.5 py-1 rounded-full ark-mono text-[11px] flex items-center gap-1.5 transition"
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
            <span className="ark-eyebrow-dot hidden sm:inline-flex">
              Data-Driven Playbooks · SQLite + MongoDB Vector + Gemini
            </span>
          </div>

          {l3View === 'buildings' && (
            <BuildingsView
              portfolio={portfolio}
              snapshot={snapshot}
              conflicts={snapshot.conflicts}
              onSelectIncident={openCase}
              onOpenRagInspector={(rsvId) => setInspectorRsvId(rsvId || 'rsv-c3c3c18f9dec')}
            />
          )}

          {l3View === 'board' && (
            <TeamBoardView
              incidents={snapshot.incidents}
              onSelectIncident={openCase}
              onRefresh={refresh}
            />
          )}

          {l3View === 'cases' && (
            <div className="flex-1 flex min-h-0 overflow-hidden">
              <aside
                className="w-80 shrink-0 border-r overflow-y-auto divide-y"
                style={{
                  backgroundColor: 'var(--ops-panel)',
                  borderColor: 'var(--ops-line)',
                }}
              >
                {snapshot.incidents.map((inc) => {
                  const active = inc.id === selectedIncident?.id;
                  const needsApproval = inc.approvals.some((a) => a.status === 'pending');
                  return (
                    <button
                      key={inc.id}
                      onClick={() => setSelectedIncidentId(inc.id)}
                      className="w-full text-left px-5 py-4 transition space-y-1 border-b"
                      style={{
                        borderColor: 'var(--ops-line)',
                        backgroundColor: active ? 'var(--ops-lime-soft)' : 'transparent',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate">{inc.displayMeta.scopeLabel}</span>
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              inc.status === 'closed'
                                ? 'var(--ops-ok)'
                                : inc.severity === 'urgent'
                                  ? 'var(--ops-urgent)'
                                  : inc.severity === 'high'
                                    ? 'var(--ops-high)'
                                    : 'var(--ops-info)',
                          }}
                        />
                      </div>
                      <div className="text-xs line-clamp-1" style={{ color: 'var(--ops-ink-2)' }}>
                        {inc.title}
                      </div>
                      <div className="ark-mono text-[10px] flex items-center justify-between pt-0.5" style={{ color: 'var(--ops-ink-3)' }}>
                        <span>{teamLabel(inc.tickets[0]?.ownerTeam || 'guest_comm_de_at')}</span>
                        {needsApproval && (
                          <span
                            className="px-1.5 py-0.5 rounded"
                            style={{ backgroundColor: 'var(--ops-lime)', color: '#121212', fontWeight: 600 }}
                          >
                            Approve
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </aside>

              {selectedIncident && (
                <CaseDrawer
                  incident={selectedIncident}
                  turnoverLock={matchingTurnoverLock}
                  onRefresh={refresh}
                  onInspectGuest={(rsvId) => setInspectorRsvId(rsvId)}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* Slide-Over Case Drawer */}
      {drawerOpen && selectedIncident && !(workspace === 'l3' && l3View === 'cases') && (
        <CaseDrawer
          incident={selectedIncident}
          turnoverLock={matchingTurnoverLock}
          asModal
          onCloseDrawer={() => setDrawerOpen(false)}
          onRefresh={refresh}
          onInspectGuest={(rsvId) => setInspectorRsvId(rsvId)}
        />
      )}

      {/* Collapsible Test & Replay Harness Drawer */}
      {showTestDrawer && (
        <TestHarnessDrawer
          snapshot={snapshot}
          busy={busy}
          onClose={() => setShowTestDrawer(false)}
          onStep={handleStep}
          onAdvance={handleAdvance}
          onReset={handleReset}
          onOpenGuestSim={() => setShowGuestSim(true)}
          onOpenRagInspector={() => setInspectorRsvId('rsv-c3c3c18f9dec')}
          onEmailIngested={async (incId) => {
            await refresh();
            if (incId) {
              setShowTestDrawer(false);
              openCase(incId);
            }
          }}
        />
      )}

      {showGuestSim && (
        <GuestSimulatorModal
          reservations={reservations}
          onClose={() => setShowGuestSim(false)}
          onEventIngested={async (incId) => {
            await refresh();
            if (incId) openCase(incId);
          }}
        />
      )}

      {inspectorRsvId && (
        <ContextInspectorModal
          reservations={reservations}
          initialReservationId={inspectorRsvId}
          onClose={() => setInspectorRsvId(null)}
          onPatched={refresh}
        />
      )}
    </div>
  );
}
