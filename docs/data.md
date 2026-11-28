# Property import and case history

Set `DEMO_MODE=false` before importing real records. The selected property ID is `RELAY_PROPERTY_ID`, which defaults to `mitte`. Each collection uses stable upstream record IDs. The importer applies a batch in one transaction.

| Collection | Fields |
| --- | --- |
| properties | id, name, city |
| units | id, propertyId, label, optional network |
| stays | id, reservationId, unitId, arrival, departure, optional pin and phone |
| assets | id, propertyId, name, unitIds |
| workers | id, name, team, propertyId, onShift |

Use timestamps with an explicit UTC offset. Supply a PIN when creating a reservation or rotating its stay credentials. Keep imports containing PINs and phone numbers outside the repository. An existing stay assignment retains its unit. When a guest moves, end the previous assignment and create a new assignment ID.

The apartment QR carries the public unit ID. The stay PIN and phone challenge bind the browser to a dated stay assignment. The guest API retrieves cases from that verified stay and the browser’s own unverified reports for the unit. Internal staff notes and other stays’ records stay outside the guest response.

An incident owns its field tasks and can connect several private guest cases. Linking another case preserves the first repair ID, adds its units and equipment, applies the published team and instruction, and creates a dependent connectivity check. The audit records the rule version and the actor. A recent link can be undone while its field work remains unchanged. Once field work has proceeded, open a separate follow-up to preserve completion evidence.

## Arbio hackathon pack

Clone the [Arbio data pack](https://github.com/Namainchick/arbio-bbh-2026), stop a running embedded database, and import the checkout or its `data` directory.

```sh
git clone https://github.com/Namainchick/arbio-bbh-2026.git .local/arbio-pack
RELAY_DATA_DIR=.local/arbio-full npm run data:import -- .local/arbio-pack
RELAY_DATA_DIR=.local/arbio-full PORT=3006 npm run dev
```

In demo mode, select an Arbio property and staff member on the sign-in screen. Use **Switch demo user** to choose another property. The original **Lindenhof Apartments · Berlin, Mitte** fixture is also seeded on a fresh database in demo mode. `RELAY_PROPERTY_ID` sets the initially selected property. Use `RELAY_DATA_DIR` to keep an imported and a synthetic demo in separate databases.

- The importer resolves PMS parent IDs into the city, property, building and unit hierarchy. Guest routes and QR codes use Arbio unit resource IDs. The UI shows the apartment number.
- The source reservation ID remains stable. Relay creates a dated stay assignment for each current, eligible reservation. Cancelled reservations remain in the source records and cannot authorize guest access. Dates and hours use the source timezone.
- Relay stores all source threads and puts the conversations associated with the 14 example situations into staff review cases. Original transcripts are staff-only. New guest updates still follow the existing stay verification rules.
- Planned and finished maintenance or housekeeping jobs remain separate from guest cases. Relay preserves job IDs, assignees, schedules, notes and finish state. An unscheduled job has no invented due date. Exact reservation matches appear in operator case context.
- Property context shows reservation facts, the source situation, and published knowledge entries that apply to the apartment, building, property, or city. The pack’s standalone emails, lock metadata and future scenario events stay in the source archive.
- Import strips Wi-Fi passwords, door codes and direct contact fields and never reuses a door code as a verification PIN. Demo PIN and test-phone settings come from Relay. The imported seed enables the demo staff roster so each persona can exercise the workflow. Production staff availability and verification credentials require explicit provisioning.
- The pack supplies SSIDs and the building hierarchy. It does not establish shared gateway coverage. Staff can teach and replay rules for an Arbio property. A rule requires a real asset-to-unit mapping before it can suggest a shared repair. The original four-room fixture still demonstrates shared gateway correlation.
- Reimport updates source records by their stable IDs and preserves existing Relay decisions and work progress. Fresh database resets clear the imported data as well as synthetic data, so reimport the pack after running `npm run demo:reset`.

Run `RELAY_URL=http://localhost:3000 node scripts/arbio-check.mjs` to check sign-in and navigation across the four loaded properties, source case context, guest QR pages and property isolation.

## Situation-focused demo

The current demo uses a focused set with all 14 Arbio situations. See the [full case-by-case analysis](arbio-situations.md). Open **Arbio situations** from the Operations overview or Cases. Pick the relevant property at sign-in. The library shows observed cases at the snapshot, possible case tracks, work and decision ownership, affected reservations, and later events.

To build the focused dataset in a fresh directory:

```sh
RELAY_DATA_DIR=.local/situation-demo npm run data:situations -- .local/arbio-pack
RELAY_DATA_DIR=.local/situation-demo npm run dev
```

The loader keeps the source IDs and selects the bookings, jobs, and evidence referenced by the situations. The scenario tables link to Relay’s incidents, cases, tasks, and reservations. The original job record and the later proposed action have separate identities. Later scenario events are available for inspection and never enter the live conversation or notifications automatically.

Stop the server and wait for its process to exit before resetting an embedded database. With a situation dataset loaded, `npm run demo:reset -- .local/arbio-pack` rebuilds that dataset from the source. A fresh database still supports the original synthetic demo and the full pack import.

Run `RELAY_URL=http://localhost:3000 node scripts/situations-check.mjs` to verify the 14 situation models and their property boundaries in the browser.
