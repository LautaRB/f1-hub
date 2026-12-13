import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const F1DB_URL =
  'https://github.com/f1db/f1db/releases/latest/download/f1db-json-splitted.tgz';
const JOLPICA_CIRCUITS_URL =
  'https://api.jolpi.ca/ergast/f1/circuits.json?limit=100';
const OUTPUT_PATH = path.join(process.cwd(), 'src', 'data', 'f1db-circuits.json');

function normalize(str = '') {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseTimeToMs(timeStr) {
  if (!timeStr) return Number.POSITIVE_INFINITY;
  const match = String(timeStr).match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return Number.POSITIVE_INFINITY;
  return Number(match[1] ?? 0) * 60_000 + Number(match[2] ?? 0) * 1000;
}

async function listFilesRecursive(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(fullPath)));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

async function readExtractedJson(allFiles, filename, required = false) {
  const match = allFiles.find((f) => path.basename(f).toLowerCase() === filename.toLowerCase());
  if (!match) {
    if (required) {
      const sample = allFiles.slice(0, 15).map((f) => path.basename(f));
      throw new Error(
        `No se encontró ${filename} en el .tgz. Archivos extraídos (${allFiles.length}): ${sample.join(', ')}`
      );
    }
    console.warn(`⚠ No se encontró ${filename}, se omite.`);
    return [];
  }
  const raw = await fs.readFile(match, 'utf8');
  return JSON.parse(raw);
}

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'f1db-'));
  const tgzPath = path.join(tmpDir, 'f1db.tgz');

  try {
    const headers = {
    'User-Agent': 'F1Hub/1.0 (Astro)',
    Accept: 'application/json',
    };

    async function fetchJolpica(url, retries = 2) {
    for (let attempt = 0; attempt <= retries; attempt++) {
        const res = await fetch(url, { headers });
        if (res.ok) return res;
        if ((res.status === 403 || res.status === 429) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
        }
        throw new Error(`Jolpica HTTP ${res.status}`);
    }
    }

    console.log('↓ Descargando último release de F1DB y catálogo de Jolpica...');
    const [f1dbRes, jolpicaRes] = await Promise.all([
    fetch(F1DB_URL, { headers: { 'User-Agent': 'F1Hub/1.0 (Astro)' } }),
    fetchJolpica(JOLPICA_CIRCUITS_URL),
    ]);

    if (!f1dbRes.ok) throw new Error(`F1DB HTTP ${f1dbRes.status}`);
    if (!jolpicaRes.ok) throw new Error(`Jolpica HTTP ${jolpicaRes.status}`);

    const buffer = Buffer.from(await f1dbRes.arrayBuffer());
    await fs.writeFile(tgzPath, buffer);

    console.log('📦 Extrayendo JSONs...');
    execFileSync('tar', ['-xzf', tgzPath, '-C', tmpDir]);

    const extractedFiles = (await listFilesRecursive(tmpDir)).filter((f) =>
      f.toLowerCase().endsWith('.json')
    );

    const [f1dbCircuits, f1dbRaces, f1dbFastestLaps, f1dbDrivers] = await Promise.all([
      readExtractedJson(extractedFiles, 'f1db-circuits.json', true),
      readExtractedJson(extractedFiles, 'f1db-races.json', true),
      readExtractedJson(extractedFiles, 'f1db-races-fastest-laps.json', false),
      readExtractedJson(extractedFiles, 'f1db-drivers.json', false),
    ]);

    console.log(
      `✓ Leídos ${f1dbCircuits.length} circuitos, ${f1dbRaces.length} carreras y ${f1dbFastestLaps.length} vueltas rápidas de F1DB`
    );

    const jolpicaJson = await jolpicaRes.json();
    const jolpicaCircuits = jolpicaJson?.MRData?.CircuitTable?.Circuits ?? [];

    const driverMap = new Map(
      f1dbDrivers.map((d) => [d.id, d.name || `${d.firstName ?? ''} ${d.lastName ?? ''}`.trim()])
    );

    const racesByCircuit = new Map();
    const raceById = new Map();
    for (const r of f1dbRaces) {
      raceById.set(r.id, r);
      const list = racesByCircuit.get(r.circuitId) ?? [];
      list.push(r);
      racesByCircuit.set(r.circuitId, list);
    }

    const bestLapByCircuit = new Map();
    for (const fl of f1dbFastestLaps) {
      if (fl.positionNumber !== 1) continue;
      const race = raceById.get(fl.raceId);
      if (!race) continue;

      const ms = fl.timeMillis ?? parseTimeToMs(fl.time);
      const currentBest = bestLapByCircuit.get(race.circuitId);

      if (!currentBest || ms < currentBest.ms) {
        bestLapByCircuit.set(race.circuitId, {
          ms,
          time: fl.time,
          driver: driverMap.get(fl.driverId) ?? fl.driverId,
          year: race.year,
        });
      }
    }

    const output = {};
    let matchedCount = 0;

    for (const jc of jolpicaCircuits) {
      const jLat = Number(jc.Location?.lat);
      const jLon = Number(jc.Location?.long);
      const jName = normalize(jc.circuitName);
      const jId = normalize(jc.circuitId);

      let match = null;
      let bestDist = Number.POSITIVE_INFINITY;

      for (const fc of f1dbCircuits) {
        if (fc.latitude == null || fc.longitude == null) continue;
        const dist = Math.hypot(jLat - fc.latitude, jLon - fc.longitude);
        if (dist < 0.15 && dist < bestDist) {
          bestDist = dist;
          match = fc;
        }
      }

      if (!match) {
        match = f1dbCircuits.find(
          (fc) =>
            normalize(fc.id) === jId ||
            normalize(fc.fullName) === jName ||
            normalize(fc.name) === jName
        );
      }

      if (!match) continue;
      matchedCount += 1;

      const races = (racesByCircuit.get(match.id) ?? []).sort((a, b) => a.year - b.year);
      const completedRaces = races.filter((r) => r.laps != null && r.laps > 0);
      const latestRace = completedRaces[completedRaces.length - 1] ?? races[races.length - 1];

      const lengthKm = match.length ?? latestRace?.courseLength ?? null;
      const bestLap = bestLapByCircuit.get(match.id) ?? null;

      output[jc.circuitId] = {
        length: lengthKm ? `${Number(lengthKm).toFixed(3)} km` : null,
        laps: latestRace?.laps ?? null,
        turns: match.turns ?? latestRace?.turns ?? null,
        totalRaces: match.totalRacesHeld ?? completedRaces.length,
        firstYear: races[0]?.year ?? null,
        lastYear: latestRace?.year ?? null,
        lapRecord: bestLap
          ? {
              time: bestLap.time,
              driver: bestLap.driver,
              year: bestLap.year,
            }
          : null,
      };
    }

    await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
    await fs.writeFile(OUTPUT_PATH, JSON.stringify(output, null, 2), 'utf8');

    console.log(`✓ Generado ${OUTPUT_PATH} (${matchedCount}/${jolpicaCircuits.length} circuitos)`);
    console.log('Ejemplo Sepang:', output.sepang);
    console.log('Ejemplo Imola:', output.imola);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Error sincronizando F1DB:', err);
  process.exit(1);
});