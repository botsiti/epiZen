#!/usr/bin/env python3
"""Install Epizen's portable English skill into an existing notes vault."""
import argparse
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

SOURCE = Path(__file__).resolve().parents[1] / ".agents/skills/english"
SKILL = Path(".agents/skills/english")
COMMAND = Path(".claude/commands/english.md")
CLAUDE = b"""---
description: Practice English using this vault's learner profile
argument-hint: "[test | check | grammar | vocabulary | speaking | topic]"
---

Read and follow .agents/skills/english/SKILL.md in this vault for the learner's request.

Request: /english $ARGUMENTS
"""


def install(vault):
    files = {SKILL / path.relative_to(SOURCE): path.read_bytes()
             for path in sorted(SOURCE.rglob("*.md"))}
    if SKILL / "SKILL.md" not in files:
        raise ValueError("The bundled English skill is missing.")
    files[COMMAND] = CLAUDE

    # Preflight every destination, including custom commands and hidden folder symlinks.
    pending = []
    for rel, content in files.items():
        dest = vault / rel
        if any((vault / part).is_symlink() for part in (*rel.parents, rel)):
            raise ValueError(f"Symlink at install destination: {rel}")
        if dest.exists():
            if not dest.is_file() or dest.read_bytes() != content:
                raise ValueError(f"Existing file differs: {rel}")
        else:
            pending.append((dest, content))

    for dest, content in pending:
        dest.parent.mkdir(parents=True, exist_ok=True)
        # A hard link publishes one complete file and refuses concurrent replacements.
        with NamedTemporaryFile(dir=dest.parent) as staged:
            staged.write(content)
            staged.flush()
            os.link(staged.name, dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vault", type=Path, help="Existing vault directory")
    args = parser.parse_args()
    root = args.vault.expanduser().resolve()
    if not root.is_dir():
        parser.error("Choose an existing vault directory.")
    try:
        install(root)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print("English skill ready. In this vault use $english in Codex or /english in Claude Code.")
