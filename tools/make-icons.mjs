// Делает иконки расширения из design/logo.svg. Мелкие берутся из logo-small.svg: там линии толще, а волна короче.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const path = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const browser = await puppeteer.launch({ channel: 'chrome' });
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  const svg = readFileSync(path(`design/logo${size < 48 ? '-small' : ''}.svg`), 'utf8');
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<style>body { margin: 0 } svg { display: block; width: 100vw; height: 100vh }</style>${svg}`);
  await page.screenshot({ path: path(`extension/icons/${size}.png`), omitBackground: true });
}
await browser.close();
