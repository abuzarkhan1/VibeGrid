#!/usr/bin/env python3
"""Run the real desktop client against the real host, on loopback.

Every other test in this repository fakes one side: the host tests use a fake
HTTP client, and the desktop tests use a fake host. That leaves the wire between
them — canonical JSON, the device proof, the session handshake, the error
envelope — verified on each side separately and never together.

This starts the packaged host with a temporary data directory, pairs a device
through its own CLI, and runs `e2e_against_a_real_host` (a Rust test that is
`#[ignore]`d unless these variables are set) against it.

    python3 scripts/test-remote-e2e.py

Requires Node 24+ and a built host (`node host/build.mjs`).
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOST = ROOT / "build" / "host" / "vibegrid-host.mjs"


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def main() -> int:
    if not HOST.exists():
        print(f"{HOST} is missing; run `node host/build.mjs` first.", file=sys.stderr)
        return 2
    directory = Path(tempfile.mkdtemp(prefix="vibegrid-e2e-"))
    port = free_port()
    url = f"http://127.0.0.1:{port}"
    log = directory / "host.log"
    handshake = log.open("w")
    serve = subprocess.Popen(
        ["node", str(HOST), "serve", "--data-dir", str(directory), "--port", str(port)],
        # Kept, not streamed: a passing run says nothing, and a failing one shows
        # the host's own account of what it refused.
        stdout=handshake,
        stderr=subprocess.STDOUT,
    )
    try:
        # Wait for the host to answer before pairing against it. It has no health
        # route: an unauthenticated /rpc that answers at all is a live host.
        for _ in range(200):
            try:
                urllib.request.urlopen(
                    urllib.request.Request(
                        url + "/rpc",
                        data=b'{"version":1,"method":"environment.describe","params":{}}',
                        headers={"Content-Type": "application/json"},
                    ),
                    timeout=0.2,
                )
                break
            except urllib.error.HTTPError:
                # 401 is the host saying "I am here, and you are not paired".
                break
            except Exception:
                if serve.poll() is not None:
                    print("The host exited before it was ready.", file=sys.stderr)
                    return 1
                import time

                time.sleep(0.05)
        paired = subprocess.run(
            ["node", str(HOST), "pair", "--data-dir", str(directory), "--name", "E2E laptop", "--json"],
            capture_output=True,
            text=True,
            check=True,
        )
        token = json.loads(paired.stdout)["token"]
        environment = subprocess.run(
            ["cargo", "test", "-p", "vibegrid-app-core",
             "e2e_against_a_real_host", "--", "--ignored", "--nocapture"],
            cwd=ROOT,
            env={**os.environ, "VIBEGRID_E2E_URL": url, "VIBEGRID_E2E_TOKEN": token},
        )
        handshake.close()
        if environment.returncode != 0 and log.exists():
            print(log.read_text("utf8", "replace")[-3000:], file=sys.stderr)
        return environment.returncode
    finally:
        serve.terminate()
        try:
            serve.wait(timeout=5)
        except subprocess.TimeoutExpired:
            serve.kill()
        shutil.rmtree(directory, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
