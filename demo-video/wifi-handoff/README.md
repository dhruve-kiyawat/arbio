# Relay Wi-Fi handoff

This 43-second clip is the opening segment for the Arbio demo. It uses Relay’s synthetic Lindenhof fixtures and real browser captures. The Wi-Fi settings attachment, the staff translation, and the more specific in-progress reply appear as labeled concept previews. Relay detects the shared gateway, acknowledges the second report, and lets Guest Care confirm the link to the active repair.

| Time | What happens |
| --- | --- |
| 00:00 | Scan the QR code for apartment 201. |
| 00:06 | Read the German guest report and see the illustrative settings attachment. |
| 00:13 | Follow the report to Guest Care and see the proposed English translation. |
| 00:22 | Route the repair to Maintenance. Alex accepts it and starts work. |
| 00:29 | Apartment 202 reports the same outage and receives Relay’s automatic reply. |
| 00:36 | Guest Care confirms the link. Both guest conversations share one repair. |

`index.html`, `style.css`, and `motion.js` contain the editable HyperFrames composition. `narration.json` contains the voice-over text. `python3 narrate.py` regenerates the local narration stems on macOS with Samantha and FFmpeg. The soundtrack is voice-over only.

Run `npm run check` and `npm run render` from this directory to verify and export the composition. To recapture the current app, start a fresh synthetic Relay instance on port 3039 and run `node demo-video/wifi-handoff/capture.mjs` from the repo root.
