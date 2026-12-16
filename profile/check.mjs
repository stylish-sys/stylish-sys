// Checks every card: it must parse as SVG, carry no script and point at no outside file.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cards');
const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.svg')).sort();
let failed = 0;
let bytes = 0;
for (const file of files) {
  const svg = await fs.readFile(path.join(dir, file), 'utf8');
  bytes += svg.length;
  const problems = [];
  // Look at the drawing code only: words shown on the card (text, title, aria-label) and font data are left out.
  const code = svg
    .replace(/base64,[A-Za-z0-9+/=]+/g, 'base64,')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/(<text[^>]*>)[\s\S]*?<\/text>/g, '$1</text>')
    .replace(/aria-label="[^"]*"/g, '');
  if (/<script/i.test(code)) problems.push('has a script');
  if (/(?:href|src)\s*=\s*["'](?!#|data:)/i.test(code)) problems.push('links to an outside file');
  if (/url\(\s*["']?https?:/i.test(code) || /@import/i.test(code)) problems.push('loads an outside resource');
  if (!/prefers-reduced-motion/.test(code)) problems.push('no reduced-motion rule');
  if (/NaN|undefined|Infinity/.test(code)) problems.push('has a broken number');
  try {
    await sharp(Buffer.from(svg)).png().toBuffer();
  } catch (error) {
    problems.push(`does not parse: ${error.message.split('\n')[0]}`);
  }
  if (problems.length) {
    failed += 1;
    console.log(`FAIL ${file}: ${problems.join('; ')}`);
  }
}
if (!files.length) {
  console.log('No cards found. Run "npm run render" first.');
  process.exit(1);
}
console.log(`${files.length - failed}/${files.length} cards valid, ${(bytes / 1024).toFixed(0)} KB in total.`);
process.exit(failed ? 1 : 0);
