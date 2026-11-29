/**
 * Arbio Ark Portfolio Buildings View (Layer 3 · Visual Scope & Live Health)
 *
 * Official Arbio monochrome + #ddf299 lime design language (Light & Dark themes).
 * Instant 5-second comprehension on stage:
 *   - Building-wide alerts spanning multiple apartments
 *   - Smart-lock battery status pills (9% -> 100% on proactive swap)
 *   - Every incident on multi-incident tiles individually clickable
 */

import React from 'react';
import {
  AlertTriangle,
  BatteryLow,
  BatteryFull,
  Building2,
  CheckCircle2,
  MapPin,
  Sparkles,
  User,
} from 'lucide-react';
import type { ConflictRecord, SystemSnapshotResponse } from '../../../shared/types';
import type { PortfolioProperty } from '../api';

interface Props {
  portfolio: PortfolioProperty[];
  snapshot: SystemSnapshotResponse;
  conflicts: ConflictRecord[];
  onSelectIncident: (incidentId: string) => void;
  onOpenRagInspector: (rsvId?: string) => void;
  compact?: boolean;
}

const DOMAIN_TAG: Record<string, string> = {
  heating: 'Heating',
  access: 'Access / Lock',
  mould_health: 'Health · Mould',
  safety_smoke_detector: 'Smoke Detector',
  safety_emergency: 'Safety Emergency',
  building_utility: 'Building Utility',
  turnover_conflict: 'Turnover Clash',
  cleanliness: 'Cleanliness',
  appliance: 'Broken Appliance',
  extension: 'Stay Extension',
  double_booking: 'Double Booked',
  wifi: 'Wi-Fi Outage',
  noise_complaint: 'Noise / Police',
  pests: 'Pest Quarantine',
  compensation_claim: 'Compensation',
  pet_policy: 'Pet Policy',
  guest_request: 'Guest Request',
  knowledge_drift: 'Knowledge Drift',
};

