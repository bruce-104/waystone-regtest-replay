import base64
import json
import os
import subprocess
import tempfile
from pathlib import Path

import loopback_lab

root = Path(__file__).resolve().parent
stage = Path(os.environ["GORILLA_PRISMA_STAGE"]).resolve()
assert str(stage).startswith("/tmp/dot-gorilla-prisma-")
env = {**os.environ, "GORILLA_REPLAY_ROOT": str(root),
       "DATABASE_URL": "file:" + str(stage / "synthetic-wallet.db")}
subprocess.run(["node", "--experimental-transform-types", str(stage / "seed.mjs")],
               env=env, check=True, timeout=60)
with tempfile.TemporaryDirectory(prefix="waystone-node-") as work:
    binary = Path(os.environ["WAYSTONE_NODE"]).resolve()
    with loopback_lab.node(binary, Path(work)) as (call, port, token_file):
        loopback_lab.restore(call)
        local = {**env, "WAYSTONE_REGTEST_RPC": f"http://127.0.0.1:{port}/",
                 "WAYSTONE_REGTEST_TOKEN": token_file.read_text().strip()}
        cmd = ["node", "--experimental-vm-modules", "--experimental-transform-types",
               str(root / "auth-route.mjs")]
        first = subprocess.run(cmd, env={**local, "GORILLA_AUTH_PHASE": "consume"}, check=True,
                               timeout=45, text=True, stdout=subprocess.PIPE)
        record = first.stdout.splitlines()[-1]
        observed = json.loads(record)
        assert observed["phase"] == "consume"
        print(json.dumps({k: v for k, v in observed.items() if k not in {"header", "payload"}}), flush=True)
        prior = base64.b64encode(record.encode()).decode()
        subprocess.run(cmd, env={**local, "GORILLA_AUTH_PHASE": "restore", "GORILLA_AUTH_PRIOR": prior,
                                "GORILLA_LOCAL_API_PORT": str(observed["port"])}, check=True, timeout=180)
