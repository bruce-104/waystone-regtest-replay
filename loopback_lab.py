"""Start only the pinned no-peer regtest and restore the public 103-block fixture."""
import contextlib
import hashlib
import http.client
import json
import socket
import subprocess
import time
from pathlib import Path

if not __debug__:
    raise RuntimeError("The lab requires Python assertions to be enabled")

FIXTURE = Path(__file__).resolve().parent / "fixtures"
NODE_SHA256 = "90e456681e7317713d2b8a0805a8becd8e1adb81f7b138c6d7284e39e54ca832"
CHAIN_SHA256 = "cff3d3cba8c636213518d2eb6d5e86f28da9ace10ff16a2a0267bf3049c924b3"
METHODS = {"getblockcount", "getbestblockhash", "getblockchaininfo", "getdeploymentinfo",
           "getconnectioncount", "getpeerinfo", "gettxout", "submitblock", "stop"}


@contextlib.contextmanager
def node(binary, state):
    assert binary.is_file() and hashlib.sha256(binary.read_bytes()).hexdigest() == NODE_SHA256
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    datadir = state / "node"
    datadir.mkdir(mode=0o700)
    token_file = datadir / "rpc.token"
    flags = ["--network", "regtest", "--rpc", "--no-seeds", "--no-listen", "--no-discover",
             "--max-inbound", "0", "--test-activation-height", "waystone@1", "--milestone", "0",
             "--check-blocks", "0", "--mock-time", "1296750500"]

    def call(method, *params):
        assert method in METHODS
        body = json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": 1})
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            conn.request("POST", "/", body, {"Content-Type": "application/json",
                         "Authorization": "Bearer " + token_file.read_text().strip()})
            result = json.loads(conn.getresponse().read())
            if result.get("error"):
                raise RuntimeError((method, result["error"]))
            return result["result"]
        finally:
            conn.close()

    with (state / "private-node.log").open("wb") as log:
        proc = subprocess.Popen([str(binary), "--datadir", str(datadir), *flags,
                                 "--rpc-listen", f"127.0.0.1:{port}"], stdout=log,
                                stderr=log, stdin=subprocess.DEVNULL)
        try:
            for _ in range(500):
                if proc.poll() is not None:
                    raise RuntimeError("Synthetic node stopped during startup")
                try:
                    call("getblockcount")
                    break
                except (OSError, http.client.HTTPException):
                    time.sleep(0.05)
            else:
                raise TimeoutError("Synthetic regtest did not start")
            assert token_file.stat().st_mode & 0o077 == 0
            assert call("getblockchaininfo")["chain"] == "regtest"
            assert call("getconnectioncount") == 0 and call("getpeerinfo") == []
            yield call, port, token_file
        finally:
            if proc.poll() is None:
                try:
                    call("stop")
                except (OSError, http.client.HTTPException, RuntimeError):
                    proc.terminate()
                try:
                    proc.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def restore(call):
    data = (FIXTURE / "blocks.hex").read_bytes()
    assert hashlib.sha256(data).hexdigest() == CHAIN_SHA256
    assert call("getblockcount") == 0
    for block in data.decode("ascii").splitlines():
        assert call("submitblock", block) is None
    expected = json.loads((FIXTURE / "transport-Sjors.json").read_text())
    assert call("getblockcount") == 103 and call("getbestblockhash") == expected["tip"]
    assert call("getdeploymentinfo")["deployments"]["waystone"]["active"]
    txid, vout = expected["input"].split(":")
    coin = call("gettxout", txid, int(vout), True)
    assert coin is not None and round(coin["value"] * 100_000_000) == 10001
    assert call("getconnectioncount") == 0 and call("getpeerinfo") == []
