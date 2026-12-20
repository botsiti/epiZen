#!/usr/bin/env python3
"""Unit and stdio smoke tests for plugins/epizen/epizen.py (v1 default & --profile compact)."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent
ADAPTER = ROOT / "plugins/epizen/epizen.py"

spec = importlib.util.spec_from_file_location("epizen_mcp", ADAPTER)
assert spec and spec.loader
epizen = importlib.util.module_from_spec(spec)
spec.loader.exec_module(epizen)


def run_stdio(args, requests):
    payload = "".join(json.dumps(r, separators=(",", ":")) + "\n" for r in requests)
    proc = subprocess.run(
        [sys.executable, "-I", str(ADAPTER), *args],
        input=payload,
        text=True,
        capture_output=True,
        check=False,
    )
    return proc, [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]


def test_stdio_discovery_and_budgets():
    proc_v1, out_v1 = run_stdio([], [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25"}},
        {"jsonrpc": "2.0", "id": 2, "method": "ping", "params": {}},
        {"jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": {}},
    ])
    assert proc_v1.returncode == 0, proc_v1.stderr
    assert out_v1[0]["result"]["serverInfo"]["name"] == "epizen"
    assert out_v1[1]["result"] == {}
    v1_list_wire = json.dumps({"jsonrpc": "2.0", "id": 1, "result": out_v1[2]["result"]}, separators=(",", ":"), ensure_ascii=False)
    v1_names = [t["name"] for t in out_v1[2]["result"]["tools"]]
    assert v1_names == ["epizen_context", "epizen_query", "epizen_week", "epizen_log_media", "epizen_action"]
    assert len(v1_list_wire) <= 3000, f"v1 tools/list too large: {len(v1_list_wire)}"

    proc_c, out_c = run_stdio(["--profile", "compact"], [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25"}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    ])
    assert proc_c.returncode == 0, proc_c.stderr
    c_list_wire = json.dumps({"jsonrpc": "2.0", "id": 1, "result": out_c[1]["result"]}, separators=(",", ":"), ensure_ascii=False)
    c_names = [t["name"] for t in out_c[1]["result"]["tools"]]
    assert c_names == ["epizen_read", "epizen_change", "epizen_app"]
    assert len(c_list_wire) <= 1400, f"compact tools/list too large: {len(c_list_wire)}"
    reduction = 1.0 - (len(c_list_wire) / len(v1_list_wire))
    assert reduction >= 0.50, f"Expected >=50% schema reduction, got {reduction:.1%}"

    # Invalid profile must fail cleanly
    proc_bad, _ = run_stdio(["--profile", "unknown"], [])
    assert proc_bad.returncode != 0
    return len(v1_list_wire), len(c_list_wire), reduction


def test_compact_positive_handshake_and_scope():
    calls = []

    def v2_exchange(msg):
        calls.append(msg)
        if msg["tool"] == "epizen_profile":
            assert msg["arguments"] == {"profile": "compact", "version": 2}
            return {"scope": "scope-A", "result": {"ok": True, "profile": "compact", "version": 2}}
        return {"scope": "scope-A", "result": {"date": "2026-12-12", "tasks": []}}

    session = epizen.Session(profile="compact", exchange_fn=v2_exchange)
    r1 = session.rpc({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "daily_digest", "args": {}}
    }})
    assert not r1["result"]["isError"], r1
    assert [c["tool"] for c in calls] == ["epizen_profile", "epizen_read"]

    # Second call in same scope must NOT repeat handshake
    r2 = session.rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "daily_digest", "args": {}}
    }})
    assert not r2["result"]["isError"]
    assert [c["tool"] for c in calls] == ["epizen_profile", "epizen_read", "epizen_read"]

    # Explicit reconnect clears scope & re-verifies handshake
    r3 = session.rpc({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "help", "args": {"reconnect": True}}
    }})
    assert not r3["result"]["isError"]
    assert [c["tool"] for c in calls] == ["epizen_profile", "epizen_read", "epizen_read", "epizen_profile", "epizen_read"]

    # Fail-closed against a legacy app that rejects epizen_profile
    legacy_calls = []

    def legacy_exchange(msg):
        legacy_calls.append(msg)
        return {"scope": "scope-old", "result": {"error": "Agent changes are disabled."}}

    legacy = epizen.Session(profile="compact", exchange_fn=legacy_exchange)
    blocked = legacy.rpc({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "daily_digest", "args": {}}
    }})
    assert blocked["result"]["isError"] is True
    decoded = json.loads(blocked["result"]["content"][0]["text"])
    assert decoded["code"] == "unavailable"
    assert [c["tool"] for c in legacy_calls] == ["epizen_profile"]


def test_v1_backward_compat():
    seen = []

    def exchange_v1(msg):
        seen.append(msg)
        return {"scope": "scope-1", "result": {"vault": "demo", "access": "read"}}

    s = epizen.Session(profile="default", exchange_fn=exchange_v1)
    res = s.rpc({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "epizen_context", "arguments": {}
    }})
    assert not res["result"]["isError"]
    assert [c["tool"] for c in seen] == ["epizen_context"]


def test_compact_agent_instructions_passthrough():
    def exchange_with_instructions(msg):
        if msg["tool"] == "epizen_profile":
            return {"scope": "scope-I", "result": {"ok": True, "profile": "compact", "version": 2}}
        op = msg["arguments"].get("op")
        if op == "help":
            return {
                "scope": "scope-I",
                "result": {
                    "vault": "demo",
                    "read": ["instructions", "daily_digest"],
                    "agentInstructions": {
                        "path": "AGENTS.md",
                        "hash": "abc1234567890def",
                        "content": "<!-- epizen-managed-agents-v1 -->\n# Demo",
                        "truncated": False,
                        "totalBytes": 42,
                    },
                },
            }
        if op == "daily_digest":
            return {
                "scope": "scope-I",
                "result": {"date": "2026-12-12", "instructionsHash": "abc1234567890def", "tasks": []},
            }
        if op == "instructions":
            if msg["arguments"].get("args", {}).get("if_hash") == "abc1234567890def":
                return {"scope": "scope-I", "result": {"path": "AGENTS.md", "hash": "abc1234567890def", "unchanged": True}}
            return {
                "scope": "scope-I",
                "result": {"path": "AGENTS.md", "hash": "abc1234567890def", "content": "# Demo", "truncated": False, "totalBytes": 6},
            }
        raise AssertionError(f"Unexpected call: {msg}")

    s = epizen.Session(profile="compact", exchange_fn=exchange_with_instructions)
    help_res = s.rpc({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "help", "args": {}}
    }})
    help_body = json.loads(help_res["result"]["content"][0]["text"])
    assert help_body["agentInstructions"]["path"] == "AGENTS.md"
    assert help_body["agentInstructions"]["hash"] == "abc1234567890def"

    digest_res = s.rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "daily_digest", "args": {}}
    }})
    digest_body = json.loads(digest_res["result"]["content"][0]["text"])
    assert digest_body["instructionsHash"] == "abc1234567890def"

    unchanged_res = s.rpc({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
        "name": "epizen_read", "arguments": {"op": "instructions", "args": {"if_hash": "abc1234567890def"}}
    }})
    unchanged_body = json.loads(unchanged_res["result"]["content"][0]["text"])
    assert unchanged_body == {"path": "AGENTS.md", "hash": "abc1234567890def", "unchanged": True}


if __name__ == "__main__":
    v1_len, c_len, pct = test_stdio_discovery_and_budgets()
    test_compact_positive_handshake_and_scope()
    test_v1_backward_compat()
    test_compact_agent_instructions_passthrough()
    print(f"PASS epizen.py unit & stdio tests: v1={v1_len} chars, compact={c_len} chars (-{pct:.1%})")
