#!/usr/bin/env bash
# Telegram botini ulaydi: webhook + "O'ynash" menyu tugmasi + buyruqlar.
#
# Avval @BotFather da bot yarating (/newbot), keyin .env ga yozing:
#   TELEGRAM_BOT_TOKEN=123456:AA...
#   TELEGRAM_WEBAPP_URL=https://<domen>          # HTTPS, Vercel domeni
#   TELEGRAM_WEBHOOK_SECRET=<openssl rand -hex 16>
# Keyin: bash scripts/tg-setup.sh
#
# Token hech qachon ekranga chiqarilmaydi.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

read_env() {
  [ -f .env ] || return 0
  sed -n "s/^$1=//p" .env | tail -n 1 | sed -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//'
}

TOKEN="${TELEGRAM_BOT_TOKEN:-$(read_env TELEGRAM_BOT_TOKEN)}"
WEBAPP="${TELEGRAM_WEBAPP_URL:-$(read_env TELEGRAM_WEBAPP_URL)}"
SECRET="${TELEGRAM_WEBHOOK_SECRET:-$(read_env TELEGRAM_WEBHOOK_SECRET)}"
WEBAPP="${WEBAPP%/}"

fail() { echo "XATO: $1" >&2; exit 1; }

[ -n "$TOKEN" ] || fail "TELEGRAM_BOT_TOKEN yo'q. @BotFather → /newbot → tokenni .env ga yozing."
[ -n "$WEBAPP" ] || fail "TELEGRAM_WEBAPP_URL yo'q (masalan https://shashki-pro.vercel.app)."
case "$WEBAPP" in
  https://*) ;;
  *) fail "TELEGRAM_WEBAPP_URL https:// bilan boshlanishi shart (Telegram talabi)." ;;
esac
[ -n "$SECRET" ] || fail "TELEGRAM_WEBHOOK_SECRET yo'q. Yaratish: openssl rand -hex 16 — keyin xuddi shu qiymatni Vercel'ga ham qo'ying."

WEBHOOK="$WEBAPP/api/tg/webhook"
echo "1/4  setWebhook → $WEBHOOK"
curl -sS -X POST "https://api.telegram.org/bot${TOKEN}/setWebhook" \
  --data-urlencode "url=$WEBHOOK" \
  --data-urlencode "secret_token=$SECRET" \
  --data-urlencode 'allowed_updates=["message","callback_query","my_chat_member","chat_member","poll_answer"]'
echo

echo "2/4  getWebhookInfo"
curl -sS "https://api.telegram.org/bot${TOKEN}/getWebhookInfo"
echo

echo "3/4  setChatMenuButton (O'ynash)"
MENU="$(printf '{"type":"web_app","text":"%s","web_app":{"url":"%s"}}' "O'ynash" "$WEBAPP")"
curl -sS -X POST "https://api.telegram.org/bot${TOKEN}/setChatMenuButton" \
  --data-urlencode "menu_button=$MENU"
echo

echo "4/4  setMyCommands"
curl -sS -X POST "https://api.telegram.org/bot${TOKEN}/setMyCommands" \
  --data-urlencode 'commands=[{"command":"play","description":"Guruhdagi do‘stlarni shashkaga chorlash"},{"command":"masala","description":"Bugungi taktik shashka masalasi"},{"command":"top","description":"Guruhning Top-10 shashkachilari"},{"command":"stat","description":"Mening reytingim va statistikam"},{"command":"turnir","description":"Haftalik arena turniri"},{"command":"help","description":"O‘yin qoidalari va yordam"},{"command":"start","description":"O‘yinni ochish"}]'
echo

echo "tayyor. Vercel env: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBAPP_URL, TELEGRAM_WEBHOOK_SECRET, GEMINI_API_KEY"
