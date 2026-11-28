// Génère public/icone-192.png et public/icone-512.png (Chromium Playwright préinstallé).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#0b7a4b"/>
  <rect x="216" y="72" width="80" height="240" fill="#fff"/>
  <rect x="136" y="152" width="240" height="80" fill="#fff"/>
  <text x="256" y="430" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="140" fill="#fff">OH</text>
</svg>`;

const navigateur = await chromium.launch();
for (const taille of [192, 512]) {
  const page = await navigateur.newPage({ viewport: { width: taille, height: taille } });
  await page.setContent(`<body style="margin:0;background:transparent"><div style="width:${taille}px;height:${taille}px">${svg.replace('width="512" height="512"', `width="${taille}" height="${taille}"`)}</div></body>`);
  await page.screenshot({ path: fileURLToPath(new URL(`../public/icone-${taille}.png`, import.meta.url)), omitBackground: true });
  await page.close();
}
await navigateur.close();
