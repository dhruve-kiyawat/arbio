/**
 * Official Arbio Ark Unified Header (Layer 1 Front Desk + Layer 2 Sous + Layer 3 Ops Brain)
 *
 * Strictly minimal top chrome:
 *   - Official Arbio SVG brandmark (auto-inverts in Dark Mode via --ark-icon-filter)
 *   - 4-mode top pill switcher: Live Stage | L1 · Guest | L2 · Sous | L3 · Ops (with live counts)
 *   - Compact Live Clock + Test & Replay Drawer trigger (scenarios cleanly tucked away from product UI)
 *   - Official Arbio Light / Dark theme pill
 */

import React from 'react';
import {
  Layers,
  Smartphone,
  Headphones,
  Building2,
  SlidersHorizontal,
  ShieldCheck,
  Sun,
  Moon,
} from 'lucide-react';
import type { SystemSnapshotResponse } from '../../../shared/types';
import { formatSimTime } from '../labels';

export type TopWorkspace = 'stage' | 'l1' | 'l2' | 'l3';

interface Props {
  workspace: TopWorkspace;
  onChangeWorkspace: (w: TopWorkspace) => void;
  snapshot: SystemSnapshotResponse;
  theme: 'light' | 'dark';
  onToggleTheme: (t: 'light' | 'dark') => void;
  onOpenTestDrawer: () => void;
  geminiConfigured: boolean;
}

export const MinimalHeader: React.FC<Props> = ({
  workspace,
  onChangeWorkspace,
  snapshot,
  theme,
  onToggleTheme,
  onOpenTestDrawer,
  geminiConfigured,
}) => {
  const { clock, stats } = snapshot;

  const navItems = [
    { id: 'stage' as const, label: 'Live Stage', Icon: Layers, badge: 0 },
    { id: 'l1' as const, label: 'L1 · Guest', Icon: Smartphone, badge: 0 },
    { id: 'l2' as const, label: 'L2 · Sous', Icon: Headphones, badge: stats.pendingApprovals },
    { id: 'l3' as const, label: 'L3 · Ops', Icon: Building2, badge: stats.openIncidents },
  ];

  return (
    <header
      className="h-16 px-5 flex items-center justify-between gap-4 shrink-0 border-b relative z-30"
      style={{
        backgroundColor: 'var(--ops-panel)',
        borderColor: 'var(--ops-line)',
        color: 'var(--ops-ink)',
      }}
    >
      {/* Left: Official Arbio Wordmark + 3-Layer Pill Navigation */}
      <div className="flex items-center gap-5 min-w-0">
        <button
          type="button"
          onClick={() => onChangeWorkspace('stage')}
          className="flex items-center gap-2.5 shrink-0"
          title="Arbio — From Guest Problem to Fixed"
        >
          <img
            src="/ark/brandmark.svg"
            alt="Arbio"
            style={{ height: '20px', width: 'auto', filter: 'var(--ark-icon-filter)' }}
          />
          <span
            className="ark-mono text-[10px] px-2 py-0.5 rounded-md font-medium hidden md:inline-flex"
            style={{ backgroundColor: 'var(--ops-lime)', color: '#121212' }}
          >
            3-Layer Live
          </span>
        </button>

        <nav
          className="inline-flex items-center p-1 rounded-full border gap-0.5 overflow-x-auto"
          style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
          aria-label="Workspace Layers"
        >
          {navItems.map(({ id, label, Icon, badge }) => {
            const active = workspace === id;
            return (
              <button
                type="button"
                key={id}
                onClick={() => onChangeWorkspace(id)}
                className="px-3.5 py-1.5 rounded-full text-[11px] ark-mono flex items-center gap-1.5 transition whitespace-nowrap"
                style={
                  active
                    ? { backgroundColor: 'var(--ops-lime)', color: '#121212', fontWeight: 600 }
                    : { color: 'var(--ops-ink-2)' }
                }
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
                {badge > 0 && (
                  <span
                    className="px-1.5 py-0.5 rounded-full text-[10px] leading-none font-semibold"
                    style={
                      active
                        ? { backgroundColor: 'rgba(18, 18, 18, 0.14)', color: '#121212' }
                        : { backgroundColor: 'var(--ops-panel)', color: 'var(--ops-ink)' }
                    }
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Right: Prevented Count + Clean Clock/Test Trigger + Official Ark Theme Toggle */}
      <div className="flex items-center gap-2.5 shrink-0">
        {stats.preventedCrises > 0 && (
          <span
            className="px-3 py-1.5 rounded-full text-[11px] ark-mono hidden lg:inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--ops-lime)', color: '#121212', fontWeight: 600 }}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {stats.preventedCrises} Prevented
          </span>
        )}

        <button
          type="button"
          onClick={onOpenTestDrawer}
          className="px-3.5 py-1.5 rounded-full border text-[11px] ark-mono flex items-center gap-2 transition hover:opacity-85"
          style={{
            backgroundColor: 'var(--ops-panel-2)',
            borderColor: 'var(--ops-line-2)',
            color: 'var(--ops-ink)',
          }}
          title={
            geminiConfigured
              ? 'Replay clock, unseen email injector, RAG diff & test tools (Gemini active)'
              : 'Replay clock, unseen email injector, RAG diff & test tools (Deterministic fallback)'
          }
        >
          <span
            className="w-2 h-2 rounded-full"
            style={{ backgroundColor: geminiConfigured ? 'var(--ops-ok)' : 'var(--ops-ink-3)' }}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">{formatSimTime(clock.currentTime)}</span>
          <span className="opacity-30 hidden sm:inline">·</span>
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Test &amp; Replay</span>
        </button>

        {/* Official Arbio Ark Preferences Theme Pill */}
        <div
          className="inline-flex items-center p-0.5 rounded-full border"
          style={{ backgroundColor: 'var(--ops-panel-2)', borderColor: 'var(--ops-line)' }}
          role="group"
          aria-label="Theme"
        >
          <button
            type="button"
            onClick={() => onToggleTheme('light')}
            aria-label="Light theme"
            aria-pressed={theme === 'light'}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center transition"
            style={
              theme === 'light'
                ? { backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }
                : { color: 'var(--ops-ink-3)' }
            }
          >
            <Sun className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onToggleTheme('dark')}
            aria-label="Dark theme"
            aria-pressed={theme === 'dark'}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center transition"
            style={
              theme === 'dark'
                ? { backgroundColor: 'var(--ops-ink)', color: 'var(--ops-panel)' }
                : { color: 'var(--ops-ink-3)' }
            }
          >
            <Moon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
