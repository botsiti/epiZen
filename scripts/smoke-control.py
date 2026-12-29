"""Hidden macOS WebKit integration check for the local control socket and a disposable vault."""
import uuid
import contextlib
import datetime
import hashlib
import http.client
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / "src-tauri/target/debug/epizen"



def digest(vault):
    return {str(f.relative_to(vault)): hashlib.sha256(f.read_bytes()).digest()
            for f in vault.rglob("*") if f.is_file()}


def wait(check, message):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(0.1)
    raise RuntimeError(message)


@contextlib.contextmanager
def child(command, **kwargs):
    process = subprocess.Popen(command, **kwargs)
    try:
        yield process
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def main():
    if sys.platform != "darwin" or not BINARY.is_file() or b"EPIZEN_BACKGROUND_PREVIEW" not in BINARY.read_bytes():
        sys.exit("Run npm run build:e2e on macOS first.")
    with tempfile.TemporaryDirectory(prefix="epi-") as tmp, contextlib.ExitStack() as cleanup:
        base = Path(tmp).resolve()
        vault, config = base / "demo-vault", base / "cfg"
        shutil.copytree(ROOT / "demo-vault", vault)
        config.mkdir()
        date = datetime.date.today()
        note = vault / "Calendar/2026/days 2026" / date.strftime("%d.%m.%Y.md")
        original = f"""---
date: {date}
period: day
done: 0
---
## Tasks
- [ ] #daily/code — Draft [minutes::0]
- [ ] #daily/book — Review [minutes::0]
## Notes
Preserve [[links]] and unrelated bytes.
"""
        note.write_text(original)
        before = digest(vault)
        prefs = {"complete": True, "periodic": {"day": {"folder": "Calendar/2026/days 2026", "format": "DD.MM.YYYY", "template": ""}},
                 "plugins": dict.fromkeys(["periodic", "search", "library", "checkins", "habits", "timer", "statistics"], True)}
        note_to_restore = "Rating/music/Glasshouse Weather.md"
        settings = config / "settings.json"
        # Task completion is opt-in. Only this disposable fixture grants it.
        settings.write_text(json.dumps({"controlAllowComplete": True, "vaults": {str(vault): prefs},
            "workspace": {"vault": str(vault), "active": 0, "tabs": [
                {"view": {"kind": "note", "path": note_to_restore}, "pinned": False}]}}))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = dict(os.environ, EPIZEN_CONFIG_DIR=str(config), EPIZEN_PREVIEW_DESKTOP_ONLY="1",
                   EPIZEN_BACKGROUND_PREVIEW="1", TAURI_WEBDRIVER_PORT=str(port))
        env.pop("EPIZEN_VAULT", None)
        app = cleanup.enter_context(child([str(BINARY), "--vault", str(vault)], env=env))
        def web(path, data=None):
            if app.poll() is not None:
                raise RuntimeError("Test process exited")
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
            try:
                conn.request("GET" if data is None else "POST", path, None if data is None else json.dumps(data),
                             {"Content-Type": "application/json"})
                response = conn.getresponse()
                result = json.loads(response.read())
                if response.status >= 400:
                    raise RuntimeError(str(result)[:600])
                return result["value"]
            finally:
                conn.close()

        def ready():
            try:
                return web("/status")["ready"]
            except ConnectionRefusedError:
                return False

        wait(ready, "Local WebDriver did not start")
        # The embedded driver listens before WKWebView navigates. Issuing a
        # script during that navigation can lose the reply. Wait for the real
        # workspace to acknowledge the restored note before creating a session.
        wait(lambda: json.loads(settings.read_text()).get("workspace", {}).get("recentFiles", [])[:1]
             == [note_to_restore], "The demo note never opened")
        session = "/session/" + web("/session", {"capabilities": {"alwaysMatch": {}}})["sessionId"]

        def js(script):
            return web(session + "/execute/sync", {"script": script, "args": []})

        assert js("return window.__TAURI__.core.invoke('vault_status').then(v => v.root)") == str(vault)
        assert not js("return window.__TAURI__.window.getCurrentWindow().isVisible()")
        endpoint = config / "control.sock"

        def call(tool, **fields):
            message = {"tool": tool, "arguments": {"version": 1, **fields}}
            if tool != "hello":
                message["scope"] = scope
            with socket.socket(socket.AF_UNIX) as peer:
                peer.settimeout(8)
                peer.connect(str(endpoint))
                peer.sendall(json.dumps(message).encode() + b"\n")
                return json.loads(peer.makefile().read())

        def snapshot():
            return call("snapshot", tasks=True)["result"]

        def press(view, action, held=0, age=0):
            return call("press", id=str(uuid.uuid4()), at=js("return Date.now()") - age,
                        generation=view["clock"]["generation"], action=action,
                        token=view["rows"][0]["token"], held=held)["result"]

        wait(endpoint.exists, "Automatic socket missing")
        assert endpoint.stat().st_mode & 0o777 == 0o600
        scope = call("hello")["scope"]
        view = snapshot()
        assert view["control"] and view["complete"]
        assert len(view.get("rows", [])) == 2, view
        assert "error" in press(view, "task", age=6000)
        assert digest(vault) == before
        external = original.replace("Draft", "New draft")
        note.write_text(external)
        assert "error" in press(view, "complete", 2000)
        assert note.read_text() == external
        note.write_text(original)
        view = snapshot()
        assert "error" in press(view, "complete", 1999)
        assert digest(vault) == before
        # Advance only the isolated WebKit clock, without waiting or touching macOS time.
        js("const d=new Date(); d.setHours(12,0,0,0); window.nowMs=d.valueOf(); Date.now=()=>window.nowMs;return true;")
        assert press(view, "task", 2000).get("ok")
        wait(lambda: snapshot()["clock"]["phase"] == "pomodoro", "Timer did not start")
        assert "error" in press(snapshot(), "complete", 2000)
        js("window.nowMs+=65000;return true;")
        assert press(snapshot(), "task").get("ok")
        wait(lambda: snapshot()["clock"]["phase"] == "paused", "Did not pause")
        assert "error" in press(snapshot(), "complete", 2000)
        frozen = snapshot()["clock"]["seconds"]
        js("window.nowMs+=5000;return true;")
        assert snapshot()["clock"]["seconds"] == frozen
        assert press(snapshot(), "task").get("ok")
        wait(lambda: snapshot()["clock"]["phase"] == "pomodoro", "Did not resume")
        assert press(snapshot(), "task", 2000).get("ok")
        wait(lambda: "[minutes::1]" in note.read_text(), "Timer block missing")
        wait(lambda: not snapshot()["clock"].get("issue"), "Pending write")
        js("window.nowMs+=110000;return true;")
        assert press(snapshot(), "task").get("ok")
        wait(lambda: snapshot()["clock"]["phase"] == "stopwatch", "Stopwatch did not start")
        js("window.nowMs+=65000;return true;")
        assert press(snapshot(), "task").get("ok")
        wait(lambda: "[minutes::2]" in note.read_text(), "Stopwatch block missing")
        wait(lambda: not snapshot()["clock"].get("issue"), "Pending stopwatch write")
        assert press(snapshot(), "complete", 2000).get("ok")
        expected = original.replace("done: 0", "done: 50").replace("[ ] #daily/code", "[x] #daily/code").replace(
            "Draft [minutes::0]", "Draft [minutes::2]\n    - 12:00–12:01\n    - 12:03–12:04")
        assert note.read_bytes() == expected.encode(), repr(note.read_text())
        assert len(snapshot()["rows"]) == 1
        assert not js("return window.__TAURI__.window.getCurrentWindow().isVisible()")
        js("setTimeout(() => window.__TAURI__.core.invoke('close_now'), 200); return true;")
        assert app.wait(timeout=10) == 0
        assert not endpoint.exists(), "Socket survived quit"
        before[str(note.relative_to(vault))] = hashlib.sha256(expected.encode()).digest()
        assert digest(vault) == before
        print("PASS hidden Control, automatic controls, mode 0600, expiry, stale note, short hold, "
              "Pomodoro, pause, resume, hold stop, stopwatch, two blocks, checkbox, 50% progress, disconnect and vault byte integrity")


if __name__ == "__main__":
    main()
