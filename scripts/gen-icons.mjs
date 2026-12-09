// Renders public/icon.svg into Android launcher icons (legacy + adaptive
// foreground), splash screens, and PWA png icons. Run: node scripts/gen-icons.mjs
import sharp from 'sharp';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RES = join(ROOT, 'android/app/src/main/res');
const BG = '#0f1218';

const base = readFileSync(join(ROOT, 'public/icon.svg'), 'utf8');
// the checkerboard mark: gold board plus the three dark pieces, taken from icon.svg
const goldBoard = '<rect x="72" y="72" width="368" height="368" rx="56" fill="#e8b65a"/>';
const pieces = base.match(/<g[\s\S]*<\/g>/)?.[0] ?? '';
const mark = goldBoard + pieces;

const svgDoc = (size, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">${body}</svg>`;

const rounded = (size) => svgDoc(size, `<rect width="512" height="512" rx="112" fill="${BG}"/>${mark}`);
const circular = (size) =>
  svgDoc(size, `<circle cx="256" cy="256" r="256" fill="${BG}"/>${mark}`);
// adaptive foreground: transparent, mark inside the 66% safe zone
const foreground = (size) =>
  svgDoc(size, `<g transform="translate(256 256) scale(0.62) translate(-256 -256)">${mark}</g>`);

const DENSITIES = [
  ['mdpi', 48, 108],
  ['hdpi', 72, 162],
  ['xhdpi', 96, 216],
  ['xxhdpi', 144, 324],
  ['xxxhdpi', 192, 432],
];

const write = async (svg, path, size) => {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(path);
};

for (const [name, icon, fg] of DENSITIES) {
  const dir = join(RES, `mipmap-${name}`);
  await write(rounded(icon), join(dir, 'ic_launcher.png'), icon);
  await write(circular(icon), join(dir, 'ic_launcher_round.png'), icon);
  await write(foreground(fg), join(dir, 'ic_launcher_foreground.png'), fg);
  console.log(`mipmap-${name}: ${icon}px / foreground ${fg}px`);
}

// adaptive background colour matches the icon's own background
const colorsXml = join(RES, 'values/ic_launcher_background.xml');
if (existsSync(colorsXml)) {
  writeFileSync(
    colorsXml,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`,
  );
}

// splash screens keep their existing pixel sizes, only the artwork changes
const findSplash = (dir) =>
  readdirSync(dir).some((f) => f === 'splash.png') ? [join(dir, 'splash.png')] : [];
const splashDirs = readdirSync(RES).filter((d) => d.startsWith('drawable'));
const splashes = splashDirs.filter((d) => statSync(join(RES, d)).isDirectory()).flatMap((d) => findSplash(join(RES, d)));
for (const file of splashes) {
  const { width, height } = await sharp(file).metadata();
  if (!width || !height) continue;
  const logoSize = Math.round(Math.min(width, height) * 0.34);
  const logo = await sharp(Buffer.from(rounded(logoSize))).png().toBuffer();
  await sharp({ create: { width, height, channels: 4, background: BG } })
    .composite([
      {
        input: logo,
        left: Math.round((width - logoSize) / 2),
        top: Math.round((height - logoSize) / 2),
      },
    ])
    .png()
    .toFile(file);
  console.log(`splash ${file.replace(ROOT, '')}: ${width}x${height}`);
}

// PWA / favicons
for (const size of [192, 512]) {
  await write(rounded(size), join(ROOT, `public/icon-${size}.png`), size);
}
await write(rounded(180), join(ROOT, 'public/apple-touch-icon.png'), 180);
console.log('public/icon-192.png, public/icon-512.png, public/apple-touch-icon.png');
