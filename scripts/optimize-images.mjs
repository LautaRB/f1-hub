import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const FOLDERS = [
  'public/drivers/drivers-profile',
  'public/teams',
];

const MAX_WIDTH = 900;

for (const folder of FOLDERS) {
  let files = [];
  try {
    files = await fs.readdir(folder);
  } catch {
    continue;
  }

  for (const file of files) {
    if (!file.toLowerCase().endsWith('.png')) continue;

    const inputPath = path.join(folder, file);
    const outputPath = path.join(folder, file.replace(/\.png$/i, '.webp'));

    await sharp(inputPath)
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82, alphaQuality: 90 })
      .toFile(outputPath);

    await fs.unlink(inputPath);
    console.log(`✓ ${file} → ${path.basename(outputPath)}`);
  }
}