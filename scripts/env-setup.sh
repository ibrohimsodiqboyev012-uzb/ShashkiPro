#!/usr/bin/env bash
# .env ni to'ldirish: sir qiymatlar ekranga chiqmaydi (read -s) va tarixga tushmaydi.
#
#   bash scripts/env-setup.sh
#
# So'raydi: GEMINI_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBAPP_URL.
# TELEGRAM_WEBHOOK_SECRET hex bo'lmasa avtomatik yaratiladi.
# COACH_API = TELEGRAM_WEBAPP_URL + /api/coach (ilova shu manzilga murojaat qiladi).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"

[ -f "$ENV_FILE" ] || { echo "XATO: $ENV_FILE topilmadi." >&2; exit 1; }

get_var() {
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r' | sed -e 's/[[:space:]]*$//'
}

set_var() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  awk -v k="$key" -v v="$value" '
    $0 ~ "^" k "=" { if (!done) { print k "=" v; done = 1 } next }
    { print }
    END { if (!done) print k "=" v }
  ' "$ENV_FILE" > "$tmp"
  mv "$tmp" "$ENV_FILE"
}

ask() { # $1=kalit nomi  $2=savol  $3=joriy qiymat (ko'rsatilmaydi)
  local value=""
  printf '%s: ' "$2" >&2
  read -rs value || true
  printf '\n' >&2
  if [ -z "$value" ]; then
    printf '%s' "$3"
  else
    printf '%s' "$value"
  fi
}

echo "Bo'sh qoldirilsa — hozirgi qiymat saqlanadi (u ekranga chiqmaydi)." >&2

# --- 1. Gemini kaliti -------------------------------------------------------
GEM="$(get_var GEMINI_API_KEY)"
NEW_GEM="$(ask x 'Gemini API kaliti (aistudio.google.com/apikey)' "$GEM")"
if [ -z "$NEW_GEM" ]; then
  echo "OGOHLANTIRISH: GEMINI_API_KEY bo'sh — AI Ustoz 503 (sozlanmagan) qaytaradi." >&2
elif [ "${#NEW_GEM}" -lt 20 ]; then
  echo "XATO: kalit juda qisqa (${#NEW_GEM} belgi)." >&2
  exit 1
else
  set_var GEMINI_API_KEY "$NEW_GEM"
  echo "GEMINI_API_KEY yozildi (${#NEW_GEM} belgi)." >&2
fi

# --- 2. Telegram bot token --------------------------------------------------
TOK="$(get_var TELEGRAM_BOT_TOKEN)"
NEW_TOK="$(ask x 'Telegram bot tokeni (@BotFather → /newbot)' "$TOK")"
if [ -n "$NEW_TOK" ]; then
  if ! printf '%s' "$NEW_TOK" | grep -Eq '^[0-9]{6,12}:[A-Za-z0-9_-]{30,}$'; then
    echo "XATO: token shakli noto'g'ri. Namuna: 7123456789:AAH... (jami ~46 belgi)." >&2
    exit 1
  fi
  BOT_INFO="$(curl -sS --max-time 20 "https://api.telegram.org/bot${NEW_TOK}/getMe" || true)"
  case "$BOT_INFO" in
    *'"ok":true'*)
      BOT_NAME="$(printf '%s' "$BOT_INFO" | sed -n 's/.*"username":"\([^"]*\)".*/\1/p')"
      set_var TELEGRAM_BOT_TOKEN "$NEW_TOK"
      echo "Token to'g'ri: @${BOT_NAME}" >&2
      ;;
    *)
      echo "XATO: Telegram tokenni rad etdi. Tokenni @BotFather dan qayta oling." >&2
      exit 1
      ;;
  esac
fi

# --- 3. Mini App manzili ----------------------------------------------------
WEBAPP="$(get_var TELEGRAM_WEBAPP_URL)"
case "$WEBAPP" in
  https://*vercel.app|https://vercel.app|'') WEBAPP="" ;;
esac
NEW_WEBAPP="$(ask x 'Deploy qilingan manzil (https://<loyiha>.vercel.app)' "$WEBAPP")"
NEW_WEBAPP="${NEW_WEBAPP%/}"
case "$NEW_WEBAPP" in
  '')
    echo "OGOHLANTIRISH: manzil yo'q — bot va Mini App ishlamaydi." >&2
    ;;
  https://*)
    set_var TELEGRAM_WEBAPP_URL "$NEW_WEBAPP"
    set_var COACH_API "$NEW_WEBAPP/api/coach"
    echo "Manzil yozildi: $NEW_WEBAPP" >&2
    echo "COACH_API = $NEW_WEBAPP/api/coach" >&2
    ;;
  *)
    echo "XATO: manzil https:// bilan boshlanishi shart." >&2
    exit 1
    ;;
esac

# --- 4. Webhook secret ------------------------------------------------------
SEC="$(get_var TELEGRAM_WEBHOOK_SECRET)"
if ! printf '%s' "$SEC" | grep -Eq '^[0-9a-f]{32}$'; then
  if command -v openssl >/dev/null 2>&1; then
    SEC="$(openssl rand -hex 16)"
  else
    SEC="$(node -e 'console.log(require("crypto").randomBytes(16).toString("hex"))')"
  fi
  set_var TELEGRAM_WEBHOOK_SECRET "$SEC"
  echo "TELEGRAM_WEBHOOK_SECRET yangi qiymat bilan yozildi (hex-32)." >&2
  echo "Diqqat: xuddi shu qiymat Vercel'dagi env'da ham turishi kerak." >&2
fi

echo
echo "Tayyor. Keyingi qadam: bash scripts/tg-setup.sh" >&2
echo "Eslatma: GROQ_API_KEY / CHAT_PROVIDER serverda ishlatilmaydi — faqat GEMINI_API_KEY o'qiladi." >&2
