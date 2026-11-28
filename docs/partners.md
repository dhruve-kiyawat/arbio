# Live partner integrations

All four adapters run on the application server in `server/partners.ts`. They use Node's built-in HTTP client. Restart the app after changing its environment. Configuration status indicates that the required settings exist. A successful live request is the end-to-end check for an account.

| Service | Required server environment | Optional settings |
| --- | --- | --- |
| Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` defaults to `gemini-4-hydrogen` |
| Gradium | `GRADIUM_API_KEY` | `GRADIUM_VOICE_ID` defaults to the English voice `Bla6SbVMczYnOhfK` |
| Vonage Verify | `VONAGE_API_KEY`, `VONAGE_API_SECRET` | `VONAGE_BRAND` defaults to `Arbio` |
| Vonage service SMS | Same account as Verify and `VONAGE_SMS_FROM` | Choose an approved sender for the destination country |
| ClickHouse | `CLICKHOUSE_URL` set to the database service’s HTTP(S) endpoint | `CLICKHOUSE_USER` and `CLICKHOUSE_DATABASE` default to `default`. Set `CLICKHOUSE_PASSWORD` to the database user’s password from the service connection dialog. |

## Teach a rule and triage a guest

Enable a Gemini API project with access to Hydrogen. The operator’s rule instruction is extracted into editable fields with missing values exposed. Guest triage uses the current transcript and approved facts for a verified stay. Operator suggestions use the same structured contract. Every result includes the model name. Requests set `store: false`. The application controls rule publication, task changes and guest access. [Gemini structured outputs](https://aistudio.google.com/docs/structured-output) · [Gemini models](https://aistudio.google.com/docs/models)

Rehearse by dictating two different team names and checking that the candidate team follows the instruction. Then type a Wi-Fi report with a failed step and check that the staff view preserves the attempted fix. Provider failures leave the application’s manual or demo paths available.

## Realtime speech

The server exchanges its Gradium key for a single-use token. The browser requests one token per STT or TTS WebSocket. Microphone input is signed 16-bit mono PCM with a matching sample rate. Transcription uses `/api/speech/asr` and spoken replies use `/api/speech/tts`. The server adapter returns the token’s expiration time and configured voice. Voice requires microphone permission and a secure browser context. Use HTTPS for a guest’s actual phone, or localhost when rehearsing on one device. [Gradium browser WebSockets](https://docs.gradium.ai/guides/browser-websockets) · [Gradium microphone recipe](https://docs.gradium.ai/guides/recipes/browser-microphone-stt)

Rehearse rule dictation, a guest report and spoken playback on the target device. Text input remains available if the token exchange or microphone fails.

## Stay verification and updates

Use a Vonage account enabled for Verify v2 and register a team-controlled demo phone on the reservation. The app verifies the private stay PIN before sending a six-digit SMS challenge to that phone. The server receives a request ID from Vonage and checks the submitted code against that ID. Only a completed response for the same request ID is successful. Service updates use a separate outbound SMS call and an opted-in guest’s registered number. A successful service SMS response confirms provider acceptance. Handset delivery requires a carrier delivery receipt. [Vonage Verify v2 reference](https://developer.vonage.com/en/api/verify.v2) · [SMS API reference](https://developer.vonage.com/en/api/sms)

Try one incorrect code and one correct code. Confirm that opting out prevents milestone SMS. The live provider helpers never generate a replacement OTP on vendor failure. Vonage’s SMS client reference is correlation metadata. A provider timeout after submission is ambiguous and needs reconciliation before resending.

## Analytics

Use a ClickHouse Cloud HTTPS endpoint and database, or a local ClickHouse HTTP endpoint. The configured database must exist. On its first read or write, the adapter creates `arbio_events` using `CREATE TABLE IF NOT EXISTS`. Grant the runtime access to create this table and to select and insert rows. Exporters provide opaque internal entity identifiers and an event type. The row allowlist has no columns for names, voice, transcript content, PINs or phone numbers. [ClickHouse HTTP interface](https://clickhouse.com/docs/interfaces/http)

Events are keyed by property ID and stable event ID in a ReplacingMergeTree table. Queries use `FINAL` before aggregating, including before duration averages, so export retries do not inflate metrics. Counts distinguish guest cases from operational incidents. Timing metrics average populated `durationSeconds` on `staff.first_action` and `case.recovered`; reopened and self-service totals count distinct case IDs on `case.reopened` and `case.self_service`. Rehearse a two-apartment shared repair and check that the dashboard counts two cases and one underlying incident.
