import { z } from 'zod';
import { teams } from '../shared/teams';
export { teams } from '../shared/teams';

export const ruleSchema = z.object({
  propertyId: z.string().min(1),
  category: z.literal('wifi'),
  requireSameGateway: z.literal(true),
  minUnits: z.coerce.number().int().min(2).max(4),
  windowMinutes: z.coerce.number().int().min(1).max(240),
  team: z.enum(teams),
  fieldAction: z.string().trim().min(3).max(240),
  guestMessage: z.string().trim().min(3).max(400),
});
export type Rule = z.infer<typeof ruleSchema>;
export const defaultRule: Rule = {
  propertyId: 'mitte',
  category: 'wifi',
  requireSameGateway: true,
  minUnits: 2,
  windowMinutes: 15,
  team: 'Local team',
  fieldAction: 'Check the shared network cabinet',
  guestMessage: 'Our local team is investigating the connection. We’ll keep you updated here.',
};
export type Report = {
  id: string;
  unit: string;
  gateway: string;
  property: string;
  category: string;
  at: number;
};

export function evaluate(rule: Rule, reports: Report[], trigger: Report) {
  const candidates = reports.filter(
    (r) =>
      r.property === rule.propertyId &&
      r.category === rule.category &&
      r.gateway &&
      r.gateway === trigger.gateway &&
      r.at <= trigger.at &&
      trigger.at - r.at <= rule.windowMinutes * 60000,
  );
  const units = [...new Set(candidates.map((r) => r.unit))];
  const matched =
    trigger.property === rule.propertyId &&
    trigger.category === rule.category &&
    units.length >= rule.minUnits;
  const interval = candidates.length
    ? Math.round((trigger.at - Math.min(...candidates.map((r) => r.at))) / 60000)
    : 0;
  return {
    matched,
    units,
    interval,
    caseIds: [...new Set(candidates.map((r) => r.id))],
    reason: matched
      ? `${units.length} apartments share ${trigger.gateway} within ${interval} min`
      : `Only ${units.length} distinct apartment${units.length === 1 ? '' : 's'} on this gateway in the time window`,
  };
}

export function preview(rule: Rule) {
  const base: Report = {
    id: 'sample-204',
    unit: '204',
    gateway: 'Gateway A',
    property: rule.propertyId,
    category: 'wifi',
    at: 0,
  };
  return [
    ['Same gateway', '206', 'Gateway A', 7],
    ['Separate gateways', '202', 'Gateway B', 7],
    ['Repeated report', '204', 'Gateway A', 7],
    ['Outside window', '206', 'Gateway A', 241],
  ].map(([name, unit, gateway, minutes]) => {
    const end = {
      ...base,
      id: 'sample-next',
      unit: String(unit),
      gateway: String(gateway),
      at: Number(minutes) * 60000,
    };
    return { name, ...evaluate(rule, [base, end], end) };
  });
}

export function parseFixtureRule(text: string, propertyId = 'mitte') {
  const lower = text.toLowerCase();
  const count = lower.match(
    /\b(two|three|four|[2-4])\s+(?:distinct |different )?(?:units|apartments|rooms)/,
  );
  const minutes = lower.match(/(\d+)\s*(?:min|minute)/);
  const aliases = {
    'Guest communication': 'Guest care',
    'Property management': 'Local team',
  } as const;
  const matchingAlias = Object.entries(aliases).find(([name]) =>
    lower.includes(name.toLowerCase()),
  );
  const team = teams.find((t) => lower.includes(t.toLowerCase())) || matchingAlias?.[1];
  const fields: Record<string, unknown> = { propertyId };
  if (/wi-?fi|network|connectivity/.test(lower)) fields.category = 'wifi';
  if (/same gateway|shared gateway/.test(lower)) fields.requireSameGateway = true;
  if (count)
    fields.minUnits =
      ({ two: 2, three: 3, four: 4 } as Record<string, number>)[count[1]] || Number(count[1]);
  if (minutes) fields.windowMinutes = Number(minutes[1]);
  if (team) fields.team = team;
  if (/check|inspect/i.test(text))
    fields.fieldAction = text.match(/\b(?:check|inspect)\b[^.!?]*/i)?.[0];
  const statement = text.match(/(?:tell (?:the )?guests? |guest message[ :]+)([^.!?]+)/i);
  if (statement) fields.guestMessage = statement[1];
  return fields;
}
