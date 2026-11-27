/**
 * Renders every logo asset from the vector mark in src/lib/brand.js:
 *   public/icons/*            favicon (SVG), PWA icons, maskable icon, Apple touch icon
 *   resources/*               Android launcher (adaptive foreground/background) + splash screens
 *
 *   node scripts/generate-brand-assets.mjs
 *   npm run android:icons     (then turns resources/ into Android mipmaps/drawables)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { BRAND_COLORS, LOGO_PATHS } from "../src/lib/brand.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { yellow: YELLOW, ink: INK, dark: DARK } = BRAND_COLORS;

// visual centre of the mark inside its 64×64 box
const CX = 32;
const CY = 31.3;

const markGroup = (size, fraction, color) => {
  const s = (size * fraction) / 64;
  const { head, roof, arch, stroke } = LOGO_PATHS;
  return `<g transform="translate(${size / 2 - CX * s} ${size / 2 - CY * s}) scale(${s})">
    <circle cx="${head.cx}" cy="${head.cy}" r="${head.r}" fill="${color}"/>
    <path d="${roof}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${arch}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
};

/** size: canvas px · bg: tile colour or null (transparent) · radius: corner radius as a share of size · mark: mark size share */
const svg = ({ size, bg = YELLOW, radius = 0, mark = 0.62, color = INK, canvas = null, tile = size }) => {
  const off = (size - tile) / 2;
  const rect = bg
    ? `<rect x="${off}" y="${off}" width="${tile}" height="${tile}" rx="${tile * radius}" fill="${bg}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${canvas ? `<rect width="${size}" height="${size}" fill="${canvas}"/>` : ""}
  ${rect}
  ${markGroup(size, (mark * tile) / size, color)}
</svg>`;
};

const out = async (rel, svgText) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (rel.endsWith(".svg")) fs.writeFileSync(file, svgText);
  else await sharp(Buffer.from(svgText)).png().toFile(file);
  console.log("  wrote", rel);
};

// web / PWA
await out("public/icons/logo.svg", svg({ size: 64, radius: 0.22, mark: 0.7 }));
await out("public/icons/icon-192.png", svg({ size: 192, radius: 0.22, mark: 0.7 }));
await out("public/icons/icon-512.png", svg({ size: 512, radius: 0.22, mark: 0.7 }));
await out("public/icons/icon-maskable-512.png", svg({ size: 512, mark: 0.5 })); // full bleed, mark inside the safe circle
await out("public/icons/apple-touch-icon.png", svg({ size: 180, mark: 0.62 })); // iOS rounds it

// Android (consumed by `npx @capacitor/assets generate --android`)
await out("resources/icon-only.png", svg({ size: 1024, mark: 0.6 }));
await out("resources/icon.png", svg({ size: 1024, mark: 0.6 }));
// Adaptive icon foreground is a 108dp canvas of which the launcher shows the centre ~66%
await out("resources/icon-foreground.png", svg({ size: 1024, bg: null, mark: 0.46 }));
await out("resources/icon-background.png", `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${YELLOW}"/></svg>`);
const splash = svg({ size: 2732, canvas: DARK, tile: 560, radius: 0.24, mark: 0.7 });
await out("resources/splash.png", splash);
await out("resources/splash-dark.png", splash);

// @capacitor/assets wraps both adaptive-icon layers in a 16.7% inset: that shrinks the yellow
// background (a pale ring shows around it) and the mark. Use full-bleed layers instead.
const res = path.join(root, "android/app/src/main/res");
if (fs.existsSync(path.join(res, "mipmap-anydpi-v26"))) {
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/sahaai_icon_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  for (const f of ["ic_launcher.xml", "ic_launcher_round.xml"]) fs.writeFileSync(path.join(res, "mipmap-anydpi-v26", f), adaptive);
  fs.writeFileSync(
    path.join(res, "values", "sahaai_brand.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="sahaai_icon_background">${YELLOW}</color>
    <color name="sahaai_splash_background">${DARK}</color>
</resources>
`,
  );
  console.log("  wrote android adaptive icon (full-bleed) + brand colours");
}
console.log("done");
