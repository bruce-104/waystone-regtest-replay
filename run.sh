#!/usr/bin/env bash
set -eu
E="$(cd "$(dirname "$0")" && pwd)"
: "${GORILLA_SOURCE:?Set GORILLA_SOURCE to the exact Gorilla checkout}"
ROOT="$(cd "$GORILLA_SOURCE" && pwd)"
cd "$ROOT"
BASE=6ebeb4c136be14883e9287f96f799e3749651e71
test "$(git rev-parse HEAD)" = "$BASE"
git diff --exit-code "$BASE" -- app lib prisma pnpm-lock.yaml
export GORILLA_SOURCE="$ROOT"
export GORILLA_REPLAY_ROOT="$E"
test -n "${WAYSTONE_NODE:-}" || { echo "Set WAYSTONE_NODE to the pinned synthetic regtest binary"; exit 1; }
D=$(mktemp -d /tmp/dot-gorilla-prisma-XXXXXX)
trap 'rm -rf -- "$D"' EXIT
export GORILLA_PRISMA_STAGE="$D"
export DATABASE_URL="file:$D/synthetic-wallet.db"
mkdir -p "$D/lib/server"
cp "$E"/{package.json,account.mjs,seed.mjs} "$D"
cp lib/server/{db.ts,secret.ts} "$D/lib/server/"
cp -R prisma "$D/"
PRISMA_STAGE="$D" python - <<'PY'
import os,pathlib
p=pathlib.Path(os.environ['PRISMA_STAGE'])/'prisma/schema.prisma'
s=p.read_text()
s=s.replace('  output   = "../lib/generated/prisma"', '  output   = "../lib/generated/prisma"\n  importFileExtension = "ts"\n  moduleFormat = "esm"')
s=s.replace('  p2mr        String?', '  p2mr        String?\n  waystoneLabV1 String?')
assert s.count('waystoneLabV1')==1
p.write_text(s)
PY
mkdir -p "$D/prisma/migrations/20261218100000_private_lab_profile"
printf '%s\n' 'ALTER TABLE "WalletAccount" ADD COLUMN "waystoneLabV1" TEXT;' > "$D/prisma/migrations/20261218100000_private_lab_profile/migration.sql"
cat > "$D/prisma.config.ts" <<'PRISMA'
import { defineConfig } from "prisma/config";
export default defineConfig({schema:"prisma/schema.prisma",migrations:{path:"prisma/migrations"},datasource:{url:process.env.DATABASE_URL!}});
PRISMA
(
 cd "$D"
 export npm_config_cache="$D/npm-cache"
 npm install --ignore-scripts --legacy-peer-deps --no-audit --no-fund
 node - "$ROOT/pnpm-lock.yaml" <<'NODE'
const {readFileSync}=require("node:fs"),assert=require("node:assert/strict");
const upstream=readFileSync(process.argv[2],"utf8");
for(const p of Object.keys(require("./package.json").dependencies)){
 const { integrity }=require("./package-lock.json").packages["node_modules/"+p];
 assert(integrity && upstream.includes(integrity), p+" package SHA512 not in pinned source lock");
}
NODE
 CFLAGS=-O0 CXXFLAGS=-O0 npm rebuild better-sqlite3 --foreground-scripts
 ./node_modules/.bin/prisma generate
 ./node_modules/.bin/prisma migrate deploy
)
python -B "$E/auth-run.py"
