# Relay finalist walkthrough

**0:00–0:40 · Open on the operator desk**

“Room 204 says its internet drops on two devices. Maintenance is already investigating. Room 206 is on the same gateway, but the operator has no second report yet. This is where a guest conversation becomes a coordination problem.”

**0:40–1:40 · Teach the building rule**

Have an operator dictate the example using Gradium, or use the typed instruction when rehearsing without provider keys. Extract the draft and change the team to Local team. Preview both the same-gateway match and the separate-gateway example. Publish it. Explain that the very same evaluator runs on live guest reports and that publication preserves the rule version.

**1:40–2:20 · Give the judge a phone**

Open apartment 206 from a printed QR or the approved demo URL. “Our Wi-Fi just went out too.” Verify the stay using the team’s registered phone for the live Vonage version. The judge should receive the private case update on their device.

**2:20–3:20 · Expand the original repair**

Show the evidence behind the suggestion. Link apartment 206 to the investigation, then open the Local team’s field queue. Point out the same repair identifier, two affected apartments, and the field check that waits for repair completion.

**3:20–4:25 · Confirm recovery separately**

Accept, start, and complete the repair. Complete the now-ready connectivity check. Ask apartment 204 to confirm recovery and 206 to choose **Still offline**. Return to the schematic and show the follow-up owner for room 206.

**4:25–5:00 · Close on operations**

Trace the active rule version, worker actions and guest outcomes in the audit history. Open Insights. Explain that ClickHouse counts guest cases separately from incidents. Close with the pilot ask: one property, one approved playbook, one on-call team.

## Demo preparation

Start from a freshly reset fixture database. The two qualifying reports must be within the published window, and the apartment 204 fixture is already seven minutes old at reset. Use separate browser profiles or devices for the two guest sessions and the field operator. Keep a local PostgreSQL-only session available for the recorded walkthrough. Provide the HTTPS URL in the QR shown on a physical phone.