export const BuildingsView: React.FC<Props> = ({
  portfolio,
  snapshot,
  conflicts,
  onSelectIncident,
  onOpenRagInspector,
  compact,
}) => {
  const { stats } = snapshot;
  const openConflicts = conflicts.filter((c) => !c.resolved);

  const resolveFirstConflictRsvId = (): string | undefined => {
    const firstConflict = openConflicts[0];
    if (!firstConflict) return undefined;
    const matchedInc = snapshot.incidents.find(
      (inc) =>
        inc.conflictIds.includes(firstConflict.id) ||
        inc.unitResourceIds.includes(firstConflict.unitResourceId)
    );
    if (matchedInc?.affectedReservationIds[0]) return matchedInc.affectedReservationIds[0];
    for (const prop of portfolio) {
      for (const bld of prop.buildings) {
        const unit = bld.units.find((u) => u.unitResourceId === firstConflict.unitResourceId);
        if (unit?.currentGuest?.reservationId) return unit.currentGuest.reservationId;
      }
    }
    return undefined;
  };

  return (
    <div className="flex-1 overflow-y-auto ark-canvas">
      <div className={`${compact ? 'px-5 py-5 space-y-5' : 'max-w-6xl mx-auto px-6 py-7 space-y-7'}`}>
        {/* Ark Hero Stats Bar */}
        <div
          className="flex flex-wrap items-end justify-between gap-5 pb-5 border-b"
          style={{ borderColor: 'var(--ops-line)' }}
        >
          <div>
            <span className="ark-eyebrow-dot">Layer 3 · Operational Control Plane</span>
            <h1 className={`${compact ? 'text-xl' : 'text-3xl'} font-normal tracking-tight mt-1.5`}>
              Live Portfolio Health
            </h1>
            <p className="text-xs mt-1" style={{ color: 'var(--ops-ink-2)' }}>
              Berlin &amp; Vienna properties linked live to Layer 1 guest chat and Layer 2 Sous approvals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <div>
              <div className="ark-mono text-2xl leading-none">{stats.openIncidents}</div>
              <div className="ark-mono text-[10px] mt-1" style={{ color: 'var(--ops-ink-3)' }}>
                Active Cases
              </div>
            </div>
            <div className="h-7 w-px" style={{ backgroundColor: 'var(--ops-line)' }} />
            <div>
              <div className="ark-mono text-2xl leading-none" style={{ color: 'var(--ops-urgent)' }}>
                {stats.urgentIncidents}
              </div>
              <div className="ark-mono text-[10px] mt-1" style={{ color: 'var(--ops-ink-3)' }}>
                Urgent
              </div>
            </div>
            <div className="h-7 w-px" style={{ backgroundColor: 'var(--ops-line)' }} />
            <div>
              <div className="ark-mono text-2xl leading-none" style={{ color: 'var(--ops-high)' }}>
                {stats.pendingApprovals}
              </div>
              <div className="ark-mono text-[10px] mt-1" style={{ color: 'var(--ops-ink-3)' }}>
                Approvals
              </div>
            </div>
            {openConflicts.length > 0 && (
              <>
                <div className="h-7 w-px" style={{ backgroundColor: 'var(--ops-line)' }} />
                <button
                  type="button"
                  onClick={() => onOpenRagInspector(resolveFirstConflictRsvId())}
                  className="px-3.5 py-2 rounded-xl border text-left transition hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--ops-lime-soft)',
                    borderColor: 'var(--ops-lime-border)',
                  }}
                >
                  <div className="ark-mono text-[11px] font-medium flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    {openConflicts.length} Stale KB {openConflicts.length === 1 ? 'Note' : 'Notes'}
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--ops-ink-2)' }}>
                    Inspect &amp; patch →
                  </div>
                </button>
              </>
            )}
          </div>
        </div>

        {/* 2-Column Ark Property Cards */}
        <div className={`grid grid-cols-1 ${compact ? 'xl:grid-cols-2' : 'lg:grid-cols-2'} gap-5`}>
          {portfolio.map((prop) => (
            <section
              key={prop.propertyResourceId}
              className="rounded-[20px] border p-5 space-y-4"
              style={{
                backgroundColor: 'var(--ops-panel)',
                borderColor: 'var(--ops-line)',
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="ark-eyebrow-dot">{prop.city}</span>
                  <h2 className="text-lg font-medium tracking-tight mt-1">{prop.name}</h2>
                  <p className="text-xs flex items-center gap-1 mt-0.5" style={{ color: 'var(--ops-ink-3)' }}>
                    <MapPin className="w-3 h-3" />
                    {prop.address}
                  </p>
                </div>
              </div>

              <div className="space-y-3.5">
                {prop.buildings.map((bld) => (
                  <div
                    key={bld.buildingResourceId}
                    className="rounded-2xl p-3.5 space-y-3 border"
                    style={{
                      backgroundColor:
                        bld.buildingAlerts.length > 0 ? 'var(--ops-urgent-soft)' : 'var(--ops-panel-2)',
                      borderColor:
                        bld.buildingAlerts.length > 0 ? 'var(--ops-urgent)' : 'var(--ops-line)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="ark-mono text-[10px] flex items-center gap-1.5"
                        style={{ color: 'var(--ops-ink-2)' }}
                      >
                        <Building2 className="w-3 h-3" />
                        {bld.name}
                      </span>
                    </div>

                    {/* Building-Wide Alert Ribbon (WCAG AA contrast in both Light & Dark themes) */}
                    {bld.buildingAlerts.map((alert) => (
                      <button
                        type="button"
                        key={alert.id}
                        onClick={() => onSelectIncident(alert.id)}
                        className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 transition hover:opacity-90"
                        style={{ backgroundColor: 'var(--ops-urgent)', color: 'var(--ops-urgent-ink)' }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span className="text-xs font-medium truncate">{alert.title}</span>
                        </div>
                        <span
                          className="ark-mono text-[10px] px-2 py-0.5 rounded-full shrink-0 font-semibold"
                          style={{
                            backgroundColor: 'var(--ops-urgent-pill-bg)',
                            color: 'var(--ops-urgent-ink)',
                          }}
                        >
                          {alert.affectedGuests.length} {alert.affectedGuests.length === 1 ? 'guest' : 'guests'}
                        </span>
                      </button>
                    ))}

                    {/* Clean Apartment Tiles — every incident pill is individually clickable */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {bld.units.map((u) => {
                        const primaryInc =
                          u.openIncidents.find((i) => i.scopeType !== 'building') || u.openIncidents[0];
                        const approvalInc = u.openIncidents.find((i) => i.pendingApprovals > 0);
                        const isLowBat = u.batteryLevel !== null && u.batteryLevel < 15;

                        return (
                          <div
                            key={u.unitResourceId}
                            role={primaryInc ? 'button' : undefined}
                            tabIndex={primaryInc ? 0 : undefined}
                            onClick={() => primaryInc && onSelectIncident(primaryInc.id)}
                            onKeyDown={(e) => {
                              if (
                                primaryInc &&
                                e.target === e.currentTarget &&
                                (e.key === 'Enter' || e.key === ' ')
                              ) {
                                e.preventDefault();
                                onSelectIncident(primaryInc.id);
                              }
                            }}
                            className={`text-left p-3.5 rounded-xl border transition space-y-2 ${
                              primaryInc ? 'cursor-pointer hover:opacity-95' : 'cursor-default'
                            }`}
                            style={{
                              backgroundColor: 'var(--ops-panel)',
                              borderColor:
                                u.status === 'urgent'
                                  ? 'var(--ops-urgent)'
                                  : u.status === 'high'
                                    ? 'var(--ops-high)'
                                    : 'var(--ops-line)',
                            }}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-medium text-sm leading-tight">{u.name}</div>
                              {u.batteryLevel !== null && (
                                <span
                                  className="ark-mono text-[10px] px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0"
                                  style={{
                                    backgroundColor: isLowBat ? 'var(--ops-urgent-soft)' : 'var(--ops-ok-soft)',
                                    color: isLowBat ? 'var(--ops-urgent)' : 'var(--ops-ok)',
                                  }}
                                >
                                  {isLowBat ? (
                                    <BatteryLow className="w-3 h-3" />
                                  ) : (
                                    <BatteryFull className="w-3 h-3" />
                                  )}
                                  {u.batteryLevel}%
                                </span>
                              )}
                            </div>

                            <div
                              className="text-xs flex items-center gap-1.5 truncate"
                              style={{ color: 'var(--ops-ink-2)' }}
                            >
                              <User className="w-3 h-3 shrink-0 opacity-60" />
                              {u.currentGuest ? u.currentGuest.guestName : 'Vacant'}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {u.openIncidents.length === 0 ? (
                                <span
                                  className="ark-mono text-[10px] flex items-center gap-1"
                                  style={{ color: 'var(--ops-ok)' }}
                                >
                                  <CheckCircle2 className="w-3 h-3" /> Ready
                                </span>
                              ) : (
                                <>
                                  {u.openIncidents.map((inc) => (
                                    <button
                                      type="button"
                                      key={inc.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectIncident(inc.id);
                                      }}
                                      title={inc.title}
                                      className="ark-mono text-[10px] px-2 py-0.5 rounded-full transition hover:opacity-80 cursor-pointer"
                                      style={
                                        inc.severity === 'urgent'
                                          ? { backgroundColor: 'var(--ops-urgent-soft)', color: 'var(--ops-urgent)' }
                                          : inc.severity === 'high'
                                            ? { backgroundColor: 'var(--ops-high-soft)', color: 'var(--ops-high)' }
                                            : { backgroundColor: 'var(--ops-info-soft)', color: 'var(--ops-info)' }
                                      }
                                    >
                                      {DOMAIN_TAG[inc.domain] || inc.domain}
                                    </button>
                                  ))}
                                  {approvalInc && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectIncident(approvalInc.id);
                                      }}
                                      title={`Pending approval: ${approvalInc.title}`}
                                      className="ark-mono text-[10px] px-2 py-0.5 rounded-full font-semibold transition hover:opacity-85 cursor-pointer"
                                      style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
                                    >
                                      Approve
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
