// Inlines the built homepage into one file you can double-click.
import { readFileSync, writeFileSync } from 'node:fs';
const dist = new URL('../dist/', import.meta.url);
const read = f => readFileSync(new URL(f, dist), 'utf8');
const mime = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2' };
const inline = s => s.replace(/\/assets\/([\w.-]+\.(webp|png|jpg|woff2))/g, (_, f, ext) =>
  `data:${mime[ext]};base64,${readFileSync(new URL(`assets/${f}`, dist)).toString('base64')}`);
let html = read('index.html')
  .replace(/<link rel="preload"[^>]*>\n/, '')
  .replace('<link rel="stylesheet" href="/styles.css">', () => `<style>${read('styles.css')}</style>`)
  .replace('<script src="/app.js" defer></script>\n', '')
  .replace('</body>', () => `<script>${read('app.js')}</script>\n</body>`)
  .replace(/href="\/#/g, 'href="#')
  .replace(/href="\/"/g, 'href="#main"')
  .replace(/href="\/(privacy|terms)\.html"/g, 'href="https://devlounge.cc/$1.html"');
writeFileSync(new URL('../devlounge-preview.html', import.meta.url), inline(html));
console.log('Wrote devlounge-preview.html');
