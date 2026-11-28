from pathlib import Path
from html import escape
import json
import subprocess

root = Path(__file__).resolve().parent
scenes = json.loads((root / "scenes.json").read_text())
assets = root / "assets"
assets.mkdir(exist_ok=True)
sequence = []
offset = 0
for scene in scenes:
    name = scene["file"]
    voice = assets / (name + ".mp3")
    if not voice.exists():
        raw = voice.with_suffix(".aiff")
        subprocess.run(
            ["say", "-v", "Samantha", "-r", "171", "-o", str(raw), scene["narration"]], check=True
        )
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-y",
                "-i",
                str(raw),
                "-af",
                "loudnorm=I=-18:LRA=8:TP=-1.5",
                "-ar",
                "48000",
                "-b:a",
                "112k",
                str(voice),
            ],
            check=True,
        )
        raw.unlink()
    duration = float(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
                str(voice),
            ]
        )
    )
    window = scene["seconds"]
    if duration > window - 0.75:
        tempo = duration / (window - 0.9)
        temporary = voice.with_name(name + "-fit.mp3")
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-y",
                "-i",
                str(voice),
                "-af",
                f"atempo={tempo:.4f}",
                str(temporary),
            ],
            check=True,
        )
        temporary.replace(voice)
    duration = float(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
                str(voice),
            ]
        )
    )
    kind = " phone" if name == "self-service" else ""
    sequence.append(
        f"""
      <section class="clip scene{kind}" data-start="{offset}" data-duration="{window}" data-track-index="1">
        <header>
          <span class="section-label">{escape(scene["label"])}</span
          ><span class="brand">relay<span>.</span></span>
        </header>
        <div class="scene-body">
          <div class="description">
            <h1>{escape(scene["title"])}</h1>
            <p>{escape(scene["line"])}</p>
          </div>
          <div class="product" data-layout-allow-overflow>
            <img src="captures/{name}.png" alt="{escape(scene["label"])} product screen" />
          </div>
        </div>
        <footer>
          <span>Arbio · Hackathon walkthrough</span><span>Local demo · Synthetic data</span>
        </footer>
      </section>
      <audio
        id="narration-{name}"
        class="clip"
        data-start="{offset + 0.4}"
        data-duration="{duration:.3f}"
        data-track-index="2"
        src="assets/{name}.mp3"
      ></audio>
""".strip(
            "\n"
        )
    )
    offset += window

head = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Relay for Arbio</title>
    <script src="assets/gsap.min.js"></script>
    <style>
      * {{
        box-sizing: border-box;
      }}
      body {{
        margin: 0;
        background: #25243d;
        color: #fff;
        font-family: system-ui, sans-serif;
      }}
      [data-composition-id] {{
        position: relative;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #25243d;
      }}
      .scene {{
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        padding: 41px 64px 30px;
        background: linear-gradient(145deg, #282642, #292641 64%, #3c355d);
      }}
      header,
      footer {{
        display: flex;
        align-items: center;
        justify-content: space-between;
      }}
      header {{
        height: 49px;
      }}
      footer {{
        height: 38px;
        flex: none;
        margin-top: auto;
        border-top: 1px solid #514967;
        color: #e2ddf3;
        font-size: 28px;
      }}
      .section-label {{
        color: #cef696;
        font-size: 29px;
        font-weight: 700;
      }}
      .brand {{
        font-size: 39px;
        font-weight: 800;
        letter-spacing: -0.08em;
      }}
      .brand > span {{
        color: #d1f5a3;
      }}
      .scene-body {{
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: 415px minmax(0, 1fr);
        gap: 36px;
        align-items: center;
      }}
      .description h1 {{
        font-size: 56px;
        letter-spacing: -0.055em;
        line-height: 1.02;
        margin: 0 0 20px;
        max-width: 410px;
      }}
      .description p {{
        font-size: 30px;
        line-height: 1.35;
        color: #e3dcf4;
        margin: 0;
        max-width: 380px;
      }}
      .product {{
        min-width: 0;
        display: grid;
        place-items: center;
        overflow: hidden;
        border-radius: 18px;
        border: 1px solid #726b91;
        background: #f6f6fa;
        box-shadow: 0 20px 45px #14132455;
      }}
      .product img {{
        width: 100%;
        max-height: 800px;
        object-fit: contain;
        display: block;
      }}
      .phone .scene-body {{
        grid-template-columns: 1fr 680px;
      }}
      .phone .description {{
        padding-left: 140px;
      }}
      .phone .product {{
        width: 355px;
        justify-self: start;
        border-radius: 24px;
        border: 5px solid #181729;
      }}
      .phone .product img {{
        max-height: 800px;
        object-fit: contain;
      }}
    </style>
  </head>
  <body>
    <div
      data-composition-id="relay-walkthrough"
      data-width="1920"
      data-height="1080"
      data-duration="{offset}"
      data-fps="24"
    >
"""

tail = """
    </div>
    <script>
      const timeline = gsap.timeline({ paused: true });
      document.querySelectorAll('.scene').forEach((scene) => {
        const start = Number(scene.dataset.start);
        const length = Number(scene.dataset.duration);
        timeline.fromTo(
          scene.querySelector('.description'),
          { opacity: 0, y: 14 },
          { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out' },
          start,
        );
        timeline.fromTo(
          scene.querySelector('.product img'),
          { scale: 1 },
          { scale: 1.04, duration: length - 0.05, ease: 'none' },
          start,
        );
      });
      window.__timelines = window.__timelines || {};
      window.__timelines['relay-walkthrough'] = timeline;
    </script>
  </body>
</html>
"""

document = head + "\n\n".join(sequence) + tail
(root / "index.html").write_text(document)
