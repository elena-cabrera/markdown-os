"""Smoke test of an installed `markdown-os` command, as a wheel installs it.

Usage: python scripts/smoke-cli.py

Checks the version against the Cargo workspace (the command, `markdown_os.__version__` and the
package metadata), `markdown-os example`, and that `markdown-os open` serves the embedded
editor and its scripts. Standard library only.
"""

import http.cookiejar
import importlib.metadata
import os
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
import urllib.request
from pathlib import Path


def check(condition: bool, message: str) -> None:
    if not condition:
        sys.exit(f"FAIL: {message}")
    print(f"ok: {message}")


def run(*args: str) -> str:
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def check_editor_is_served(command: str, folder: Path) -> None:
    # The server opens a browser with $BROWSER; any program that exits will do.
    env = {**os.environ, "BROWSER": sys.executable}
    server = subprocess.Popen(
        [command, "open", str(folder / "note.md"), "--port", "8765"],
        stdout=subprocess.PIPE,
        text=True,
        env=env,
    )
    try:
        line = server.stdout.readline() if server.stdout else ""
        match = re.search(r" at (http://\S+)", line)
        check(match is not None, f"open announces its address: {line.strip()!r}")
        url = match.group(1)
        origin = url.split("/?", 1)[0]
        # The address carries a one-time token that the server trades for a cookie.
        opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )
        page = opener.open(url, timeout=10).read().decode()
        check("__MDOS_BOOT__" in page, "the page holds the boot payload")
        scripts = re.findall(r'<script[^>]*\ssrc="(/assets/[^"]+\.js)"', page)
        check(len(scripts) > 0, "the page loads the embedded editor")
        for script in scripts:
            status = opener.open(origin + script, timeout=10).status
            check(status == 200, f"{script} is served")
    finally:
        server.terminate()
        server.wait(timeout=10)


def main() -> None:
    cargo = tomllib.loads((Path(__file__).parent.parent / "Cargo.toml").read_text(encoding="utf-8"))
    expected = cargo["workspace"]["package"]["version"]
    command = shutil.which("markdown-os")
    check(command is not None, "markdown-os is on PATH")
    check(run(command, "--version").strip() == f"markdown-os {expected}", f"--version is {expected}")
    import markdown_os

    check(markdown_os.__version__ == expected, "markdown_os.__version__ matches")
    check(importlib.metadata.version("markdown-os") == expected, "the package metadata matches")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        run(command, "example", str(folder / "note.md"))
        text = (folder / "note.md").read_text(encoding="utf-8")
        check("Markdown-OS Showcase" in text, "example writes the showcase")
        check_editor_is_served(command, folder)


if __name__ == "__main__":
    main()
