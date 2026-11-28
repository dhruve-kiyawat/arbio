/**
 * Human-readable team names & formatting helpers for the Arbio Operations UI.
 */

export const TEAM_LABELS: Record<string, string> = {
  guest_comm_de_at: 'Guest Comms',
  property_management_de: 'Property Mgmt Berlin',
  property_management_at: 'Property Mgmt Vienna',
  guest_experience: 'Guest Experience',
  central_ops: 'Central Ops',
  finops: 'Finance',
  'CleanCrew Berlin': 'CleanCrew Berlin',
  'Sauber & Co Wien': 'Sauber & Co Vienna',
};

export function teamLabel(teamId: string): string {
  return TEAM_LABELS[teamId] || teamId;
}

export function formatSimTime(iso: string): string {
  const datePart = iso.slice(0, 10);
  const timePart = iso.slice(11, 16);
  const days: Record<string, string> = {
    '2026-11-28': 'Sat, 28 Nov',
    '2026-11-29': 'Sun, 29 Nov',
    '2026-11-30': 'Mon, 30 Nov',
    '2026-12-01': 'Tue, 1 Dec',
    '2026-12-02': 'Wed, 2 Dec',
    '2026-12-03': 'Thu, 3 Dec',
    '2026-12-04': 'Fri, 4 Dec',
  };
  return `${days[datePart] || datePart} · ${timePart}`;
}
