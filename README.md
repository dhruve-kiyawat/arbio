# Relay for Arbio

A guest reports an issue by scanning an apartment QR or opening a reservation link. An operator can teach Relay a shared-outage rule, review its result on past examples, and publish it. When another apartment on the same gateway reports trouble, the operator can expand the existing investigation while each guest keeps a private conversation and confirms recovery independently.

## Run the demo

Use Node 24 or later. Run `npm ci` to install dependencies.

The focused Arbio dataset is available via **Arbio situations** in the Operations overview. Read the [case-by-case situation model](docs/arbio-situations.md) or the [setup guide](docs/data.md#situation-focused-demo).

To load the full organizer data into a separate database, follow the [Arbio data import guide](docs/data.md#arbio-hackathon-pack).

### Original shared-outage demo

Use an isolated database for the four-apartment fixture:

```sh
RELAY_DATA_DIR=.local/shared-outage-demo PORT=3006 npm run dev
```

Open **http://localhost:3006** and sign in as **Mara Fischer** to open the operator desk. The app starts with a synthetic property and an investigation for apartment 204. The default database is persistent embedded PostgreSQL using PGlite. Set `DATABASE_URL` to use a PostgreSQL server.

1. Open **Teach a rule**, choose **Use demo instruction**, then extract, replay and publish. The sample routes shared Wi-Fi checks to **Local team**.
2. From **Guest QR**, open apartment 206 in a separate browser profile and send *Our Wi-Fi just went out too*. A guest can submit a report immediately. To verify, enter the demo stay PIN shown on screen, then enter the displayed local OTP.
3. Select **Link to existing repair** on the desk. Verify apartment 204 in another browser profile if you want to watch both guest timelines.
4. Open **http://localhost:3006/field** in a separate profile and sign in as **Luca Stein**. Accept, start and complete the repair. Complete the dependent check once it appears in the ready queue.
5. In the guest views, select **Working again** in 204 and **Still offline** in 206. One case closes and the other keeps an active follow-up.
6. For a standalone fix, open **http://localhost:3006/stay/DEMO-201**, ask *Which Wi-Fi network should I use?*, verify and confirm that the approved network works.

Stop the server and run `RELAY_DATA_DIR=.local/shared-outage-demo npm run demo:reset` to restore the fixture state. Reset shortly before a demo so the seeded 204 report still falls within the rule window. For a real phone, serve over HTTPS and set `PUBLIC_BASE_URL` to that reachable origin so the printed QR points to the server.

## Live providers and deployment

Copy `.env.example` to `.env` and add the partner values listed in [Live partner integrations](docs/partners.md). Local mode gives you a typed workflow, a fixture parser, a clearly marked local OTP, and PostgreSQL insights. A configured Gradium account enables microphone dictation and spoken guest replies. A configured Gemini account enables rule extraction and guest triage. For live Verify and service SMS, set `DEMO_GUEST_PHONE` before seeding and use a team-controlled number.

```sh
npm run build
npm start
```

Host on a Node service with a reachable PostgreSQL endpoint and an HTTPS proxy. Bind `HOST=0.0.0.0` where your hosting service requires it. Use `DEMO_MODE=false`, `SECURE_COOKIE=true`, a real property import and per-worker server-side credentials for a protected installation. Shared sample login and fixture credentials are for the demo. Set `RELAY_PROPERTY_ID` to the property this deployment operates. The operator UI is scoped to one property and the demo building schematic depicts the four fixture apartments.

The local demo and provider configuration are ready for testing. Event and phone provider acceptance are tracked independently of operational state. An ambiguous SMS delivery is recorded for review to avoid sending a duplicate. The support flow remains available during partner outages.

## Data and verification

- **React, Vite and TypeScript** render guest, staff and rule-authoring screens. **Express** implements the role-checked API and runs the outbox worker. Open guest and staff screens receive live updates after database commits. They fall back to periodic refreshes if the stream disconnects.
- **PostgreSQL** stores dated stay assignments, shared assets, evidence-bearing guest cases, incidents, dependent work, approved rules and the audit timeline. A PostgreSQL transaction commits the workflow change and its pending deliveries together.
- **ClickHouse** reads pseudonymous workflow events. The insights screen distinguishes guest reports, underlying incidents, staff response and guest recovery.
- The importer takes a normalized JSON file. Run `npm run data:import -- path/to/property.json`. See [the data contract](docs/data.md). The checked-in fixtures are synthetic.
- Run `npm test` for the evaluator, link and undo behavior, and concurrent assignment. Run `npm run build` for type and bundle checks. The [browser walkthrough](scripts/browser-check.mjs) exercises the complete demo on isolated desktop and mobile sessions. On a fresh demo server, run `RELAY_URL=http://localhost:3000 RELAY_UI_AUDIT=1 node scripts/browser-check.mjs` to include QR downloads, rule edits, failed verification, staff controls, failure recovery, and 320 px layout checks. Set `CHROME_PATH` if Chrome is installed outside its default macOS location.
- The [five-minute presentation](docs/pitch.md) includes the live walkthrough and rehearsal checklist. The editable demo is in [demo-video](demo-video).

## Project status

This is a hackathon prototype built around the challenge fixtures. A property pilot needs the operator’s verified source data, approved workflow rules, production identity configuration and live provider validation.
