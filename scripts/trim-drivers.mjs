import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const DIR = path.join(process.cwd(), 'public', 'drivers', 'drivers-profile');
const EXTS = new Set(['.png', '.webp']);

const files = await fs.readdir(DIR);
let count = 0;

for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  if (!EXTS.has(ext)) continue;

  const filePath = path.join(DIR, file);
  const input = await fs.readFile(filePath);

  const trimmed = await sharp(input).trim().toBuffer();
  await fs.writeFile(filePath, trimmed);
  count++;
}

console.log(`Listo: ${count} imágenes recortadas al ras.`);