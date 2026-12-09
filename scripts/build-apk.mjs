#!/usr/bin/env node
/**
 * `scripts/build-apk.sh` ning Node nusxasi — bash/WSL ishlamagan muhit uchun.
 *
 * Qadamlar:
 *   1) vite build (COACH_API bilan; kalit ilova ichiga yozilmaydi)
 *   2) dist ichida API kalit izlarini tekshirish (AIza… / gsk_…)
 *   3) cap sync android
 *   4) android loyihasini qisqa yo'lga (C:\apkbuild) ko'chirish
 *   5) gradlew.bat assembleRelease
 *   6) zipalign + apksigner → release/ShashkiPro-1.0.0.apk
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const JAVA_HOME = join(ROOT, '.tools', 'jdk21');
const ANDROID_HOME = join(ROOT, '.tools', 'android-sdk');
const BUILD_TOOLS = join(ANDROID_HOME, 'build-tools', '35.0.0');
const BUILD = 'C:\\apkbuild\\shashki';
const OUT = 'C:\\apkbuild\\out';
const KEYSTORE = join(ROOT, '.android-keys', 'shashki-release.jks');
const PASS = 'shashki2026';
const OUT_APK = join(OUT, 'ShashkiPro-1.0.0.apk');

function readEnv() {
  const out = {};
  let text = '';
  try {
    text = readFileSync(join(ROOT, '.env'), 'utf8');
  } catch {
    return out;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

const env = { ...readEnv(), ...process.env };
const COACH_API = (env.COACH_API || '').trim().replace(/\/+$/, '');
if (!COACH_API) {
  console.error(`XATO: COACH_API berilmagan. .env ga yozing, masalan:
  COACH_API=https://shashki-pro.vercel.app/api/coach`);
  process.exit(1);
}

function run(label, file, args, opts = {}) {
  console.log(`\n>>> ${label}`);
  const res = spawnSync(file, args, {
    cwd: opts.cwd ?? ROOT,
    env: { ...process.env, ...(opts.env ?? {}) },
    stdio: 'inherit',
    shell: opts.shell ?? false,
    windowsHide: true,
  });
  if (res.status !== 0) {
    console.error(`\nXATO: "${label}" muvaffaqiyatsiz (exit ${res.status ?? res.error?.message}).`);
    process.exit(res.status || 1);
  }
}

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

// --- 1/6 build ---------------------------------------------------------------
run('1/6  vite build', process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
  env: { COACH_API },
});
console.log(`      server: ${COACH_API}`);

// --- 2/6 kalit oqmasligini tekshirish ---------------------------------------
console.log('\n>>> 2/6  dist ichida API kalit izlari');
const dist = join(ROOT, 'dist');
const leaks = [];
const patterns = [/AIza[0-9A-Za-z_-]{35}/g, /gsk_[A-Za-z0-9]{40,}/g, /gsk_[A-Za-z0-9]{20,}/g];
for (const file of walk(dist)) {
  if (!/\.(js|html|css|json|map|txt)$/i.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const re of patterns) {
    const hit = text.match(re);
    if (hit) leaks.push(`${file.slice(ROOT.length + 1)}: ${hit.map((h) => `${h.slice(0, 4)}…${h.length}`).join(', ')}`);
  }
}
if (leaks.length) {
  console.error('XATO: kalit dist ichida topildi — build to‘xtatildi.\n' + leaks.join('\n'));
  process.exit(1);
}
console.log('      toza: kalit izi yo‘q');

// --- 3/6 capacitor sync ------------------------------------------------------
run('3/6  cap sync android', process.execPath, [
  join(ROOT, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'),
  'sync',
  'android',
]);

// --- 4/6 qisqa yo'lga ko'chirish --------------------------------------------
console.log('\n>>> 4/6  android loyihasini C:\\apkbuild ga ko‘chirish');
for (const dir of [BUILD, OUT]) rmSync(dir, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(join(ROOT, 'android'), BUILD, { recursive: true });
const capTarget = 'C:\\apkbuild\\node_modules\\@capacitor\\android';
mkdirSync(capTarget, { recursive: true });
cpSync(join(ROOT, 'node_modules', '@capacitor', 'android', 'capacitor'), join(capTarget, 'capacitor'), {
  recursive: true,
});
writeFileSync(join(BUILD, 'local.properties'), `sdk.dir=${ANDROID_HOME.replace(/\\/g, '\\\\')}\n`);
console.log('      ok');

// --- 5/6 gradle --------------------------------------------------------------
run('5/6  gradlew.bat assembleRelease', join(BUILD, 'gradlew.bat'), ['assembleRelease', '--no-daemon'], {
  cwd: BUILD,
  shell: true,
  env: {
    JAVA_HOME,
    ANDROID_HOME,
    ANDROID_SDK_ROOT: ANDROID_HOME,
    GRADLE_USER_HOME: 'C:\\gradle-home',
  },
});

// --- 6/6 zipalign + sign -----------------------------------------------------
const unsigned = join(BUILD, 'app', 'build', 'outputs', 'apk', 'release', 'app-release-unsigned.apk');
if (!existsSync(unsigned)) {
  console.error(`XATO: unsigned APK topilmadi: ${unsigned}`);
  process.exit(1);
}
const aligned = join(OUT, 'aligned.apk');
run('6/6  zipalign', join(BUILD_TOOLS, 'zipalign.exe'), ['-p', '-f', '4', unsigned, aligned]);
run('6/6  apksigner', join(BUILD_TOOLS, 'apksigner.bat'), [
  'sign',
  '--ks', KEYSTORE,
  '--ks-pass', `pass:${PASS}`,
  '--key-pass', `pass:${PASS}`,
  '--out', OUT_APK,
  aligned,
], { shell: true, env: { JAVA_HOME } });

try {
  mkdirSync(join(ROOT, 'release'), { recursive: true });
  cpSync(OUT_APK, join(ROOT, 'release', 'ShashkiPro-1.0.0.apk'));
} catch (err) {
  console.error(`XATO: APK ni release/ ga ko‘chirishda xatolik: ${err.message}`);
  process.exit(1);
}

const finalApk = join(ROOT, 'release', 'ShashkiPro-1.0.0.apk');
console.log(`\ndone: ${finalApk} (${(statSync(finalApk).size / 1024 / 1024).toFixed(2)} MB)`);
