"""Generate local narration stems with the same macOS voice as Relay's original demo."""

import json
import subprocess
import tempfile
from pathlib import Path

project = Path(__file__).resolve().parent

for line in json.loads((project / "narration.json").read_text()):
    output = project / "assets" / f"{line['id']}.mp3"
    with tempfile.TemporaryDirectory() as temporary:
        source = Path(temporary) / "voice.aiff"
        subprocess.run(
            ["say", "-v", "Samantha", "-r", "192", "-o", str(source), line["text"]],
            check=True,
        )
        subprocess.run(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                "-af", "highpass=f=75,loudnorm=I=-17:LRA=7:TP=-2",
                "-ar", "44100", "-q:a", "3", str(output),
            ],
            check=True,
        )
        duration = subprocess.check_output(
            [
                "ffprobe", "-v", "error", "-show_entries", "format=duration",
                "-of", "csv=p=0", str(output),
            ],
            text=True,
        ).strip()
        print(f"{line['id']}: {duration}s")
