// scripts/optimize-images.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const FOLDERS = [
  { dir: 'public/drivers', maxWidth: 600 },
  { dir: 'public/teams/cars', maxWidth: 1000 },
];

for (const { dir, maxWidth } of FOLDERS) {
  let files = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    continue;
  }

  for (const file of files) {
    if (!file.toLowerCase().endsWith('.png')) continue;

    const inputPath = path.join(dir, file);
    const outputPath = path.join(dir, file.replace(/\.png$/i, '.webp'));

    await sharp(inputPath)
      .resize({ width: maxWidth, withoutEnlargement: true })
      .webp({ quality: 82, alphaQuality: 90 })
      .toFile(outputPath);

    await fs.unlink(inputPath);
    console.log(`✓ ${dir}/${file} → ${path.basename(outputPath)}`);
  }
}