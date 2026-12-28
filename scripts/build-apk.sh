#!/usr/bin/env bash
# Builds and signs the Android APK.
#
# Why the copy step: the project path is deep enough that Gradle/AGP trips over
# Windows path limits, so the android project is built from C:/apkbuild.
#
# Tools (already downloaded into .tools/): JDK 21, Android SDK 35.
# Keystore: .android-keys/shashki-release.jks (password: shashki2026, alias: shashki)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JAVA_HOME="$ROOT/.tools/jdk21"
ANDROID_HOME="$ROOT/.tools/android-sdk"
BUILD="/c/apkbuild/shashki"
OUT="/c/apkbuild/out"
KEYSTORE="$(cygpath -w "$ROOT/.android-keys/shashki-release.jks")"
PASS="shashki2026"

# `.env` dan qiymat o'qish (bo'lmasa bo'sh satr).
read_env() {
  [ -f "$ROOT/.env" ] || return 0
  sed -n "s/^$1=//p" "$ROOT/.env" | tail -n 1 | sed -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//'
}

# APK ichida kalit saqlanmaydi: ilova serverdagi /api/coach ga uradi.
COACH_API="${COACH_API:-$(read_env COACH_API)}"
COACH_API="${COACH_API%/}"
if [ -z "$COACH_API" ]; then
  cat >&2 <<'MSG'
XATO: COACH_API berilmagan.

APK ichiga Gemini kaliti YOZILMAYDI — ilova serverga murojaat qiladi, shuning
uchun manzil kerak. Ikki yo'l bor:

  1) .env fayliga yozib qo'ying:
       COACH_API=https://shashki-pro.vercel.app/api/coach

  2) yoki bir martalik:
       COACH_API=https://shashki-pro.vercel.app/api/coach bash scripts/build-apk.sh

Server hali deploy qilinmagan bo'lsa: avval Vercel'ga chiqaring (api/coach.js),
keyin APK yig'ing.
MSG
  exit 1
fi

echo "1/5  web build (kalit ilova ichiga yozilmaydi)"
cd "$ROOT"
COACH_API="$COACH_API" npx vite build

# Himoya: kalit dist ichiga tushib qolmaganini tekshirish.
KEY="$(read_env GEMINI_API_KEY)"
if [ -n "$KEY" ] && grep -rqsF "$KEY" "$ROOT/dist"; then
  echo "XATO: GEMINI_API_KEY dist ichidan topildi — build to'xtatildi." >&2
  exit 1
fi
echo "     server: $COACH_API"

echo "2/5  capacitor sync"
./node_modules/.bin/cap sync android

echo "3/5  copy android project to a short path"
rm -rf "$BUILD" "$OUT"
mkdir -p "$OUT"
cp -r "$ROOT/android" "$BUILD"
cp -r "$ROOT/node_modules/@capacitor/android/capacitor" "$BUILD/../node_modules/@capacitor/android/" 2>/dev/null || {
  mkdir -p "$BUILD/../node_modules/@capacitor/android"
  cp -r "$ROOT/node_modules/@capacitor/android/capacitor" "$BUILD/../node_modules/@capacitor/android/"
}
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > "$BUILD/local.properties"

echo "4/5  gradle assembleRelease"
cd "$BUILD"
JAVA_HOME="$JAVA_HOME" ANDROID_HOME="$ANDROID_HOME" GRADLE_USER_HOME="/c/gradle-home" \
  ./gradlew assembleRelease --no-daemon

echo "5/5  zipalign + sign"
"$ANDROID_HOME/build-tools/35.0.0/zipalign.exe" -p -f 4 \
  "$BUILD/app/build/outputs/apk/release/app-release-unsigned.apk" "$OUT/aligned.apk"
JAVA_HOME="$JAVA_HOME" MSYS2_ARG_CONV_EXCL='*' \
  "$ANDROID_HOME/build-tools/35.0.0/apksigner.bat" sign \
  --ks "$KEYSTORE" --ks-pass "pass:$PASS" --key-pass "pass:$PASS" \
  --out "$(cygpath -w "$OUT/ShashkiPro-1.0.0.apk")" "$(cygpath -w "$OUT/aligned.apk")"
cp "$OUT/ShashkiPro-1.0.0.apk" "$ROOT/release/ShashkiPro-1.0.0.apk"

echo "done: release/ShashkiPro-1.0.0.apk"
