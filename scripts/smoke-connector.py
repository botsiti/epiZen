"""Hidden macOS WebKit integration check for the real stdio plugin and a disposable vault."""
import base64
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
EVIDENCE = ROOT / ".assistant-work/connector"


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
    EVIDENCE.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="epi-") as tmp, contextlib.ExitStack() as cleanup:
        base = Path(tmp).resolve()
        vault, config = base / "demo-vault", base / "cfg"
        shutil.copytree(ROOT / "demo-vault", vault)
        project = base / "project-fixtures" / "Atlas"
        project.mkdir(parents=True)
        second = project.parent / "Studio"
        second.mkdir()
        (project / "AGENTS.md").write_text("Use local samples.")
        (project / "README.md").write_text("Private context.")
        skill = project / ".agents" / "skills" / "outline"
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_text("Create a short outline.")
        (skill / "reference.txt").write_text("Never run code.")
        config.mkdir()
        before = digest(vault)
        # This scenario checks that a pending proposal has no side effects.
        # Keep the independent daily-note creator out of the comparison.
        prefs = {"complete": True, "autoCreateDaily": False, "periodic": {"day": {"folder": "Calendar/2026/days 2026", "format": "DD.MM.YYYY", "template": ""}},
                 "plugins": dict.fromkeys(["periodic", "search", "library", "checkins", "habits", "timer", "statistics"], True)}
        note_to_restore = "Rating/music/Glasshouse Weather.md"
        settings = config / "settings.json"
        settings.write_text(json.dumps({"vaults": {str(vault): prefs},
            "workspace": {"vault": str(vault), "active": 0, "tabs": [
                {"view": {"kind": "note", "path": note_to_restore}, "pinned": False}]}}))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = dict(os.environ, EPIZEN_CONFIG_DIR=str(config), EPIZEN_PREVIEW_DESKTOP_ONLY="1",
                   EPIZEN_BACKGROUND_PREVIEW="1", TAURI_WEBDRIVER_PORT=str(port))
        env.pop("EPIZEN_VAULT", None)
        app = cleanup.enter_context(child([str(BINARY), "--vault", str(vault)], env=env))
        plugin = ROOT / "plugins/epizen"
        manifest = json.loads((plugin / "mcp.json").read_text())["mcpServers"]["epizen"]
        assert manifest["type"] == "stdio" and manifest["command"] == "python3"
        args = [arg.replace("${PLUGIN_ROOT}", str(plugin)) for arg in manifest["args"]]
        assert args == ["-I", str(plugin / "epizen.py")], "The public plugin must target the installed app"
        client = cleanup.enter_context(child([sys.executable, *args],
            env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))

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

        def click(selector):
            el = 'document.querySelector(' + json.dumps(selector) + ')'
            wait(lambda: js('return Boolean(' + el + ' && !' + el + '.disabled)'), selector)
            js(el + '.click(); return true;')

        def rpc(method, params):
            client.stdin.write(json.dumps({"jsonrpc":"2.0","method":method,"id":1,"params":params})+"\n")
            client.stdin.flush()
            return json.loads(client.stdout.readline())["result"]

        def call(name, **args):
            return rpc("tools/call", {"name":"epizen_"+name,"arguments":args})["content"]

        def text(name, **args):
            return json.loads(call(name, **args)[0]["text"])

        assert rpc("initialize", {"protocolVersion":"2025-11-25"})["capabilities"]["tools"] == {}
        assert len(rpc("tools/list", {})["tools"]) == 5
        assert "error" in text("context")
        wait(lambda: js("return !!window.__TAURI__"), "Tauri unavailable")
        assert js("return window.__TAURI__.core.invoke('vault_status').then(v => v.root)") == str(vault)
        assert not js("return window.__TAURI__.window.getCurrentWindow().isVisible()")
        click('[data-testid=open-settings]')
        click('[data-testid=settings-nav-agents]')
        click('.agent-access-card [role=combobox][aria-label=Access]')
        click('[role=option][data-value=review]')
        wait(lambda: js("return document.querySelector('.agent-access-card [aria-label=Access]')?.dataset.value === 'review'"), "Review access was not selected")
        click('.agent-access-card button.quiet-button')
        wait(lambda: (config / "agent.sock").exists(), "No socket")
        state = text("context")
        assert state["access"] == "review" and state["vault"] == vault.name, state
        # Sharing a project is independent from vault access. Use real UI approvals
        # with the E2E picker's isolated locations and the actual stdio client.
        def projects(**fields):
            return text("query", operation="projects", fields=fields)

        assert projects()["projects"] == []
        click('[data-testid=workspace-business]')
        click('[data-testid=new-project]')
        click('[data-testid=link-folders]')
        click('.biz [aria-label="Open Atlas"]')
        click('.biz-access .biz-btn')
        click('.biz-sheet .biz-btn.is-primary')
        wait(lambda: len(projects().get("projects", [])) == 1, "The project brief never became available")
        atlas = projects()["projects"][0]
        assert atlas["name"] == "Atlas"
        assert projects(project=atlas["id"])["documents"] == []
        click('.biz [aria-label="Read AGENTS.md"]')
        click('.biz-sharing .biz-btn')
        wait(lambda: len(projects(project=atlas["id"]).get("documents", [])) == 1, "Missing shared document")
        listing = projects(project=atlas["id"])
        assert str(base) not in json.dumps(listing) and "README" not in json.dumps(listing)
        item = listing["documents"][0]["item"]
        assert projects(project=atlas["id"], item=item)["text"] == "Use local samples."
        assert "error" in projects(project=atlas["id"], path="../README.md")
        (project / "AGENTS.md").write_text("New private text.")
        blocked = projects(project=atlas["id"], item=item)
        assert blocked.get("code") == "denied" and "New private text" not in json.dumps(blocked), blocked
        click('.biz-access .biz-btn')
        wait(lambda: projects().get("projects") == [], "Stop sharing did not revoke access")
        click('[data-testid=project-tab-skills]')
        click('.biz [aria-label="Copy outline"]')
        click('.biz [aria-label="All projects"]')
        click('.biz [aria-label="Open Studio"]')
        click('.biz-clipboard .biz-link')
        click('.biz-sheet .biz-btn.is-primary')
        wait(lambda: js("return document.querySelectorAll('.biz-file-list code').length === 2"), "Missing review")
        assert not (second / ".agents").exists()
        click('.biz-sheet .biz-btn.is-primary')
        wait(lambda: (second / ".agents/skills/outline/SKILL.md").exists(), "Skill not transferred")
        assert digest(skill) == digest(second / ".agents/skills/outline")
        click('[data-testid=workspace-life]')
        assert digest(vault) == before
        click('.agent-status')
        wait(lambda: js("return !!document.querySelector('[role=dialog] .agent-access-card')"), "Access indicator not actionable")
        click('[role=dialog] [aria-label=Close]')
        matches = text("query",operation="find", fields={"query":"Glasshouse Weather"})
        assert matches["total"] >= 1 and len(matches["results"]) <= 6, matches
        advanced = text("query", operation="search", fields={"query":'file:"Glasshouse Weather"'})
        assert any(r["path"] == "Rating/music/Glasshouse Weather.md" for r in advanced["results"]), advanced
        report = call("week", date="2026-09-01", image=True)
        assert json.loads(report[0]["text"])["daysLogged"] > 0, report[0]
        image = base64.b64decode(report[1]["data"], validate=True)
        assert image.startswith(b"\x89PNG")
        (EVIDENCE / "week.png").write_bytes(image)
        args = dict(requestId="smoke-album-1", kind="album", title="Epizen Test Record", maker="Test Artist",
                    date="yesterday", rating=70, comments="I really liked it.")
        planned = text("log_media", **args)
        assert planned["status"] == "pending", planned
        actual = digest(vault)
        assert actual == before, [key for key in actual.keys() | before.keys() if actual.get(key) != before.get(key)]
        wait(lambda: js("return document.querySelector('.agent-status')?.textContent === 'Review action'"), "Approval unavailable")
        (EVIDENCE / "agent-access.png").write_bytes(base64.b64decode(web(session + "/screenshot")))
        click('.agent-access-review .primary-button')
        wait(lambda: text("query",operation="status", fields={"requestId":args["requestId"]}).get("status") == "saved", "Save not confirmed")
        saved = text("log_media", **args)
        assert saved["status"] == "saved" and saved["path"] == "Rating/music/Epizen Test Record.md", saved
        note = (vault / saved["path"]).read_text()
        yesterday = str(datetime.date.today() - datetime.timedelta(days=1))
        assert "rating: 70" in note and yesterday in note and note.count(args["comments"]) == 1, note
        after = digest(vault)
        del after[saved["path"]]
        assert after == before, "Unrelated vault change"
        found = text("query", operation="library", fields={"kind":"album", "query":"Epizen Test Record"})
        assert found["results"][0]["rating"] == 70, found
        # A stale review must never win over an edit made outside the app.
        stale = dict(args, requestId="smoke-album-2", path=saved["path"], rating=85)
        assert text("log_media", **stale)["status"] == "pending"
        changed = note + "\nA newer edit in the disposable fixture.\n"
        (vault / saved["path"]).write_text(changed)
        click('.agent-access-review .primary-button')
        wait(lambda: text("query", operation="status", fields={"requestId":stale["requestId"]}).get("status") == "failed", "Expected a conflict")
        assert (vault / saved["path"]).read_text() == changed
        click('.agent-access-review .quiet-button')
        # Request a real guarded file operation. The app still has an older
        # snapshot, so trash must also refuse to move the external edit.
        trash = text("action", requestId="guarded-file-1", operation="organize_note",
                     fields={"path":saved["path"],"command":"trash"})
        assert trash["status"] == "pending", trash
        click('.agent-access-review .primary-button')
        wait(lambda: text("query", operation="status", fields={"requestId":"guarded-file-1"}).get("status") == "failed", "Expected a stale source refusal")
        assert (vault / saved["path"]).read_text() == changed
        click('.agent-access-review .quiet-button')
        click('.agent-access-card button.quiet-button')
        wait(lambda: not (config / "agent.sock").exists(), "Agent socket still present")
        assert "error" in text("context")
        click('.agent-access-card button.quiet-button')
        wait(lambda: (config / "agent.sock").exists(), "No socket on reconnect")
        assert "error" in text("context")
        assert text("context", reconnect=True)["vault"] == vault.name
        click('.agent-access-card button.quiet-button')
        wait(lambda: not (config / "agent.sock").exists(), "Did not disconnect")
        assert not js("return window.__TAURI__.window.getCurrentWindow().isVisible()")
        final = digest(vault)
        del final[saved["path"]]
        assert final == before
        print("PASS hidden app, MCP handshake, project consent, revocation, skill transfer, index and advanced search, weekly PNG, review, album, replay, conflict, isolation, reconnect")
        print("Search response bytes", len(json.dumps(matches,ensure_ascii=False).encode()), "write response bytes", len(json.dumps(saved).encode()))


if __name__ == "__main__":
    main()
