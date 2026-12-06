/**
 * Draws Margin's app icons into src/icons/: the green page with a serif "m"
 * that the favicon and the sample book's cover use, over a highlighter
 * stroke. Run it after changing the design, then rebuild:
 *
 *   node tools/make-icons.cjs
 *
 * It renders with Chromium for Playwright and the serif fonts installed on
 * the machine, so the PNGs are committed rather than made by every build.
 */

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const OUT = path.join(__dirname, '..', 'src', 'icons');

/**
 * The icon at `size` pixels. `bleed` fills the square, for icons the system
 * rounds itself; `scale` shrinks the drawing, since a maskable icon must keep
 * it in the middle 80%.
 */
function svg(size, { bleed, scale = 1 }) {
  const offset = (512 * (1 - scale)) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
    <rect width="512" height="512" rx="${bleed ? 0 : 112}" fill="#365c49"/>
    <g transform="translate(${offset} ${offset}) scale(${scale})">
      <rect x="112" y="292" width="288" height="74" rx="18" fill="#e8cf63" opacity="0.92"/>
      <text x="256" y="350" text-anchor="middle" font-family="Georgia, 'Liberation Serif', serif" font-size="340" fill="#fcf7e7">m</text>
    </g>
  </svg>`;
}

const ICONS = [
  { file: 'icon-192.png', size: 192, bleed: false },
  { file: 'icon-512.png', size: 512, bleed: false },
  { file: 'maskable-512.png', size: 512, bleed: true, scale: 0.8 },
  { file: 'apple-touch-icon.png', size: 180, bleed: true },
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const { file, size, ...look } of ICONS) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}</style>${svg(size, look)}`);
    await page.locator('svg').screenshot({ path: path.join(OUT, file), omitBackground: true });
  }
  fs.writeFileSync(path.join(OUT, 'icon.svg'), `${svg(512, { bleed: false }).replace(/\n\s*/g, '')}\n`);
  await browser.close();
  console.log(`Drew ${ICONS.length} icons into src/icons/`);
})();
