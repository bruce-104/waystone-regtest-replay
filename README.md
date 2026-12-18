# Waystone P-U31: synthetic regtest replay

A standalone research harness for one public synthetic Waystone vector. No Gorilla Wallet or rbitcoin source is included or relicensed here. Nothing in this repository installs, enables, or changes your everyday Gorilla Wallet. The signed request, account, fixture root and chain are disposable research inputs. **Never use them with real funds, real accounts or a production network.**

## Check the fixture (no checkout or dependencies)

With Node.js 24, run from this repository:

```sh
GORILLA_FIXTURE_ONLY=1 node auth-route.mjs
```

This checks the bare and selected PSBT v2 packet shapes, exact recovery/control bytes, and 103 linked archived blocks containing the original unspent synthetic output. It is not node consensus verification.

## Run the private replay

Supply your own pristine [Gorilla source checkout at 6ebeb4c](https://github.com/agustinkassis/gorilla-wallet/tree/6ebeb4c136be14883e9287f96f799e3749651e71) and the separate matching [rbitcoin Waystone lab source](https://github.com/rbitcoin-org/rbitcoin/tree/b1c2186c0a071b3e49f699b4c42b0a52fc3c4b86) binary. The harness requires the uncompressed Linux x86-64 binary SHA-256 `90e456681e7317713d2b8a0805a8becd8e1adb81f7b138c6d7284e39e54ca832`; a differently built binary will not pass that pin. No binary is shipped. Requires Node.js 24, npm, Python 3.11+ and, if needed, a C/C++ toolchain for SQLite. Exact top-level npm package versions are checked against Gorilla's pinned lock. Network is only needed to obtain the public dependencies and appropriate build tools, not during the regtest proof.

```sh
GORILLA_SOURCE=/absolute/path/to/pristine/gorilla-wallet \
WAYSTONE_NODE=/absolute/path/to/pinned-rbitcoin-node \
bash run.sh
```

The harness creates a fresh local SQLite database in a throwaway directory and applies a private optional account field only to the staged copy. It registers Gorilla's pinned auth and sign handler on a localhost Node HTTP listener (not the Next UI), then restarts that listener and reopens the wallet. The first NIP-98 event persists in the DB and must be refused as a replay after restart. A new authorized request loads the exact policy from the account, checks the live regtest UTXO and signs with pinned Gorilla primitives. The native node receives only `testmempoolaccept` for the candidate spend. The chain tip, UTXO and empty mempool must remain unchanged.

Expected: prevout `5b9719b5c5b380fcbb791a86856c0df286351bfb0858321d6606837d11486437:0`, 10,001 sat in, 9,001 sat out, 1,000 sat fee and 1,562 vB. Expected final signed PSBT SHA-256: `a83f6888688cdbc2890bbd248ada8a1b7e57e172558e2ec28bcfe8e75fa180a8`. Expected txid: `5d1eb99d07ab4c32e176232dc821c72b3d7e9385c229c6c9bb519c7fe854c204`.

Both the dependency-free fixture check and a clean full standalone run passed on 18 December 2026. The full run used a pristine pinned Gorilla checkout, Node 24, Prisma 7.10 and the binary identified above. After reopening the same account database and restarting the local HTTP server, a fresh authenticated request produced the exact signed PSBT and transaction, which the isolated node accepted in a dry run. Nothing was broadcast; the tip, unspent input and empty mempool stayed unchanged. This is not shipped Gorilla support or stock-wallet interoperability.
