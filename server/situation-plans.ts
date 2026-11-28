import type { teams } from './rules';

export type Team = (typeof teams)[number];

export type SituationPlan = {
  id: string;
  stays: Record<string, string>;
  incidents: {
    key: string;
    title: string;
    category: string;
    scope: 'unit' | 'building' | 'reservation';
    possible?: boolean;
    units?: string[];
    reservations?: string[];
    asset?: string;
  }[];
  cases: {
    key: string;
    incident: string;
    reservation: string;
    title: string;
    priority: 'Urgent' | 'High' | 'Normal';
    messages?: number[];
    possible?: boolean;
  }[];
  work: {
    key: string;
    incident: string;
    title: string;
    team: Team;
    kind: 'task' | 'decision';
    possible?: boolean;
    after?: string;
    sourceJob?: number;
    reservation?: string;
    details?: Record<string, unknown>;
  }[];
  relations?: { target: string; kind: string; explanation: string }[];
  analysis: string[];
};

export const plans: SituationPlan[] = [
  {
    id: 'S01',
    stays: { 'rsv-3eeb36b503f1': 'Current guest', 'rsv-ab1caa1e96cf': 'Next arrival at risk' },
    incidents: [
      {
        key: 'boiler',
        title: 'Loft 31 boiler repeatedly faults',
        category: 'comfort',
        scope: 'unit',
        reservations: ['rsv-3eeb36b503f1', 'rsv-ab1caa1e96cf'],
      },
      {
        key: 'accommodation',
        title: 'Temporary accommodation and compensation',
        category: 'relocation',
        scope: 'reservation',
        possible: true,
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'boiler',
        reservation: 'rsv-3eeb36b503f1',
        title: 'The heating stops on a cold Saturday',
        priority: 'Urgent',
      },
    ],
    work: [
      {
        key: 'dispatch',
        incident: 'boiler',
        title: 'Confirm technician availability and keep Anna updated',
        team: 'Local team',
        kind: 'task',
      },
      {
        key: 'quote',
        incident: 'boiler',
        title: 'Review weekend visit and owner approval',
        team: 'Local team',
        kind: 'decision',
        possible: true,
        details: {
          currency: 'EUR',
          calloutAmount: 180,
          excludesLabour: true,
          approval: 'unverified',
        },
      },
      {
        key: 'relocate',
        incident: 'accommodation',
        title: 'Review a move or short-term hotel',
        team: 'Central Ops',
        kind: 'decision',
        possible: true,
        reservation: 'rsv-3eeb36b503f1',
      },
      {
        key: 'verify',
        incident: 'boiler',
        title: 'Verify heat and hot water after repair',
        team: 'Local team',
        kind: 'task',
        possible: true,
        after: 'dispatch',
      },
    ],
    relations: [
      {
        target: 'S12',
        kind: 'possible_recurrence',
        explanation:
          'Same apartment and reported F.28 symptom. Compare the earlier repair evidence before declaring a shared cause.',
      },
    ],
    analysis: [
      'Anna’s guest case is urgent and belongs to her reservation. The boiler fault belongs to Loft 31 and remains open if she moves. The next booked stay is a potential impact, not a second complaint.',
      'Keep the prior reset, temporary heater and repeat fault in the conversation. The vendor quote, owner out-of-office message and ignition-electrode finding are conditional. Store a proposed €180 callout separately from any authorization or actual work.',
      'A decision to relocate or reimburse needs separate approval. Close the guest case after confirming the housing outcome with Anna. Close the unit incident after repair and testing.',
    ],
  },
  {
    id: 'S02',
    stays: { 'rsv-198d6c3f0eda': 'Late arriving guest' },
    incidents: [
      {
        key: 'lock',
        title: 'Studio 11 apartment lock failure',
        category: 'access',
        scope: 'unit',
        possible: true,
        asset: 'sml-a8eb8ee4c426',
      },
      {
        key: 'key',
        title: 'Recover the backup key after entry',
        category: 'access',
        scope: 'unit',
        possible: true,
      },
    ],
    cases: [
      {
        key: 'entry',
        incident: 'lock',
        reservation: 'rsv-198d6c3f0eda',
        title: 'Daniel cannot enter Studio 11',
        priority: 'Urgent',
        possible: true,
      },
    ],
    work: [
      {
        key: 'battery',
        incident: 'lock',
        title: 'Escalate apartment-lock battery warning to on-call staff',
        team: 'Local team',
        kind: 'task',
        possible: true,
        details: { batteryPercent: 5, sourceEvent: 1 },
      },
      {
        key: 'handoff',
        incident: 'lock',
        title: 'Night phone verifies arrival and checks authorized access options',
        team: 'Guest care',
        kind: 'task',
        possible: true,
        details: { assigneeHint: 'Marek Nowak', sourceEvent: 7 },
      },
      {
        key: 'key-out',
        incident: 'key',
        title: 'Inventory and return the backup key if used',
        team: 'Housekeeping',
        kind: 'task',
        possible: true,
        after: 'handoff',
      },
    ],
    relations: [
      {
        target: 'S04',
        kind: 'conditional_guest_impact',
        explanation:
          'If Daniel gets inside and reports no heat or hot water, give him a separate case on the candidate front-building incident.',
      },
    ],
    analysis: [
      'The late arrival was already answered at 10:00, so the lockout is a possible case. Gate, building door and apartment door are three device observations. Success on the first two does not establish entry into the apartment.',
      'A critical battery event is unit/device work even before a guest report. Once Daniel reports being stuck, hand off urgently to the night phone with exact entry progress. Keep backup access details in the verified channel.',
      'Guest confirmation of entry and repair of the lock are independent. A borrowed backup key opens a return task. A subsequent heating report is a different issue with S04 as a candidate relation.',
    ],
  },
  {
    id: 'S03',
    stays: { 'rsv-02979f46a940': 'Current family', 'rsv-a807152275eb': 'Next arrival at risk' },
    incidents: [
      {
        key: 'mould',
        title: 'Reported mould in Garden Flat 02',
        category: 'habitability',
        scope: 'unit',
        reservations: ['rsv-02979f46a940', 'rsv-a807152275eb'],
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'mould',
        reservation: 'rsv-02979f46a940',
        title: 'Mould, and a child with asthma',
        priority: 'Urgent',
      },
    ],
    work: [
      {
        key: 'move',
        incident: 'mould',
        title: 'Assess alternative accommodation and update the family',
        team: 'Central Ops',
        kind: 'task',
      },
      {
        key: 'inspect',
        incident: 'mould',
        title: 'Inspect reported areas and review prior mould jobs',
        team: 'Local team',
        kind: 'task',
        details: { historicalJobs: [31918727, 31267109] },
      },
      {
        key: 'owner',
        incident: 'mould',
        title: 'Track owner response and approval for remediation',
        team: 'Local team',
        kind: 'decision',
        possible: true,
      },
      {
        key: 'clear',
        incident: 'mould',
        title: 'Verify remediation and release the unit for arrivals',
        team: 'Local team',
        kind: 'decision',
        possible: true,
        after: 'inspect',
      },
    ],
    analysis: [
      'Keep the asthma report and photos private in the reservation case. Escalate the family’s request to a person. The mould record belongs to the unit, includes reported locations, and is connected to historical mould work as evidence.',
      'The 18:00 update is a guest commitment. A later room photo expands the affected space. The owner’s response and the family remaining overnight are conditional timeline items.',
      'Treat relocation, owner approval, remediation and unit clearance as separate decisions. The family’s response can close their case while the unit remains unavailable.',
    ],
  },
  {
    id: 'S04',
    stays: {
      'rsv-03585cf0370c': 'Current reporting guest',
      'rsv-198d6c3f0eda': 'Incoming guest in same building',
      'rsv-972e641d2606': 'Later arrival in flat 21',
    },
    incidents: [
      {
        key: 'heat',
        title: 'Suspected Lindenhof front-building heat interruption',
        category: 'comfort',
        scope: 'building',
        units: ['unt-6afae923ccc8', 'unt-04d1cfc2733a'],
        reservations: ['rsv-03585cf0370c', 'rsv-198d6c3f0eda'],
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'heat',
        reservation: 'rsv-03585cf0370c',
        title: 'Cold shower in flat 21',
        priority: 'High',
      },
      {
        key: 'daniel',
        incident: 'heat',
        reservation: 'rsv-198d6c3f0eda',
        title: 'Daniel reports cold apartment after gaining entry',
        priority: 'High',
        possible: true,
      },
    ],
    work: [
      {
        key: 'verify',
        incident: 'heat',
        title: 'Confirm the scope and restoration estimate with building management',
        team: 'Local team',
        kind: 'task',
      },
      {
        key: 'notify',
        incident: 'heat',
        title: 'Review individual updates for Sarah and later arrivals',
        team: 'Guest care',
        kind: 'task',
        possible: true,
        after: 'verify',
      },
    ],
    analysis: [
      'Sarah starts with cold water and later reports cold radiators. Both symptoms can share a building heating incident. Its scope is the front building, not every Lindenhof unit.',
      'A basement lock, maintenance notice and the weekend recording are evidence to verify. Keep the Monday estimate as reported until confirmed. Daniel’s arrival is potential impact, and only a later report opens his own heating case.',
      'Use one building-management follow-up. Sarah and Daniel each receive their own updates and each stay has its own outcome.',
    ],
  },
  {
    id: 'S05',
    stays: {
      'rsv-7d4f21c4d58c': 'Incoming group',
      'rsv-844fbcc19919': 'Outgoing stay before turnover',
    },
    incidents: [
      {
        key: 'turnover',
        title: 'Kanalblick Loft turnover quality',
        category: 'housekeeping',
        scope: 'unit',
        possible: true,
        reservations: ['rsv-7d4f21c4d58c', 'rsv-844fbcc19919'],
      },
      {
        key: 'washer',
        title: 'Known washing machine fault',
        category: 'maintenance',
        scope: 'unit',
      },
      {
        key: 'parking',
        title: 'Garage remote inaccessible on arrival',
        category: 'parking',
        scope: 'reservation',
        possible: true,
      },
      {
        key: 'entry',
        title: 'December building access change',
        category: 'access',
        scope: 'building',
        possible: true,
      },
    ],
    cases: [
      {
        key: 'clean',
        incident: 'turnover',
        reservation: 'rsv-7d4f21c4d58c',
        title: 'Cleaning and linen shortfall on arrival',
        priority: 'High',
        possible: true,
      },
      {
        key: 'laundry',
        incident: 'washer',
        reservation: 'rsv-7d4f21c4d58c',
        title: 'Broken washer despite earlier promise',
        priority: 'High',
        possible: true,
      },
      {
        key: 'garage',
        incident: 'parking',
        reservation: 'rsv-7d4f21c4d58c',
        title: 'Garage access and parking charge',
        priority: 'Normal',
        possible: true,
      },
      {
        key: 'door',
        incident: 'entry',
        reservation: 'rsv-7d4f21c4d58c',
        title: 'Building code no longer works',
        priority: 'Urgent',
        possible: true,
      },
    ],
    work: [
      {
        key: 'existing-clean',
        incident: 'turnover',
        title: 'Reference the outgoing stay’s departure clean',
        team: 'Housekeeping',
        kind: 'task',
        possible: true,
        sourceJob: 31295767,
      },
      {
        key: 'redo',
        incident: 'turnover',
        title: 'Verify beds, sofa bed, waste and five towels after a reclean',
        team: 'Housekeeping',
        kind: 'task',
        possible: true,
        after: 'existing-clean',
      },
      {
        key: 'existing-repair',
        incident: 'washer',
        title: 'Track existing washer repair and part availability',
        team: 'Maintenance',
        kind: 'task',
        sourceJob: 31143390,
      },
      {
        key: 'laundry',
        incident: 'washer',
        title: 'Offer laundry alternative before kits are needed',
        team: 'Guest care',
        kind: 'decision',
        possible: true,
      },
      {
        key: 'refund',
        incident: 'parking',
        title: 'Review unused garage charge',
        team: 'Guest Experience',
        kind: 'decision',
        possible: true,
      },
      {
        key: 'code',
        incident: 'entry',
        title: 'Notify eligible stays of the December code change',
        team: 'Local team',
        kind: 'task',
        possible: true,
      },
    ],
    analysis: [
      'Carlos and Tobias are different reservations on one unit. Departure cleaning has a preceding checkout dependency. The checklist saying Finished and the later guest complaint can coexist. Open corrective cleaning work if the complaint arrives.',
      'The source already has an unscheduled washer repair. Attach the future laundry complaint to that work rather than creating a second repair. Track the match and laundry deadline separately from part delivery.',
      'Parking access and a possible refund belong to Carlos’s booking. The December door change is separate building-wide access work, and a lockout case is conditional on the failure to notify.',
    ],
  },
  {
    id: 'S06',
    stays: {
      'rsv-20f03ee86992': 'Outgoing Hoffmann family',
      'rsv-a461f8854adb': 'Incoming Berger family',
    },
    incidents: [
      {
        key: 'handover',
        title: 'Top 7 turnover and competing access requests',
        category: 'schedule',
        scope: 'unit',
        reservations: ['rsv-20f03ee86992', 'rsv-a461f8854adb'],
      },
      {
        key: 'alarm',
        title: 'Beeping smoke detector in children’s room',
        category: 'safety',
        scope: 'unit',
        reservations: ['rsv-20f03ee86992', 'rsv-a461f8854adb'],
      },
    ],
    cases: [
      {
        key: 'alarm',
        incident: 'alarm',
        reservation: 'rsv-20f03ee86992',
        title: 'Smoke detector beeping overnight',
        priority: 'Urgent',
        messages: [3, 4, 5],
      },
      {
        key: 'late',
        incident: 'handover',
        reservation: 'rsv-20f03ee86992',
        title: 'Hoffmann late checkout request',
        priority: 'High',
        messages: [6, 7],
      },
      {
        key: 'early',
        incident: 'handover',
        reservation: 'rsv-a461f8854adb',
        title: 'Berger early arrival request',
        priority: 'High',
        messages: [3, 4, 5, 6, 7],
      },
      {
        key: 'repeat',
        incident: 'alarm',
        reservation: 'rsv-a461f8854adb',
        title: 'Berger reports the same detector',
        priority: 'Urgent',
        possible: true,
      },
    ],
    work: [
      {
        key: 'checkout',
        incident: 'handover',
        title: 'Confirm actual outgoing checkout and reply to both stays',
        team: 'Guest care',
        kind: 'task',
        details: {
          requestedCheckout: '13:00',
          requestedCheckIn: '09:00',
          cleaningStartAtSnapshot: '11:00',
          replacementCleaningStart: '12:00',
        },
      },
      {
        key: 'clean',
        incident: 'handover',
        title: 'Check departure cleaning schedule',
        team: 'Housekeeping',
        kind: 'task',
        sourceJob: 31961140,
        after: 'checkout',
      },
      {
        key: 'inspect',
        incident: 'alarm',
        title: 'Escalate detector inspection to qualified staff',
        team: 'Local team',
        kind: 'task',
      },
      {
        key: 'release',
        incident: 'handover',
        title: 'Confirm readiness after the clean and safety review',
        team: 'Guest care',
        kind: 'decision',
        possible: true,
        after: 'clean',
        details: { additionalGate: 'inspect' },
      },
    ],
    analysis: [
      'Model three open cases from the two conversations: late checkout, early arrival, and the detector issue. The first two share the turnover calendar; the detector has its own unit incident and survives the outgoing booking.',
      'Keep requested times separate from confirmed times. Cleaning can start only after checkout. A staffing delay changes the feasible window for early check-in. Release also depends on the safety review.',
      'A detector complaint from the incoming family opens their own guest case on the same unit issue. Keep both conversations private and route the detector decision to qualified staff.',
    ],
  },
  {
    id: 'S07',
    stays: {
      'rsv-42e3c5922f83': 'Extension requester',
      'rsv-0a334b7e3d49': 'Confirmed overlapping future stay in Top 3',
      'rsv-7cb7747f20b4': 'Penthouse outgoing before possible competing booking',
    },
    incidents: [
      {
        key: 'extension',
        title: 'Company-funded extension decision',
        category: 'schedule',
        scope: 'reservation',
        reservations: ['rsv-42e3c5922f83', 'rsv-0a334b7e3d49'],
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'extension',
        reservation: 'rsv-42e3c5922f83',
        title: 'Can I stay one more week?',
        priority: 'Normal',
        messages: [3, 4, 5, 6],
      },
    ],
    work: [
      {
        key: 'availability',
        incident: 'extension',
        title: 'Check Top 3 and alternatives against confirmed bookings',
        team: 'Central Ops',
        kind: 'task',
        details: {
          requestedDeparture: '2026-12-07',
          candidateUnit: 'unt-f7264edf7620',
          verifiedConstraints: ['desk', 'stable internet'],
        },
      },
      {
        key: 'quote',
        incident: 'extension',
        title: 'Quote rate and confirm company invoicing',
        team: 'FinOps',
        kind: 'decision',
        possible: true,
        after: 'availability',
      },
      {
        key: 'clean',
        incident: 'extension',
        title: 'Review the existing departure clean only if the extension is booked',
        team: 'Housekeeping',
        kind: 'task',
        sourceJob: 31186268,
        possible: true,
        after: 'quote',
      },
    ],
    relations: [
      {
        target: 'S14',
        kind: 'calendar_conflict',
        explanation:
          'Laura already has Top 3 booked for December 2–6. Arjun’s requested extension would overlap that confirmed stay.',
      },
    ],
    analysis: [
      'An extension request is not a confirmed booking. Arjun asks through December 7. Laura already has Top 3 for December 2–6, so the desired unit cannot be promised for the full interval.',
      'The possible Penthouse booking changes alternative inventory after 14:20. Keep that event distinct from snapshot bookings. Check the work setup, total rate, company approval and invoice recipient before committing an alternative.',
      'Only a confirmed extension changes dates or replaces a booking and departure clean. The guest case closes with an accepted booking or a clearly communicated decline.',
    ],
  },
  {
    id: 'S08',
    stays: {
      'rsv-e4c67947410e': 'Robert’s Expedia reservation',
      'rsv-35d51096e409': 'Mei’s overlapping reservation',
      'rsv-c3c3c18f9dec': 'Current stay ending before Robert',
    },
    incidents: [
      {
        key: 'overlap',
        title: 'Confirmed reservations overlap in Kanalblick 1.2',
        category: 'schedule',
        scope: 'unit',
        reservations: ['rsv-e4c67947410e', 'rsv-35d51096e409'],
      },
    ],
    cases: [
      {
        key: 'robert',
        incident: 'overlap',
        reservation: 'rsv-e4c67947410e',
        title: 'Robert requests check-in details',
        priority: 'High',
        possible: true,
      },
      {
        key: 'mei',
        incident: 'overlap',
        reservation: 'rsv-35d51096e409',
        title: 'Mei’s arrival is affected by a booking overlap',
        priority: 'High',
        possible: true,
      },
    ],
    work: [
      {
        key: 'conflict',
        incident: 'overlap',
        title: 'Resolve overlapping bookings before sending access',
        team: 'Central Ops',
        kind: 'task',
        details: {
          rule: 'intersect confirmed occupancy intervals',
          bookingCount: 2,
          automationGate: 'check-in guide',
        },
      },
      {
        key: 'guides',
        incident: 'overlap',
        title: 'Release the correct private guide after allocation is confirmed',
        team: 'Guest care',
        kind: 'decision',
        possible: true,
        after: 'conflict',
      },
    ],
    relations: [
      {
        target: 'S09',
        kind: 'same_unit_context',
        explanation:
          'The current stay in the same apartment has a separate Wi-Fi fault. The observations do not establish causation.',
      },
    ],
    analysis: [
      'There is no guest complaint at the snapshot. The overlap is discoverable by joining confirmed stays on the same unit and intersecting their occupancy intervals: Robert December 3–6 and Mei December 4–7.',
      'Open one internal Central Ops incident. Gate access automation while the allocation is unresolved. Robert and Mei have separate private communication tracks once they contact staff or are affected.',
      'Both automated guide sends are listed as future events. The later report of another person’s belongings is conditional on no correction. Close after clearing the overlap and communicating the correct assignments.',
    ],
  },
  {
    id: 'S09',
    stays: { 'rsv-c3c3c18f9dec': 'Current guest working remotely' },
    incidents: [
      {
        key: 'internet',
        title: 'Kanalblick 1.2 internet interruption',
        category: 'wifi',
        scope: 'unit',
        reservations: ['rsv-c3c3c18f9dec'],
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'internet',
        reservation: 'rsv-c3c3c18f9dec',
        title: 'Internet down before an important call',
        priority: 'High',
      },
    ],
    work: [
      {
        key: 'diagnose',
        incident: 'internet',
        title: 'Check provider status and identify the installed router',
        team: 'Local team',
        kind: 'task',
        details: {
          guestDeadline: '11:00',
          reportedHardware: 'FRITZ!Box',
          olderInstruction: 'Vodafone Station',
          historicalJob: 31906841,
        },
      },
      {
        key: 'restore',
        incident: 'internet',
        title: 'Ask Henrik to confirm service after the reported recovery',
        team: 'Guest care',
        kind: 'task',
        possible: true,
        after: 'diagnose',
      },
      {
        key: 'comp',
        incident: 'internet',
        title: 'Review compensation if requested after restoration',
        team: 'Guest Experience',
        kind: 'decision',
        possible: true,
        after: 'restore',
      },
    ],
    analysis: [
      'The failed restart and hardware mismatch are evidence, not grounds for retrying the same instruction. Keep the 11:00 call as the guest deadline. A provider status report can shift the diagnosis to external service without proving which other apartments are affected.',
      'The stated 13:00 ETA is from a possible provider status update. Henrik’s “It is back” confirms his outcome. Record the stale equipment guide separately from the restored outage.',
      'A compensation request the next morning needs its own decision. It does not require reopening the technical incident if service remains restored.',
    ],
  },
  {
    id: 'S10',
    stays: { 'rsv-7cb7747f20b4': 'Current stay named in complaint' },
    incidents: [
      {
        key: 'noise',
        title: 'Building-management noise complaint',
        category: 'conduct',
        scope: 'unit',
      },
      {
        key: 'damage',
        title: 'Post-checkout damage and cleaning observations',
        category: 'housekeeping',
        scope: 'unit',
        possible: true,
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'noise',
        reservation: 'rsv-7cb7747f20b4',
        title: 'The neighbours called the police',
        priority: 'High',
        messages: [3, 4],
      },
    ],
    work: [
      {
        key: 'statement',
        incident: 'noise',
        title: 'Review management’s email and prepare Monday statement',
        team: 'Local team',
        kind: 'task',
        details: { dueDay: '2026-11-30', evidence: 'Building management email' },
      },
      {
        key: 'warning',
        incident: 'noise',
        title: 'Review the guest response and agree a contact plan',
        team: 'Guest care',
        kind: 'task',
      },
      {
        key: 'inspect',
        incident: 'damage',
        title: 'Record evidence from the scheduled departure clean',
        team: 'Housekeeping',
        kind: 'task',
        sourceJob: 31215138,
        possible: true,
      },
      {
        key: 'charge',
        incident: 'damage',
        title: 'Review damage responsibility and any charge',
        team: 'Guest Experience',
        kind: 'decision',
        possible: true,
        after: 'inspect',
      },
    ],
    analysis: [
      'The complaint originates in a building-management email. Store its allegations, police timestamp, owner relationship and deadline separately from what Rhys later says. The apartment can have recurring complaints across reservations without assigning older incidents to Rhys.',
      'The guest conversation supplies prior dinner permission and the quiet-hours instruction. Owner and building-management messages stay internal. A repeat complaint that night depends on staff inaction.',
      'Post-checkout findings are a separate inspection track. Keep evidence and approval separate from a payment decision. Close each track on its own outcome.',
    ],
  },
  {
    id: 'S11',
    stays: {
      'rsv-3a2725a885d0': 'Chloé, current guest at snapshot',
      'rsv-640448e63676': 'Mateusz, next arrival',
    },
    incidents: [
      {
        key: 'pest',
        title: 'Suspected bed bugs in Stadtbahn Studio',
        category: 'habitability',
        scope: 'unit',
        reservations: ['rsv-3a2725a885d0', 'rsv-640448e63676'],
      },
      {
        key: 'claim',
        title: 'Chloé’s hotel expense and last-night refund',
        category: 'compensation',
        scope: 'reservation',
        possible: true,
        reservations: ['rsv-3a2725a885d0'],
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'pest',
        reservation: 'rsv-3a2725a885d0',
        title: 'Bites in the bed',
        priority: 'Urgent',
        messages: [4, 5],
      },
      {
        key: 'arrival',
        incident: 'pest',
        reservation: 'rsv-640448e63676',
        title: 'Mateusz’s arrival and luggage options',
        priority: 'Urgent',
        possible: true,
      },
    ],
    work: [
      {
        key: 'hold',
        incident: 'pest',
        title: 'Review a unit hold and an alternative for Mateusz',
        team: 'Central Ops',
        kind: 'decision',
        details: { scope: 'unit', action: 'temporary hold', state: 'proposed' },
      },
      {
        key: 'inspect',
        incident: 'pest',
        title: 'Arrange inspection and confirm access with the owner',
        team: 'Local team',
        kind: 'task',
      },
      {
        key: 'clean',
        incident: 'pest',
        title: 'Review departure clean schedule pending inspection',
        team: 'Housekeeping',
        kind: 'task',
        sourceJob: 31601188,
      },
      {
        key: 'reimburse',
        incident: 'claim',
        title: 'Verify hotel receipt and review last-night refund separately',
        team: 'Guest Experience',
        kind: 'decision',
        possible: true,
        reservation: 'rsv-3a2725a885d0',
        details: {
          currency: 'EUR',
          hotelAmount: 148,
          refundNights: 1,
          state: 'claimed',
          sourceEvent: 2,
        },
      },
      {
        key: 'clear',
        incident: 'pest',
        title: 'Review treatment, follow-up visit and unit release',
        team: 'Local team',
        kind: 'decision',
        possible: true,
        after: 'inspect',
        details: { firstOfferedVisit: '2026-12-02', repeatAfterDays: 14, confirmed: false },
      },
    ],
    analysis: [
      'Chloé reports suspected bed bugs; the photos are later evidence and the source contains attachment descriptions. Mateusz’s next arrival is at risk on the same apartment. His luggage request opens a separate private thread if it arrives.',
      'The owner heard about Chloé leaving with her suitcase. The keys are a separate handover fact from her scheduled checkout. Access permission, inspection time, treatment follow-up and unit clearance are separate decisions.',
      'Track the €148 hotel reimbursement and one-night refund as claims requiring evidence and approval. Keep the unit incident open until specialist clearance, even if Chloé’s claim and Mateusz’s relocation are settled.',
    ],
  },
  {
    id: 'S12',
    stays: { 'rsv-4008fed7aa7f': 'Completed stay and outstanding promise' },
    incidents: [
      {
        key: 'promise',
        title: 'Unfulfilled compensation follow-up for Owen',
        category: 'compensation',
        scope: 'reservation',
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'promise',
        reservation: 'rsv-4008fed7aa7f',
        title: 'An old promise',
        priority: 'High',
        messages: [10, 11, 13, 14],
      },
    ],
    work: [
      {
        key: 'review',
        incident: 'promise',
        title: 'Review the original promise and respond by the review deadline',
        team: 'Guest Experience',
        kind: 'task',
        details: {
          claimedPercent: 40,
          reviewLastDay: '2026-11-28',
          historicalJobs: [31370298, 31360996],
        },
      },
      {
        key: 'channel',
        incident: 'promise',
        title: 'Track any later Airbnb dispute or review',
        team: 'Guest Experience',
        kind: 'decision',
        possible: true,
        after: 'review',
      },
    ],
    relations: [
      {
        target: 'S01',
        kind: 'historical_evidence',
        explanation:
          'Earlier fault and repair on the same Loft 31 boiler. Owen’s financial case stays on his completed reservation.',
      },
    ],
    analysis: [
      'The older heating repair was confirmed during Owen’s stay. The open problem is the promise of compensation follow-up. Link the original message and completed jobs as evidence with their own timestamps.',
      'The 40% figure is a request. The review deadline makes communication urgent. A lower offer, channel dispute or two-star review can happen only under the stated conditions.',
      'Close the promise case after communicating the approved outcome and recording any outstanding channel follow-up. Do not reopen the historical repair solely because a refund is requested.',
    ],
  },
  {
    id: 'S13',
    stays: { 'rsv-972e641d2606': 'Upcoming Booking.com stay' },
    incidents: [
      {
        key: 'policy',
        title: 'Pet-policy permission for Julia’s stay',
        category: 'policy',
        scope: 'reservation',
      },
      {
        key: 'building-rule',
        title: 'Building-management pet-policy observation',
        category: 'policy',
        scope: 'building',
        possible: true,
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'policy',
        reservation: 'rsv-972e641d2606',
        title: 'Can I bring my dog?',
        priority: 'Normal',
      },
    ],
    work: [
      {
        key: 'policy',
        incident: 'policy',
        title: 'Reconcile listing wording with the front-building rules',
        team: 'Local team',
        kind: 'task',
        reservation: 'rsv-972e641d2606',
      },
      {
        key: 'cancel',
        incident: 'policy',
        title: 'Review request for a fee-free cancellation',
        team: 'Guest Experience',
        kind: 'decision',
        possible: true,
        after: 'policy',
        reservation: 'rsv-972e641d2606',
      },
    ],
    analysis: [
      'The guest asks permission for a specific reservation. Keep the Booking.com wording, apartment policy and building rules as distinct sources. Staff need to resolve the discrepancy before granting permission.',
      'A fee-free cancellation is a later request and needs approval. The building-management complaint is conditional on the guest arriving with the dog; if it happens, identify a separate building-policy observation.',
      'Close with a recorded permission decision or completed approved cancellation, and a clear German reply to Julia.',
    ],
  },
  {
    id: 'S14',
    stays: { 'rsv-0a334b7e3d49': 'Upcoming family stay in Top 3' },
    incidents: [
      {
        key: 'items',
        title: 'Cot and high-chair fulfillment for Top 3',
        category: 'housekeeping',
        scope: 'reservation',
      },
      {
        key: 'parking',
        title: 'Parking availability for Laura',
        category: 'parking',
        scope: 'reservation',
      },
      {
        key: 'late',
        title: 'Arrival shifts past midnight',
        category: 'access',
        scope: 'reservation',
        possible: true,
      },
    ],
    cases: [
      {
        key: 'main',
        incident: 'items',
        reservation: 'rsv-0a334b7e3d49',
        title: 'Questions in Italian · Travel cot',
        priority: 'Normal',
        messages: [2, 3],
      },
      {
        key: 'parking',
        incident: 'parking',
        reservation: 'rsv-0a334b7e3d49',
        title: 'Parking for Laura’s rental car',
        priority: 'Normal',
        messages: [2, 3],
      },
    ],
    work: [
      {
        key: 'inventory',
        incident: 'items',
        title: 'Verify cot inventory and coordinate delivery before arrival',
        team: 'Housekeeping',
        kind: 'task',
        details: { item: 'travel cot', quantity: 1 },
      },
      {
        key: 'chair',
        incident: 'items',
        title: 'Add high-chair fulfillment if requested',
        team: 'Housekeeping',
        kind: 'task',
        possible: true,
        details: { item: 'high chair', quantity: 1 },
      },
      {
        key: 'park',
        incident: 'parking',
        title: 'Check parking options and any payment requirements',
        team: 'Guest care',
        kind: 'task',
      },
      {
        key: 'late',
        incident: 'late',
        title: 'Confirm the updated arrival channel and guide validity',
        team: 'Guest care',
        kind: 'task',
        possible: true,
        details: { estimatedArrivalLocal: '2026-12-03T01:00:00', preferredLanguage: 'it' },
      },
    ],
    relations: [
      {
        target: 'S07',
        kind: 'calendar_constraint',
        explanation: 'Laura’s confirmed booking constrains Arjun’s proposed Top 3 extension.',
      },
    ],
    analysis: [
      'One Italian conversation contains independent cot and parking requests and an already answered check-in question. Open two work tracks under the same reservation, preserving the shared original message.',
      'A high chair, if requested later, is another fulfillment item on the cot track. Parking needs separate availability and payment confirmation. The flight delay updates arrival after midnight without changing the booking dates.',
      'One outbound Italian reply can summarize confirmed actions. Each request retains a separate status so a parking delay cannot hide a completed cot delivery.',
    ],
  },
];

