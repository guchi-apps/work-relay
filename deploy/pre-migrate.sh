#!/usr/bin/env bash
# VPSのapp-deploy-gateが、置き場（.envのある場所）でマイグレーションの直前に実行する。
# gateは.envの行を追加・更新するだけで消さないため、配布をやめた変数はここで取り除く（#647）。
# 値はログへ出さない。何度実行しても同じ結果になる。
set -euo pipefail

retired='^(ALLOWED_GOOGLE_EMAILS|AIDE_BOT_URL|AIDE_BOT_TOKEN|AIDE_BOT_EMAIL)='

[ -f .env ] || exit 0
sed -i -E "/${retired}/d" .env
if grep -qE "$retired" .env; then
  echo "配布をやめた変数が.envに残っています" >&2
  exit 1
fi
echo "ok: 配布をやめた変数は.envにありません"
