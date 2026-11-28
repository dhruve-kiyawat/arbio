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