// Entries follow the source event order. A single event may affect two incident tracks.
export const eventIncidents: Record<string, string[][]> = {
  S01: [
    ['boiler'],
    ['boiler'],
    ['boiler'],
    ['boiler', 'accommodation'],
    ['boiler'],
    ['boiler', 'accommodation'],
    ['boiler'],
  ],
  S02: [
    ['lock'],
    ['lock'],
    ['lock'],
    ['lock'],
    ['lock'],
    ['lock'],
    ['lock'],
    ['lock'],
    ['lock', 'key'],
    ['S04:heat'],
  ],
  S03: [['mould'], ['mould'], ['mould'], ['mould'], ['mould']],
  S04: [['heat'], ['heat'], ['heat'], ['heat'], ['heat']],
  S05: [
    ['turnover'],
    ['turnover'],
    ['turnover'],
    ['parking'],
    ['turnover'],
    ['washer'],
    ['washer'],
    ['parking'],
    ['entry'],
    ['entry'],
  ],
  S06: [['handover'], ['handover'], ['handover'], ['alarm'], ['alarm', 'handover'], ['alarm']],
  S07: [['extension'], ['extension'], ['extension'], ['extension']],
  S08: [['overlap'], ['overlap'], ['overlap'], ['overlap'], ['overlap']],
  S09: [['internet'], ['internet'], ['internet'], ['internet'], ['internet']],
  S10: [['noise'], ['noise'], ['noise'], ['damage']],
  S11: [['pest'], ['pest', 'claim'], ['pest'], ['pest'], ['pest']],
  S12: [['promise'], ['promise'], ['promise']],
  S13: [['policy'], ['policy', 'building-rule']],
  S14: [['items'], ['late']],
};
