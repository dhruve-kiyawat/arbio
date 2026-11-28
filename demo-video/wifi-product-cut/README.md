# Relay Wi-Fi product walkthrough

A 40-second, 1920 × 1080 cut built from four synchronized Relay browser recordings. Desktop footage was captured at 2360 × 1520 and guest footage at 880 × 1700 before reframing. The camera follows the composer, Inbox, and field work. The report transfer originates at the recorded Send button and ends at the measured Inbox row.

The fixture provides a local attachment picker and English translation for the recording. Both have prototype labels inside the UI. The app saves the real report text and creates a real task. The second guest receives the real playbook update after an operator links the reports to the active repair. The playbook wording is specific to this isolated recording.

## Edit and render

- `take.json` stores the captured action times and positions.
- `camera.js` holds the camera moves and highlights. `style.css` defines the frame.
- `build.mjs` generates the HyperFrames entry point and narration. On macOS it uses the Daniel voice and FFmpeg.
- Run `npm run build`, `npm run check`, and `npm run render` in this directory.

## Recapture

From the repo root, choose a fresh local data directory beginning with `.local/wifi-product-` and leave `DATABASE_URL` unset.

```sh
RELAY_DATA_DIR=.local/wifi-product-retake DEMO_MODE=true node --import tsx demo-video/wifi-product-cut/seed-recording.ts
GEMINI_API_KEY='' GRADIUM_API_KEY='' CLICKHOUSE_URL='' RELAY_DATA_DIR=.local/wifi-product-retake DEMO_MODE=true PORT=3040 npm run dev
```

In a second terminal, run `node demo-video/wifi-product-cut/record.mjs`, then build and render again. Recording updates the synthetic database.
