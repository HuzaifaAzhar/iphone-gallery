// Draws the app icon: a photo beside the timeline ribbon. Run after changing it: node scripts/icon.mjs
import sharp from 'sharp';
const bars = [120, 78, 142, 96, 60, 118, 152, 88, 130, 70];
const art = (radius, inset) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="${radius}" fill="#594f63"/>
  <g transform="translate(512 512) scale(${inset}) translate(-512 -512)"><clipPath id="c"><rect x="150" y="212" width="500" height="600" rx="56"/></clipPath>
  <g clip-path="url(#c)"><rect x="150" y="212" width="500" height="600" fill="#cdbbe4"/><circle cx="500" cy="372" r="66" fill="#fff4d6"/><path d="M150 640 C250 500 330 520 420 610 S580 560 650 600 V812 H150Z" fill="#8f79ae"/><path d="M150 742 C280 640 400 700 480 730 S600 690 650 676 V812 H150Z" fill="#3a3046"/></g>
  ${bars.map((w, i) => `<rect x="${874 - w}" y="${216 + i * 60}" width="${w}" height="34" rx="17" fill="${i === 3 ? '#fff4d6' : '#9d8fb0'}"/>`).join('')}</g></svg>`);
const out = (svg, size, file) => sharp(svg).resize(size, size).png().toFile(file);
const pub = 'src/renderer/public/';
await Promise.all([out(art(220, 1), 1024, 'resources/icon.png'), out(art(220, 1), 512, `${pub}icon-512.png`), out(art(220, 1), 192, `${pub}icon-192.png`), out(art(0, 0.92), 180, `${pub}icon-180.png`), out(art(0, 0.78), 512, `${pub}icon-maskable.png`)]);
