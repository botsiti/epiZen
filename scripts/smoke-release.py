"""Verify production vault hydration in a hidden webview locally or on the hosted release Mac."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


def contents(folder):
    return {file.relative_to(folder): hashlib.sha256(file.read_bytes()).digest()
            for file in folder.rglob("*") if file.is_file()}


def main():
    if sys.platform != "darwin":
        raise SystemExit("The production smoke check requires macOS.")
    hosted = os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    executable = Path(sys.argv[1]).resolve(strict=True) / "Contents/MacOS/epizen"
    if not hosted and b"EPIZEN_BACKGROUND_PREVIEW" not in executable.read_bytes():
        raise SystemExit("Build the current production app first. Older apps may show a window.")
    fixture = Path(__file__).resolve().parents[1] / "demo-vault"
    with tempfile.TemporaryDirectory(prefix="epizen-release-") as directory:
        parent = Path(directory).resolve()
        vault = parent / "demo-vault"
        shutil.copytree(fixture, vault)
        expected = contents(vault)
        note = "Rating/music/Glasshouse Weather.md"
        if not (vault / note).is_file():
            raise RuntimeError(f"Missing release fixture: {note}")
        config = parent / "config"
        config.mkdir()
        settings = config / "settings.json"
        # Restoring a real note publishes it to recentFiles only after the webview has
        # read the vault through the production bridge and restored the workspace.
        settings.write_text(json.dumps({
            "vaults": {str(vault): {"complete": True, "plugins": {}}},
            "workspace": {"vault": str(vault), "active": 0, "tabs": [
                {"view": {"kind": "note", "path": note}, "pinned": False}]},
        }))
        env = {**os.environ, "EPIZEN_CONFIG_DIR": str(config), "EPIZEN_PREVIEW_DESKTOP_ONLY": "1"}
        env.pop("EPIZEN_VAULT", None)
        if not hosted:
            env["EPIZEN_BACKGROUND_PREVIEW"] = "1"
        app = subprocess.Popen([str(executable), "--vault", str(vault)], env=env)
        try:
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline:
                if app.poll() is not None:
                    raise RuntimeError(f"Production app exited during startup ({app.returncode})")
                workspace = json.loads(settings.read_text()).get("workspace", {})
                if workspace.get("vault") == str(vault) and workspace.get("recentFiles", [])[:1] == [note]:
                    break
                time.sleep(0.25)
            else:
                raise RuntimeError("Production webview did not restore the fixture note")
        finally:
            if app.poll() is None:
                app.terminate()
                try:
                    app.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    app.kill()
                    app.wait()
        if contents(vault) != expected:
            raise RuntimeError("Opening the fixture changed its contents")
        print("Production app restored the fixture note. All vault files match their original bytes.")


if __name__ == "__main__":
    main()
