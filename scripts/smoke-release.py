"""Launch the signed production app on the hosted macOS release runner and verify vault hydration."""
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
    if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or sys.platform != "darwin":
        raise SystemExit("This smoke check uses the hosted macOS release runner's desktop.")
    executable = Path(sys.argv[1]).resolve(strict=True) / "Contents/MacOS/epizen"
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
