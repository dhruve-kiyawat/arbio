# Relay demo video

The two-minute walkthrough uses real browser captures of Relay on synthetic data. The narration describes the local demo. No production guest or provider credentials appear in the video.

- `index.html` is the editable HyperFrames composition.
- `scenes.json` contains the timing, narration and screen text. `compose.py` regenerates the composition. On macOS it uses Samantha for any missing narration stems. FFmpeg and FFprobe are required to generate and time those stems.
- `captures/` contains screenshots from the separate browser sessions in `scripts/browser-check.mjs`. To recapture, start from a freshly reset demo and pass `CAPTURE_DIR=demo-video/captures`.
- `relay-demo.mp4` is the local export. From this folder, run `npm run check` and `npm run render -- --output relay-demo.mp4` to reproduce it.
