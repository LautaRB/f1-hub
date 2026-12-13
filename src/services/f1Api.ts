import type { NextRaceData, SessionSchedule, CircuitTelemetryConfig } from '../types/F1';
import { getCircuitSpecs } from '../config/circuitData';
import { getLatestCircuitSvg } from '../config/circuitSvgMap';
import { getTeamColor, getFlagUrl } from '../config/f1Meta';
import { getCountryNameEs as translateNationality } from '../config/f1Meta';
import { getDynamicTrackMap } from './trackMapAPi';
import { getWikiSummaryEs, type WikiSummary } from './wikiApi';
import f1dbCircuitsRaw from '../data/f1db-circuits.json';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

let cachedNextRace: { data: NextRaceData; expiresAt: number } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos en memoria

export type ClinchedRank = 1 | 2 | 3 | null;

async function fetchJolpica(url: string, retries = 2): Promise<Response> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'F1Hub/1.0 (Astro)',
        'Accept': 'application/json',
      },
    });

    if (res.ok) return res;

    if ((res.status === 403 || res.status === 429) && attempt < retries) {
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      continue;
    }

    throw new Error(`HTTP Error: ${res.status}`);
  }

  throw new Error('HTTP Error: Max retries reached');
}

interface F1DBCircuitEntry {
  length: string | null;
  laps: number | null;
  turns: number | null;
  totalRaces: number;
  firstYear: number | null;
  lastYear: number | null;
  lapRecord: { time: string; driver: string; year: number } | null;
}

const f1dbCircuits = f1dbCircuitsRaw as Record<string, F1DBCircuitEntry>;

const isValidValue = (val?: string | null) =>
  Boolean(val && val.trim() !== '' && val !== 'N/A');

export type CircuitTelemetryExtended = CircuitTelemetryConfig & {
  turns?: number | null;
  totalRaces?: number;
  yearsLabel?: string | null;
};

const telemetryCache = new Map<
  string,
  { data: CircuitTelemetryExtended; expiresAt: number }
>();

export async function getCircuitTelemetry(
  circuitId: string,
  season?: string,
  raceDate?: string,
  fallbackSvgPath?: string | null
): Promise<CircuitTelemetryExtended> {
  const cacheKey = `${circuitId}-${season ?? 'historic'}-${raceDate ?? ''}`;
  const cached = telemetryCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  const specs = getCircuitSpecs(circuitId);
  const f1db = f1dbCircuits[circuitId];
  const dynamicMap =
    season && raceDate ? await getDynamicTrackMap(season, raceDate) : null;

  const yearsLabel =
    f1db?.firstYear && f1db?.lastYear
      ? f1db.firstYear === f1db.lastYear
        ? `${f1db.firstYear}`
        : `${f1db.firstYear}–${f1db.lastYear}`
      : null;

  const specsTopSpeed =
    'topSpeed' in specs ? (specs as { topSpeed?: string }).topSpeed : undefined;

  const f1dbLapRecord = f1db?.lapRecord
    ? {
        time: f1db.lapRecord.time,
        driver: f1db.lapRecord.driver,
        year: String(f1db.lapRecord.year),
      }
    : undefined;

  const telemetry: CircuitTelemetryExtended = {
    ...specs,
    circuitId,
    length: isValidValue(specs.length) ? specs.length : (f1db?.length ?? ''),
    laps: specs.laps > 0 ? specs.laps : (f1db?.laps ?? 0),
    topSpeed: isValidValue(specsTopSpeed) ? specsTopSpeed : '',
    lapRecord: isValidValue(specs.lapRecord?.time)
      ? specs.lapRecord
      : f1dbLapRecord,
    turns: f1db?.turns ?? null,
    totalRaces: f1db?.totalRaces ?? 0,
    yearsLabel,
    svgPath: getLatestCircuitSvg(circuitId) || fallbackSvgPath || '',
    dynamicMap: dynamicMap ?? undefined,
  };

  telemetryCache.set(cacheKey, {
    data: telemetry,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return telemetry;
}

export async function getNextRaceData(): Promise<NextRaceData | null> {
  if (cachedNextRace && Date.now() < cachedNextRace.expiresAt) {
    return cachedNextRace.data;
  }
  
  try {
    const res = await fetchJolpica('https://api.jolpi.ca/ergast/f1/current/next.json');
    const data = await res.json();

    const race = data.MRData.RaceTable.Races[0];
    if (!race) return null;

    const sessions: SessionSchedule[] = [];

    if (race.FirstPractice) sessions.push({ name: 'Práctica 1', ...race.FirstPractice });
    if (race.SecondPractice) sessions.push({ name: 'Práctica 2', ...race.SecondPractice });
    if (race.ThirdPractice) sessions.push({ name: 'Práctica 3', ...race.ThirdPractice });
    if (race.SprintQualifying) sessions.push({ name: 'Sprint Qualy', ...race.SprintQualifying });
    if (race.Sprint) sessions.push({ name: 'Sprint', ...race.Sprint });
    if (race.Qualifying) sessions.push({ name: 'Clasificación', ...race.Qualifying });

    sessions.push({
      name: 'Carrera',
      date: race.date,
      time: race.time || '14:00:00Z',
      isMain: true,
    });

    const circuitId = race.Circuit.circuitId;
    const telemetry = await getCircuitTelemetry(circuitId, race.season, race.date);

    const result: NextRaceData = {
      season: race.season,
      round: race.round,
      raceName: race.raceName,
      circuit: {
        circuitId,
        circuitName: race.Circuit.circuitName,
        locality: race.Circuit.Location.locality,
        country: race.Circuit.Location.country,
        coordinates: {
          lat: Number(race.Circuit.Location.lat),
          lon: Number(race.Circuit.Location.long),
        },
      },
      date: race.date,
      time: race.time || '14:00:00Z',
      sessions,
      telemetry,
    };

    cachedNextRace = {
      data: result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return result;
  } catch (error) {
    console.error('Error obteniendo próxima carrera:', error);
    return cachedNextRace?.data ?? null;
  }
}

/**
 * Convierte fecha (YYYY-MM-DD) y hora UTC (HH:mm:ssZ) a hora de Argentina (GMT-3)
 * Ejemplo de salida: "Jue 19/11 · 21:30"
 */
export function formatSessionToArgTime(dateStr: string, timeStr: string): string {
  const iso = `${dateStr}T${timeStr.endsWith('Z') ? timeStr : `${timeStr}Z`}`;
  const date = new Date(iso);

  const formatter = new Intl.DateTimeFormat('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Argentina/Buenos_Aires',
  });

  const parts = formatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';

  const rawWeekday = get('weekday').replace('.', '');
  const weekday = rawWeekday.charAt(0).toUpperCase() + rawWeekday.slice(1);
  const day = get('day');
  const month = get('month');
  const hour = get('hour');
  const minute = get('minute');

  return `${weekday} ${day}/${month} · ${hour}:${minute}`;
}

export interface SeasonCircuit {
  round: number;
  season: string;
  raceName: string;
  date: string;
  time: string;
  hasSprint: boolean;
  status: 'completed' | 'next' | 'upcoming';
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
  coordinates: {
    lat: number;
    lon: number;
  };
}

let cachedCircuits: { data: SeasonCircuit[]; expiresAt: number } | null = null;

export async function getSeasonCircuits(): Promise<SeasonCircuit[]> {
  if (cachedCircuits && Date.now() < cachedCircuits.expiresAt) {
    return cachedCircuits.data;
  }

  try {
    const response = await fetchJolpica('https://api.jolpi.ca/ergast/f1/current.json');
    const data = await response.json();
    const races = data?.MRData?.RaceTable?.Races ?? [];

    const now = Date.now();
    let nextAssigned = false;

    const circuits: SeasonCircuit[] = races.map((race: any) => {
      const raceTime = race.time || '14:00:00Z';
      const raceTimestamp = new Date(`${race.date}T${raceTime}`).getTime();
      // Se considera disputada si ya pasaron más de 4 horas desde la largada
      const isCompleted = raceTimestamp + 4 * 60 * 60 * 1000 < now;

      let status: SeasonCircuit['status'] = 'upcoming';
      if (isCompleted) {
        status = 'completed';
      } else if (!nextAssigned) {
        status = 'next';
        nextAssigned = true;
      }

      return {
        round: Number(race.round),
        season: race.season,
        raceName: race.raceName,
        date: race.date,
        time: raceTime,
        hasSprint: Boolean(race.Sprint),
        status,
        circuitId: race.Circuit.circuitId,
        circuitName: race.Circuit.circuitName,
        locality: race.Circuit.Location.locality,
        country: race.Circuit.Location.country,
        coordinates: {
          lat: Number(race.Circuit.Location.lat),
          lon: Number(race.Circuit.Location.long),
        },
      };
    });

    cachedCircuits = {
      data: circuits,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return circuits;
  } catch (error) {
    console.error('Error obteniendo circuitos de la temporada:', error);
    return cachedCircuits?.data ?? [];
  }
}

interface JolpicaCircuitRaw {
  circuitId: string;
  url: string;
  circuitName: string;
  Location: {
    lat: string;
    long: string;
    locality: string;
    country: string;
  };
}

export interface CircuitItem {
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
  wikiUrl: string;
  coordinates: {
    lat: number;
    lon: number;
  };
  svgPath: string | null;
  inCurrentSeason: boolean;
  seasonData?: {
    round: number;
    season: string;
    raceName: string;
    date: string;
    time: string;
    hasSprint: boolean;
    status: 'completed' | 'next' | 'upcoming';
  };
}

let cachedAllCircuits: { data: CircuitItem[]; expiresAt: number } | null = null;

function normalizeKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

async function getLocalCircuitSvgs(): Promise<string[]> {
  try {
    const dir = path.join(process.cwd(), 'public', 'circuits');
    const files = await readdir(dir);
    return files.filter((f) => f.toLowerCase().endsWith('.svg'));
  } catch {
    return [];
  }
}

async function getLocalDriverPhotos(): Promise<HeadshotMap> {
  const map = new Map<string, string>();
  try {
    const dir = path.join(process.cwd(), 'public', 'drivers');
    const files = await readdir(dir);

    for (const file of files) {
      if (!/\.(png|webp|jpg|jpeg|avif)$/i.test(file)) continue;
      const key = normalizeKey(file.replace(/\.[^.]+$/, ''));
      map.set(key, `/drivers/${file}`);
    }
  } catch {
    // Si todavía no existe public/drivers, cae al fallback sin romper
  }
  return map;
}

const CIRCUIT_SVG_ALIASES: Record<string, string[]> = {
  // Temporada actual / modernos
  albert_park: ['melbourne', 'australia'],
  americas: ['austin', 'cota'],
  bahrain: ['sakhir'],
  baku: ['azerbaijan'],
  catalunya: ['barcelona', 'montmelo', 'spain'],
  hungaroring: ['budapest', 'hungary'],
  imola: ['emiliaromagna', 'enzo'],
  interlagos: ['saopaulo', 'brazil'],
  jeddah: ['saudiarabia'],
  losail: ['lusail', 'qatar'],
  marina_bay: ['singapore'],
  miami: ['miami'],
  monaco: ['montecarlo'],
  monza: ['italy'],
  red_bull_ring: ['spielberg', 'austria'],
  rodriguez: ['mexico', 'mexicocity'],
  shanghai: ['china'],
  silverstone: ['greatbritain', 'britain'],
  spa: ['spafrancorchamps', 'belgium'],
  suzuka: ['japan'],
  vegas: ['lasvegas'],
  villeneuve: ['montreal', 'canada'],
  yas_marina: ['abudhabi'],
  zandvoort: ['netherlands'],

  // Históricos frecuentes en repos de SVG
  adelaide: ['adelaide'],
  brands_hatch: ['brandshatch'],
  buddh: ['india'],
  donington: ['donington'],
  estoril: ['estoril'],
  fuji: ['fuji'],
  galvez: ['buenosaires', 'argentina'],
  hockenheimring: ['hockenheim'],
  indianapolis: ['indy'],
  istanbul: ['turkey'],
  jacarepagua: ['rio'],
  jarama: ['jarama'],
  jerez: ['jerez'],
  kyalami: ['southafrica'],
  magny_cours: ['magnycours'],
  mugello: ['mugello'],
  nurburgring: ['nurburgring'],
  paul_ricard: ['lecastellet', 'france'],
  portimao: ['algarve', 'portugal'],
  sepang: ['malaysia'],
  sochi: ['russia'],
  valencia: ['valencia'],
  watkins_glen: ['watkinsglen'],
  yeongam: ['korea'],
  zolder: ['zolder'],
};

function findSvgForCircuit(circuit: JolpicaCircuitRaw, svgFiles: string[]): string | null {
  const aliases = CIRCUIT_SVG_ALIASES[circuit.circuitId] ?? [];
  const candidates = [
    normalizeKey(circuit.circuitId),
    ...aliases.map(normalizeKey),
    normalizeKey(circuit.Location.locality),
    normalizeKey(circuit.circuitName),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const match = svgFiles.find((file) => {
      const base = normalizeKey(file.replace(/\.svg$/i, ''));
      return base === candidate || base.includes(candidate) || candidate.includes(base);
    });
    if (match) return `/circuits/${match}`;
  }

  return null;
}

export async function getAllCircuits(): Promise<CircuitItem[]> {
  if (cachedAllCircuits && Date.now() < cachedAllCircuits.expiresAt) {
    return cachedAllCircuits.data;
  }

  try {
    const [allRes, seasonCircuits, svgFiles] = await Promise.all([
      fetchJolpica('https://api.jolpi.ca/ergast/f1/circuits.json?limit=100'),
      getSeasonCircuits(),
      getLocalCircuitSvgs(),
    ]);

    const data = await allRes.json();
    const rawCircuits: JolpicaCircuitRaw[] = data?.MRData?.CircuitTable?.Circuits ?? [];
    const seasonMap = new Map(seasonCircuits.map((c) => [c.circuitId, c]));

    const items: CircuitItem[] = rawCircuits
      .map((raw) => {
        const current = seasonMap.get(raw.circuitId);

        return {
          circuitId: raw.circuitId,
          circuitName: raw.circuitName,
          locality: raw.Location.locality,
          country: raw.Location.country,
          wikiUrl: raw.url,
          coordinates: {
            lat: Number(raw.Location.lat),
            lon: Number(raw.Location.long),
          },
          svgPath: getLatestCircuitSvg(raw.circuitId) || findSvgForCircuit(raw, svgFiles),
          inCurrentSeason: Boolean(current),
          seasonData: current
            ? {
                round: current.round,
                season: current.season,
                raceName: current.raceName,
                date: current.date,
                time: current.time,
                hasSprint: current.hasSprint,
                status: current.status,
              }
            : undefined,
        };
      })
      // Mantiene toda la temporada actual + solo históricos con SVG disponible
      .filter((circuit) => circuit.inCurrentSeason || circuit.svgPath !== null);

    items.sort((a, b) => {
      if (a.inCurrentSeason && b.inCurrentSeason) {
        return (a.seasonData?.round ?? 99) - (b.seasonData?.round ?? 99);
      }
      if (a.inCurrentSeason) return -1;
      if (b.inCurrentSeason) return 1;
      return a.circuitName.localeCompare(b.circuitName);
    });

    cachedAllCircuits = {
      data: items,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return items;
  } catch (error) {
    console.error('Error obteniendo catálogo completo de circuitos:', error);
    return cachedAllCircuits?.data ?? [];
  }
}

export interface DriverStandingItem {
  position: number;
  points: number;
  wins: number;
  gapToLeader: number;
  pointsPercent: number;
  isChampion: boolean;
  clinchedRank: ClinchedRank;
  driverId: string;
  code: string;
  permanentNumber: string;
  givenName: string;
  familyName: string;
  fullName: string;
  nationality: string;
  dateOfBirth: string | null;
  wikiUrl: string | null;
  flagUrl: string | null;
  headshotUrl: string | null;
  constructorId: string;
  constructorName: string;
  teamColor: string;
}

export interface DriverStandingsData {
  season: string;
  round: number;
  totalRounds: number;
  leaderGap: number;
  hasChampion: boolean;
  standings: DriverStandingItem[];
}

interface JolpicaDriverStandingRaw {
  position: string;
  points: string;
  wins: string;
  Driver: {
    driverId: string;
    permanentNumber?: string;
    code?: string;
    givenName: string;
    familyName: string;
    nationality: string;
    dateOfBirth?: string;
    url?: string;
  };
  Constructors: Array<{
    constructorId: string;
    name: string;
  }>;
}

interface OpenF1DriverRaw {
  driver_number?: number;
  name_acronym?: string;
  headshot_url?: string | null;
}

let cachedDriverStandings: { data: DriverStandingsData; expiresAt: number } | null = null;
type HeadshotMap = Map<string, string>;

let cachedHeadshots: { data: HeadshotMap; expiresAt: number } | null = null;

async function getDriverHeadshots(): Promise<HeadshotMap> {
  if (cachedHeadshots && Date.now() < cachedHeadshots.expiresAt) {
    return cachedHeadshots.data;
  }

  const map: HeadshotMap = new Map();

  try {
    const res = await fetch('https://api.openf1.org/v1/drivers?session_key=latest', {
      headers: { Accept: 'application/json' },
    });

    if (res.ok) {
      const drivers: OpenF1DriverRaw[] = await res.json();
      for (const d of drivers) {
        const rawUrl = d.headshot_url;
        if (!rawUrl) continue;

        const highResUrl = rawUrl.replace('.transform/1col/', '.transform/2col/');
        if (d.name_acronym) {
          map.set(d.name_acronym.toUpperCase(), highResUrl);
        }
        if (d.driver_number !== undefined) {
          map.set(String(d.driver_number), highResUrl);
        }
      }
    }
  } catch (error) {
    console.error('Error obteniendo fotos de OpenF1:', error);
  }

  cachedHeadshots = {
    data: map,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };

  return map;
}

export async function getDriverStandings(): Promise<DriverStandingsData | null> {
  if (cachedDriverStandings && Date.now() < cachedDriverStandings.expiresAt) {
    return cachedDriverStandings.data;
  }

  try {
    const [standingsRes, seasonCircuits, headshots, localPhotos] = await Promise.all([
      fetchJolpica('https://api.jolpi.ca/ergast/f1/current/driverStandings.json'),
      getSeasonCircuits(),
      getDriverHeadshots(),
      getLocalDriverPhotos(),
    ]);

    const data = await standingsRes.json();
    const list = data?.MRData?.StandingsTable?.StandingsLists?.[0];
    if (!list) return null;

    const rawStandings: JolpicaDriverStandingRaw[] = list.DriverStandings ?? [];
    const leaderPoints = Number(rawStandings[0]?.points ?? 0);
    const secondPoints = Number(rawStandings[1]?.points ?? leaderPoints);
    const leaderGap = leaderPoints - secondPoints;

    const currentRound = Number(list.round);
    const totalRounds = seasonCircuits.length || currentRound;
    const remainingRounds = Math.max(0, totalRounds - currentRound);

    const remainingSprints = seasonCircuits
      .slice(currentRound)
      .filter((c) => {
        const circuit = c as { hasSprint?: boolean; isSprint?: boolean };
        return Boolean(circuit.hasSprint || circuit.isSprint);
      }).length;

    const maxRemainingPoints = remainingRounds * 25 + remainingSprints * 8;
    const hasChampion =
      rawStandings.length > 0 &&
      (remainingRounds === 0 || leaderGap > maxRemainingPoints);

    const standings: DriverStandingItem[] = rawStandings.map((item, index) => {
      const position = Number(item.position);
      const points = Number(item.points);
      const constructor = item.Constructors[0];
      const constructorId = constructor?.constructorId ?? 'unknown';
      const code = (item.Driver.code ?? item.Driver.familyName.slice(0, 3)).toUpperCase();
      const permanentNumber = item.Driver.permanentNumber ?? '';

      let clinchedRank: ClinchedRank = null;
      if (position <= 3) {
        if (remainingRounds === 0) {
          clinchedRank = position as 1 | 2 | 3;
        } else {
          const prevPoints = index > 0 ? Number(rawStandings[index - 1].points) : null;
          const nextPoints =
            index < rawStandings.length - 1 ? Number(rawStandings[index + 1].points) : null;

          const cannotMoveUp = prevPoints === null || prevPoints - points > maxRemainingPoints;
          const cannotMoveDown = nextPoints === null || points - nextPoints > maxRemainingPoints;

          if (cannotMoveUp && cannotMoveDown) {
            clinchedRank = position as 1 | 2 | 3;
          }
        }
      }

      const localPhoto =
        localPhotos.get(normalizeKey(item.Driver.driverId)) ??
        localPhotos.get(normalizeKey(code)) ??
        localPhotos.get(normalizeKey(item.Driver.familyName)) ??
        null;

      const headshotUrl =
        localPhoto ??
        headshots.get(code) ??
        (permanentNumber ? headshots.get(permanentNumber) : undefined) ??
        null;

      return {
        position,
        points,
        wins: Number(item.wins),
        gapToLeader: points - leaderPoints,
        pointsPercent: leaderPoints > 0 ? Math.round((points / leaderPoints) * 100) : 0,
        isChampion: clinchedRank === 1,
        clinchedRank,
        driverId: item.Driver.driverId,
        code,
        permanentNumber,
        givenName: item.Driver.givenName,
        familyName: item.Driver.familyName,
        fullName: `${item.Driver.givenName} ${item.Driver.familyName}`,
        nationality: item.Driver.nationality,
        dateOfBirth: item.Driver.dateOfBirth ?? null,
        wikiUrl: item.Driver.url ?? null,
        flagUrl: getFlagUrl(item.Driver.nationality),
        headshotUrl,
        constructorId,
        constructorName: constructor?.name ?? 'Sin escudería',
        teamColor: getTeamColor(constructorId),
      };
    });

    const result: DriverStandingsData = {
      season: list.season,
      round: currentRound,
      totalRounds,
      leaderGap,
      hasChampion,
      standings,
    };

    cachedDriverStandings = {
      data: result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return result;
  } catch (error) {
    console.error('Error obteniendo campeonato de pilotos:', error);
    return cachedDriverStandings?.data ?? null;
  }
}

export interface RaceResultItem {
  position: number;
  positionText: string;
  points: number;
  grid: number;
  positionsGained: number;
  driverId: string;
  code: string;
  givenName: string;
  familyName: string;
  flagUrl: string | null;
  constructorId: string;
  constructorName: string;
  teamColor: string;
  timeOrStatus: string;
  finished: boolean;
  isFastestLap: boolean;
}

export interface FastestLapInfo {
  driverCode: string;
  familyName: string;
  time: string;
  lap: string;
}

export interface LastRaceResultsData {
  season: string;
  round: number;
  raceName: string;
  circuitName: string;
  country: string;
  date: string;
  fastestLap: FastestLapInfo | null;
  results: RaceResultItem[];
}

interface JolpicaRaceResultRaw {
  position: string;
  positionText: string;
  points: string;
  grid: string;
  status: string;
  Time?: {
    time: string;
  };
  FastestLap?: {
    rank?: string;
    lap?: string;
    Time?: {
      time: string;
    };
  };
  Driver: {
    driverId: string;
    code?: string;
    givenName: string;
    familyName: string;
    nationality: string;
  };
  Constructor: {
    constructorId: string;
    name: string;
  };
}

let cachedLastRace: { data: LastRaceResultsData; expiresAt: number } | null = null;

function parseRaceFinish(status: string, positionText: string, time?: string) {
  const normalized = status.trim().toLowerCase();
  const isClassified =
    normalized === 'finished' ||
    normalized === 'lapped' ||
    normalized.startsWith('+') ||
    /^\d+$/.test(positionText);

  if (isClassified) {
    return {
      finished: true,
      label: time ?? (normalized === 'lapped' ? '+1 Lap' : status),
    };
  }

  const nonFinishMap: Record<string, string> = {
    D: 'DSQ',
    W: 'DNS',
    N: 'DNS',
    E: 'EX',
  };

  return {
    finished: false,
    label: nonFinishMap[positionText] ?? 'DNF',
  };
}

export async function getLastRaceResults(): Promise<LastRaceResultsData | null> {
  if (!import.meta.env.DEV && cachedLastRace && Date.now() < cachedLastRace.expiresAt) {
    return cachedLastRace.data;
  }

  try {
    const res = await fetchJolpica('https://api.jolpi.ca/ergast/f1/current/last/results.json');
    const data = await res.json();
    const race = data?.MRData?.RaceTable?.Races?.[0];
    if (!race) return null;

    const rawResults: JolpicaRaceResultRaw[] = race.Results ?? [];
    let fastestLap: FastestLapInfo | null = null;

    const results: RaceResultItem[] = rawResults.map((item) => {
      const position = Number(item.position);
      const grid = Number(item.grid);
      const code = (item.Driver.code ?? item.Driver.familyName.slice(0, 3)).toUpperCase();
      const { finished, label: timeOrStatus } = parseRaceFinish(
        item.status,
        item.positionText,
        item.Time?.time
      );
      const isFastestLap = item.FastestLap?.rank === '1';

      if (isFastestLap && item.FastestLap?.Time?.time) {
        fastestLap = {
          driverCode: code,
          familyName: item.Driver.familyName,
          time: item.FastestLap.Time.time,
          lap: item.FastestLap.lap ?? '—',
        };
      }

      return {
        position,
        positionText: item.positionText,
        points: Number(item.points),
        grid,
        positionsGained: grid > 0 ? grid - position : 0,
        driverId: item.Driver.driverId,
        code,
        givenName: item.Driver.givenName,
        familyName: item.Driver.familyName,
        flagUrl: getFlagUrl(item.Driver.nationality),
        constructorId: item.Constructor.constructorId,
        constructorName: item.Constructor.name,
        teamColor: getTeamColor(item.Constructor.constructorId),
        timeOrStatus,
        finished,
        isFastestLap,
      };
    });

    const result: LastRaceResultsData = {
      season: race.season,
      round: Number(race.round),
      raceName: race.raceName,
      circuitName: race.Circuit?.circuitName ?? '',
      country: race.Circuit?.Location?.country ?? '',
      date: race.date,
      fastestLap,
      results,
    };

    cachedLastRace = {
      data: result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return result;
  } catch (error) {
    console.error('Error obteniendo resultados de la última carrera:', error);
    return cachedLastRace?.data ?? null;
  }
}

export interface ConstructorDriverSummary {
  code: string;
  familyName: string;
  points: number;
}

export interface ConstructorStandingItem {
  position: number;
  points: number;
  wins: number;
  gapToLeader: number;
  pointsPercent: number;
  isChampion: boolean;
  clinchedRank: ClinchedRank;
  constructorId: string;
  name: string;
  nationality: string;
  flagUrl: string | null;
  wikiUrl: string | null;
  teamColor: string;
  logoUrl: string | null;
  drivers: ConstructorDriverSummary[];
}

export interface ConstructorStandingsData {
  season: string;
  round: number;
  totalRounds: number;
  leaderGap: number;
  hasChampion: boolean;
  standings: ConstructorStandingItem[];
}

interface JolpicaConstructorStandingRaw {
  position: string;
  points: string;
  wins: string;
  Constructor: {
    constructorId: string;
    name: string;
    nationality: string;
    url?: string;
  };
}

type TeamLogoMap = Map<string, string>;

let cachedConstructorStandings: {
  data: ConstructorStandingsData;
  expiresAt: number;
} | null = null;

async function getLocalTeamLogos(): Promise<TeamLogoMap> {
  const map: TeamLogoMap = new Map();
  try {
    const dir = path.join(process.cwd(), 'public', 'teams');
    const files = await readdir(dir);

    for (const file of files) {
      if (!/\.(svg|png|webp|jpg|jpeg|avif)$/i.test(file)) continue;
      const key = normalizeKey(file.replace(/\.[^.]+$/, ''));
      map.set(key, `/teams/${file}`);
    }
  } catch {
    // Si todavía no existe public/teams, cae al monograma sin romper
  }
  return map;
}

export async function getConstructorStandings(): Promise<ConstructorStandingsData | null> {
  if (
    !import.meta.env.DEV &&
    cachedConstructorStandings &&
    Date.now() < cachedConstructorStandings.expiresAt
  ) {
    return cachedConstructorStandings.data;
  }

  try {
    const [standingsRes, seasonCircuits, driverStandings, localLogos] = await Promise.all([
      fetchJolpica('https://api.jolpi.ca/ergast/f1/current/constructorStandings.json'),
      getSeasonCircuits(),
      getDriverStandings(),
      getLocalTeamLogos(),
    ]);

    const data = await standingsRes.json();
    const list = data?.MRData?.StandingsTable?.StandingsLists?.[0];
    if (!list) return null;

    const rawStandings: JolpicaConstructorStandingRaw[] = list.ConstructorStandings ?? [];
    const leaderPoints = Number(rawStandings[0]?.points ?? 0);
    const secondPoints = Number(rawStandings[1]?.points ?? leaderPoints);
    const leaderGap = leaderPoints - secondPoints;

    const currentRound = Number(list.round);
    const totalRounds = seasonCircuits.length || currentRound;
    const remainingRounds = Math.max(0, totalRounds - currentRound);

    const remainingSprints = seasonCircuits
      .slice(currentRound)
      .filter((c) => {
        const circuit = c as { hasSprint?: boolean; isSprint?: boolean };
        return Boolean(circuit.hasSprint || circuit.isSprint);
      }).length;

    // Máximo por equipo: 43 pts por GP (25 + 18) y 15 pts por Sprint (8 + 7)
    const maxRemainingPoints = remainingRounds * 43 + remainingSprints * 15;
    const hasChampion =
      rawStandings.length > 0 &&
      (remainingRounds === 0 || leaderGap > maxRemainingPoints);

    // Agrupa pilotos por constructorId usando los standings ya resueltos
    const driversByTeam = new Map<string, ConstructorDriverSummary[]>();
    for (const d of driverStandings?.standings ?? []) {
      const current = driversByTeam.get(d.constructorId) ?? [];
      current.push({
        code: d.code,
        familyName: d.familyName,
        points: d.points,
      });
      driversByTeam.set(d.constructorId, current);
    }

    const standings: ConstructorStandingItem[] = rawStandings.map((item, index) => {
      const position = Number(item.position);
      const points = Number(item.points);
      const constructorId = item.Constructor.constructorId;
      const name = item.Constructor.name;

      let clinchedRank: ClinchedRank = null;
      if (position <= 3) {
        if (remainingRounds === 0) {
          clinchedRank = position as 1 | 2 | 3;
        } else {
          const prevPoints = index > 0 ? Number(rawStandings[index - 1].points) : null;
          const nextPoints =
            index < rawStandings.length - 1 ? Number(rawStandings[index + 1].points) : null;

          const cannotMoveUp = prevPoints === null || prevPoints - points > maxRemainingPoints;
          const cannotMoveDown = nextPoints === null || points - nextPoints > maxRemainingPoints;

          if (cannotMoveUp && cannotMoveDown) {
            clinchedRank = position as 1 | 2 | 3;
          }
        }
      }

      const logoUrl =
        localLogos.get(normalizeKey(constructorId)) ??
        localLogos.get(normalizeKey(name)) ??
        null;

      return {
        position,
        points,
        wins: Number(item.wins),
        gapToLeader: points - leaderPoints,
        pointsPercent: leaderPoints > 0 ? Math.round((points / leaderPoints) * 100) : 0,
        isChampion: clinchedRank === 1,
        clinchedRank,
        constructorId,
        name,
        nationality: translateNationality(item.Constructor.nationality),
        flagUrl: getFlagUrl(item.Constructor.nationality),
        wikiUrl: item.Constructor.url ?? null,
        teamColor: getTeamColor(constructorId),
        logoUrl,
        drivers: driversByTeam.get(constructorId) ?? [],
      };
    });

    const result: ConstructorStandingsData = {
      season: list.season,
      round: currentRound,
      totalRounds,
      leaderGap,
      hasChampion,
      standings,
    };

    cachedConstructorStandings = {
      data: result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return result;
  } catch (error) {
    console.error('Error obteniendo campeonato de constructores:', error);
    return cachedConstructorStandings?.data ?? null;
  }
}

export interface TeamDriverProfile {
  driverId: string;
  code: string;
  permanentNumber: string;
  givenName: string;
  familyName: string;
  fullName: string;
  flagUrl: string | null;
  headshotUrl: string | null;
  position: number;
  points: number;
  wins: number;
}

export interface TeamProfile {
  constructorId: string;
  name: string;
  nationality: string;
  flagUrl: string | null;
  wikiUrl: string | null;
  teamColor: string;
  logoUrl: string | null;
  carImageUrl: string | null;
  position: number;
  points: number;
  wins: number;
  isChampion: boolean;
  drivers: TeamDriverProfile[];
}

export interface TeamsPageData {
  season: string;
  round: number;
  totalTeams: number;
  totalDrivers: number;
  teams: TeamProfile[];
}

type TeamCarMap = Map<string, string>;

async function getLocalCarImages(): Promise<TeamCarMap> {
  const map: TeamCarMap = new Map();
  try {
    const dir = path.join(process.cwd(), 'public', 'teams', 'cars');
    const files = await readdir(dir);

    for (const file of files) {
      if (!/\.(png|webp|avif|svg|jpg|jpeg)$/i.test(file)) continue;
      const key = normalizeKey(file.replace(/\.[^.]+$/, ''));
      map.set(key, `/teams/cars/${file}`);
    }
  } catch {
    // Si no existe public/teams/cars, la tarjeta se adapta sin espacio vacío
  }
  return map;
}

export async function getTeamsData(): Promise<TeamsPageData | null> {
  try {
    const [constructorsData, driversData, localCars] = await Promise.all([
      getConstructorStandings(),
      getDriverStandings(),
      getLocalCarImages(),
    ]);

    if (!constructorsData) return null;

    const driversByConstructor = new Map<string, TeamDriverProfile[]>();
    for (const d of driversData?.standings ?? []) {
      const list = driversByConstructor.get(d.constructorId) ?? [];
      list.push({
        driverId: d.driverId,
        code: d.code,
        permanentNumber: d.permanentNumber,
        givenName: d.givenName,
        familyName: d.familyName,
        fullName: d.fullName,
        flagUrl: d.flagUrl,
        headshotUrl: d.headshotUrl,
        position: d.position,
        points: d.points,
        wins: d.wins,
      });
      driversByConstructor.set(d.constructorId, list);
    }

    const teams: TeamProfile[] = constructorsData.standings.map((team) => {
      const carImageUrl =
        localCars.get(normalizeKey(team.constructorId)) ??
        localCars.get(normalizeKey(team.name)) ??
        null;

      return {
        constructorId: team.constructorId,
        name: team.name,
        nationality: team.nationality,
        flagUrl: team.flagUrl,
        wikiUrl: team.wikiUrl,
        teamColor: team.teamColor,
        logoUrl: team.logoUrl,
        carImageUrl,
        position: team.position,
        points: team.points,
        wins: team.wins,
        isChampion: team.isChampion,
        drivers: driversByConstructor.get(team.constructorId) ?? [],
      };
    });

    const totalDrivers = teams.reduce((acc, team) => acc + team.drivers.length, 0);

    return {
      season: constructorsData.season,
      round: constructorsData.round,
      totalTeams: teams.length,
      totalDrivers,
      teams,
    };
  } catch (error) {
    console.error('Error obteniendo datos de equipos:', error);
    return null;
  }
}

export interface EntityNavLink {
  id: string;
  label: string;
  meta: string; // Ej: "P1"
  color: string;
}

export interface TeamRaceDriverFinish {
  code: string;
  positionText: string;
  points: number;
  finished: boolean;
}

export interface TeamRaceSummary {
  round: number;
  raceName: string;
  date: string;
  totalPoints: number;
  finishes: TeamRaceDriverFinish[];
}

export interface TeamDetailData {
  season: string;
  round: number;
  team: TeamProfile;
  podiums: number;
  poles: number;
  bestFinish: number | null;
  racesScored: number;
  recentRaces: TeamRaceSummary[];
  bio: WikiSummary | null;
  prev: EntityNavLink | null;
  next: EntityNavLink | null;
}

interface JolpicaTeamRaceRaw {
  round: string;
  raceName: string;
  date: string;
  Results?: Array<{
    position: string;
    positionText: string;
    points: string;
    grid: string;
    status: string;
    Driver: {
      code?: string;
      familyName: string;
    };
  }>;
}

const cachedTeamDetails = new Map<string, { data: TeamDetailData; expiresAt: number }>();

export async function getTeamDetail(constructorId: string): Promise<TeamDetailData | null> {
  const cached = cachedTeamDetails.get(constructorId);
  if (!import.meta.env.DEV && cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  try {
    const [teamsData, resultsRes] = await Promise.all([
      getTeamsData(),
      fetchJolpica(
        `https://api.jolpi.ca/ergast/f1/current/constructors/${encodeURIComponent(constructorId)}/results.json?limit=100`
      ),
    ]);

    const teams = teamsData?.teams ?? [];
    const currentIndex = teams.findIndex((t) => t.constructorId === constructorId);
    if (!teamsData || currentIndex === -1) return null;

    const team = teams[currentIndex];
    const prevTeam = teams.length > 1 ? teams[(currentIndex - 1 + teams.length) % teams.length] : null;
    const nextTeam = teams.length > 1 ? teams[(currentIndex + 1) % teams.length] : null;

    if (!teamsData || !team) return null;

    const [resultsJson, bio] = await Promise.all([
      resultsRes.json(),
      getWikiSummaryEs(team.wikiUrl),
    ]);

    const rawRaces: JolpicaTeamRaceRaw[] = resultsJson?.MRData?.RaceTable?.Races ?? [];

    let podiums = 0;
    let poles = 0;
    let bestFinish: number | null = null;
    let racesScored = 0;

    const raceSummaries: TeamRaceSummary[] = rawRaces.map((race) => {
      const results = race.Results ?? [];
      let totalPoints = 0;

      const finishes: TeamRaceDriverFinish[] = results.map((r) => {
        const pos = Number(r.position);
        const pts = Number(r.points);
        const grid = Number(r.grid);
        const { finished } = parseRaceFinish(r.status, r.positionText);

        totalPoints += pts;
        if (pos >= 1 && pos <= 3) podiums += 1;
        if (grid === 1) poles += 1;
        if (pos > 0 && (bestFinish === null || pos < bestFinish)) {
          bestFinish = pos;
        }

        return {
          code: (r.Driver.code ?? r.Driver.familyName.slice(0, 3)).toUpperCase(),
          positionText: r.positionText,
          points: pts,
          finished,
        };
      });

      if (totalPoints > 0) racesScored += 1;

      return {
        round: Number(race.round),
        raceName: race.raceName,
        date: race.date,
        totalPoints,
        finishes,
      };
    });

    const detail: TeamDetailData = {
      season: teamsData.season,
      round: teamsData.round,
      team,
      podiums,
      poles,
      bestFinish,
      racesScored,
      recentRaces: raceSummaries.reverse().slice(0, 6),
      bio,
      prev: prevTeam
        ? { id: prevTeam.constructorId, label: prevTeam.name, meta: `P${prevTeam.position}`, color: prevTeam.teamColor }
        : null,
      next: nextTeam
        ? { id: nextTeam.constructorId, label: nextTeam.name, meta: `P${nextTeam.position}`, color: nextTeam.teamColor }
        : null,
    };

    cachedTeamDetails.set(constructorId, {
      data: detail,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return detail;
  } catch (error) {
    console.error(`Error obteniendo detalle del equipo ${constructorId}:`, error);
    return cached?.data ?? null;
  }
}

export interface DriverProfileCard {
  driverId: string;
  code: string;
  permanentNumber: string;
  givenName: string;
  familyName: string;
  fullName: string;
  nationality: string;
  flagUrl: string | null;
  headshotUrl: string | null;
  dateOfBirth: string | null;
  wikiUrl: string | null;
  position: number;
  points: number;
  wins: number;
  isChampion: boolean;
  constructorId: string;
  constructorName: string;
  teamColor: string;
  teamLogoUrl: string | null;
}

export interface DriversPageData {
  season: string;
  round: number;
  totalDrivers: number;
  teams: Array<{ id: string; name: string; color: string }>;
  drivers: DriverProfileCard[];
}

export interface DriverRaceResultRow {
  round: number;
  raceName: string;
  date: string;
  grid: number;
  position: number;
  positionText: string;
  positionsGained: number;
  points: number;
  timeOrStatus: string;
  finished: boolean;
  isFastestLap: boolean;
}

export interface DriverCollagePhotos {
  center: string | null;
  left: string | null;
  right: string | null;
}

export interface DriverDetailData {
  season: string;
  round: number;
  driver: DriverProfileCard;
  podiums: number;
  poles: number;
  fastestLaps: number;
  bestFinish: number | null;
  racesScored: number;
  totalRaces: number;
  recentRaces: DriverRaceResultRow[];
  bio: WikiSummary | null;
  prev: EntityNavLink | null;
  next: EntityNavLink | null;
  collage: DriverCollagePhotos;
}

const cachedDriverDetails = new Map<string, { data: DriverDetailData; expiresAt: number }>();

export async function getDriversData(): Promise<DriversPageData | null> {
  try {
    const [driversData, localLogos] = await Promise.all([
      getDriverStandings(),
      getLocalTeamLogos(),
    ]);

    if (!driversData) return null;

    const teamsMap = new Map<string, { id: string; name: string; color: string }>();

    const drivers: DriverProfileCard[] = driversData.standings.map((d) => {
      if (!teamsMap.has(d.constructorId)) {
        teamsMap.set(d.constructorId, {
          id: d.constructorId,
          name: d.constructorName,
          color: d.teamColor,
        });
      }

      const teamLogoUrl =
        localLogos.get(normalizeKey(d.constructorId)) ??
        localLogos.get(normalizeKey(d.constructorName)) ??
        null;

      return {
        driverId: d.driverId,
        code: d.code,
        permanentNumber: d.permanentNumber,
        givenName: d.givenName,
        familyName: d.familyName,
        fullName: d.fullName,
        nationality: translateNationality(d.nationality),
        flagUrl: d.flagUrl,
        headshotUrl: d.headshotUrl,
        dateOfBirth: d.dateOfBirth ?? null,
        wikiUrl: d.wikiUrl ?? null,
        position: d.position,
        points: d.points,
        wins: d.wins,
        isChampion: d.isChampion,
        constructorId: d.constructorId,
        constructorName: d.constructorName,
        teamColor: d.teamColor,
        teamLogoUrl,
      };
    });

    return {
      season: driversData.season,
      round: driversData.round,
      totalDrivers: drivers.length,
      teams: Array.from(teamsMap.values()),
      drivers,
    };
  } catch (error) {
    console.error('Error obteniendo listado de pilotos:', error);
    return null;
  }
}


const COLLAGE_FILES = new Set(
  Object.keys(
    import.meta.glob('/public/drivers/drivers-profile/*.{png,webp,jpg,jpeg}')
  ).map((p) => p.replace(/^\/public/, ''))
);

const IMAGE_EXTS = ['.webp', '.png', '.jpg', '.jpeg'];

function findPublicImage(candidates: string[]): string | null {
  for (const relBase of candidates) {
    for (const ext of IMAGE_EXTS) {
      const urlPath = `/${relBase}${ext}`;
      if (COLLAGE_FILES.has(urlPath)) {
        return urlPath;
      }
    }
  }
  return null;
}

function getDriverCollagePhotos(
  driverId: string,
  familyName: string,
  fallbackCenter: string | null
): DriverCollagePhotos {
  const slugId = driverId.toLowerCase();
  const slugLast = familyName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '_');

  const keys = Array.from(new Set([slugId, slugLast]));

  const buildCandidates = (slot: 'center' | 'left' | 'right') =>
    keys.map((k) => `drivers/drivers-profile/${k}-${slot}`);

  const customCenter = findPublicImage(buildCandidates('center'));
  const left = findPublicImage(buildCandidates('left'));
  const right = findPublicImage(buildCandidates('right'));

  return {
    center: customCenter ?? fallbackCenter,
    left,
    right,
  };
}

export async function getDriverDetail(driverId: string): Promise<DriverDetailData | null> {
  const cached = cachedDriverDetails.get(driverId);
  if (!import.meta.env.DEV && cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  try {
    const [driversData, resultsRes] = await Promise.all([
      getDriversData(),
      fetchJolpica(
        `https://api.jolpi.ca/ergast/f1/current/drivers/${encodeURIComponent(driverId)}/results.json?limit=100`
      ),
    ]);

    const drivers = driversData?.drivers ?? [];
    const currentIndex = drivers.findIndex((d) => d.driverId === driverId);
    if (!driversData || currentIndex === -1) return null;

    const driver = drivers[currentIndex];
    const prevDriver = drivers.length > 1 ? drivers[(currentIndex - 1 + drivers.length) % drivers.length] : null;
    const nextDriver = drivers.length > 1 ? drivers[(currentIndex + 1) % drivers.length] : null;
    if (!driversData || !driver) return null;

    const [resultsJson, bio] = await Promise.all([
      resultsRes.json(),
      getWikiSummaryEs(driver.wikiUrl),
    ]);
    const rawRaces = resultsJson?.MRData?.RaceTable?.Races ?? [];

    let podiums = 0;
    let poles = 0;
    let fastestLaps = 0;
    let bestFinish: number | null = null;
    let racesScored = 0;

    const raceRows: DriverRaceResultRow[] = rawRaces
      .map((race: { round: string; raceName: string; date: string; Results?: JolpicaRaceResultRaw[] }) => {
        const r = race.Results?.[0];
        if (!r) return null;

        const position = Number(r.position);
        const grid = Number(r.grid);
        const points = Number(r.points);
        const isFastestLap = r.FastestLap?.rank === '1';
        const { finished, label: timeOrStatus } = parseRaceFinish(
          r.status,
          r.positionText,
          r.Time?.time
        );

        if (finished && position >= 1 && position <= 3) podiums += 1;
        if (grid === 1) poles += 1;
        if (isFastestLap) fastestLaps += 1;
        if (points > 0) racesScored += 1;
        if (finished && position > 0 && (bestFinish === null || position < bestFinish)) {
          bestFinish = position;
        }

        return {
          round: Number(race.round),
          raceName: race.raceName,
          date: race.date,
          grid,
          position,
          positionText: r.positionText,
          positionsGained: grid > 0 ? grid - position : 0,
          points,
          timeOrStatus,
          finished,
          isFastestLap,
        };
      })
      .filter((row: DriverRaceResultRow | null): row is DriverRaceResultRow => row !== null);

      const collage = await getDriverCollagePhotos(
        driver.driverId,
        driver.familyName,
        driver.headshotUrl
      );

    const detail: DriverDetailData = {
      season: driversData.season,
      round: driversData.round,
      driver,
      podiums,
      poles,
      fastestLaps,
      bestFinish,
      racesScored,
      totalRaces: raceRows.length,
      recentRaces: raceRows.reverse().slice(0, 8),
      bio,
      prev: prevDriver
        ? { id: prevDriver.driverId, label: prevDriver.familyName, meta: `P${prevDriver.position}`, color: prevDriver.teamColor }
        : null,
      next: nextDriver
        ? { id: nextDriver.driverId, label: nextDriver.familyName, meta: `P${nextDriver.position}`, color: nextDriver.teamColor }
        : null,
      collage,
    };

    cachedDriverDetails.set(driverId, {
      data: detail,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return detail;
  } catch (error) {
    console.error(`Error obteniendo detalle del piloto ${driverId}:`, error);
    return cached?.data ?? null;
  }
}
export interface CalendarSessionItem {
  name: string;
  date: string;
  time: string;
  formattedArg: string;
  isMain?: boolean;
}

export interface CalendarRaceWinner {
  driverId: string;
  code: string;
  familyName: string;
  fullName: string;
  constructorId: string;
  constructorName: string;
  teamColor: string;
}

export interface CalendarRaceItem {
  round: number;
  season: string;
  raceName: string;
  date: string;
  time: string;
  dateRangeLabel: string;
  raceTimeArg: string;
  hasSprint: boolean;
  status: 'completed' | 'next' | 'upcoming';
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
  countryEs: string;
  flagUrl: string | null;
  svgPath: string | null;
  sessions: CalendarSessionItem[];
  winner: CalendarRaceWinner | null;
}

export interface CalendarPageData {
  season: string;
  totalRounds: number;
  completedCount: number;
  upcomingCount: number;
  sprintCount: number;
  progressPercent: number;
  nextRound: number | null;
  races: CalendarRaceItem[];
}

interface JolpicaSessionRaw {
  date: string;
  time?: string;
}

interface JolpicaCalendarRaceRaw {
  season: string;
  round: string;
  raceName: string;
  date: string;
  time?: string;
  Circuit: JolpicaCircuitRaw;
  FirstPractice?: JolpicaSessionRaw;
  SecondPractice?: JolpicaSessionRaw;
  ThirdPractice?: JolpicaSessionRaw;
  SprintQualifying?: JolpicaSessionRaw;
  Sprint?: JolpicaSessionRaw;
  Qualifying?: JolpicaSessionRaw;
}

interface JolpicaWinnerRaceRaw {
  round: string;
  Results?: Array<{
    Driver: {
      driverId: string;
      code?: string;
      givenName: string;
      familyName: string;
    };
    Constructor: {
      constructorId: string;
      name: string;
    };
  }>;
}

let cachedCalendar: { data: CalendarPageData; expiresAt: number } | null = null;

function formatWeekendRange(startDateStr: string, endDateStr: string): string {
  const start = new Date(`${startDateStr}T12:00:00Z`);
  const end = new Date(`${endDateStr}T12:00:00Z`);

  const dayFmt = new Intl.DateTimeFormat('es-AR', { day: '2-digit', timeZone: 'UTC' });
  const monthFmt = new Intl.DateTimeFormat('es-AR', { month: 'short', timeZone: 'UTC' });

  const startDay = dayFmt.format(start);
  const endDay = dayFmt.format(end);
  const startMonth = monthFmt.format(start).replace('.', '').toUpperCase();
  const endMonth = monthFmt.format(end).replace('.', '').toUpperCase();

  if (startDateStr === endDateStr) return `${endDay} ${endMonth}`;
  if (startMonth === endMonth) return `${startDay}–${endDay} ${endMonth}`;
  return `${startDay} ${startMonth} – ${endDay} ${endMonth}`;
}

export async function getCalendarData(): Promise<CalendarPageData | null> {
  if (!import.meta.env.DEV && cachedCalendar && Date.now() < cachedCalendar.expiresAt) {
    return cachedCalendar.data;
  }

  try {
    const [scheduleRes, winnersRes, svgFiles] = await Promise.all([
      fetchJolpica('https://api.jolpi.ca/ergast/f1/current.json'),
      fetchJolpica('https://api.jolpi.ca/ergast/f1/current/results/1.json?limit=50').catch(() => null),
      getLocalCircuitSvgs(),
    ]);

    const scheduleJson = await scheduleRes.json();
    const rawRaces: JolpicaCalendarRaceRaw[] = scheduleJson?.MRData?.RaceTable?.Races ?? [];
    if (rawRaces.length === 0) return null;

    // Mapa de ganadores por ronda (un solo request para toda la temporada)
    const winnersByRound = new Map<number, CalendarRaceWinner>();
    if (winnersRes?.ok) {
      const winnersJson = await winnersRes.json();
      const rawWinners: JolpicaWinnerRaceRaw[] = winnersJson?.MRData?.RaceTable?.Races ?? [];

      for (const r of rawWinners) {
        const win = r.Results?.[0];
        if (!win) continue;
        const code = (win.Driver.code ?? win.Driver.familyName.slice(0, 3)).toUpperCase();
        winnersByRound.set(Number(r.round), {
          driverId: win.Driver.driverId,
          code,
          familyName: win.Driver.familyName,
          fullName: `${win.Driver.givenName} ${win.Driver.familyName}`,
          constructorId: win.Constructor.constructorId,
          constructorName: win.Constructor.name,
          teamColor: getTeamColor(win.Constructor.constructorId),
        });
      }
    }

    const now = Date.now();
    let nextAssigned = false;
    let nextRound: number | null = null;

    const races: CalendarRaceItem[] = rawRaces.map((race) => {
      const round = Number(race.round);
      const raceTime = race.time || '14:00:00Z';
      const raceTimestamp = new Date(`${race.date}T${raceTime}`).getTime();
      const winner = winnersByRound.get(round) ?? null;
      const isCompleted = Boolean(winner) || raceTimestamp + 4 * 60 * 60 * 1000 < now;

      let status: CalendarRaceItem['status'] = 'upcoming';
      if (isCompleted) {
        status = 'completed';
      } else if (!nextAssigned) {
        status = 'next';
        nextAssigned = true;
        nextRound = round;
      }

      const sessions: CalendarSessionItem[] = [];
      const pushSession = (name: string, s?: JolpicaSessionRaw, isMain = false) => {
        if (!s?.date) return;
        const t = s.time || '14:00:00Z';
        sessions.push({
          name,
          date: s.date,
          time: t,
          formattedArg: formatSessionToArgTime(s.date, t),
          isMain,
        });
      };

      pushSession('Práctica 1', race.FirstPractice);
      pushSession('Práctica 2', race.SecondPractice);
      pushSession('Práctica 3', race.ThirdPractice);
      pushSession('Sprint Qualy', race.SprintQualifying);
      pushSession('Sprint', race.Sprint);
      pushSession('Clasificación', race.Qualifying);
      pushSession('Carrera', { date: race.date, time: raceTime }, true);

      const startDate = sessions[0]?.date ?? race.date;

      return {
        round,
        season: race.season,
        raceName: race.raceName,
        date: race.date,
        time: raceTime,
        dateRangeLabel: formatWeekendRange(startDate, race.date),
        raceTimeArg: formatSessionToArgTime(race.date, raceTime),
        hasSprint: Boolean(race.Sprint),
        status,
        circuitId: race.Circuit.circuitId,
        circuitName: race.Circuit.circuitName,
        locality: race.Circuit.Location.locality,
        country: race.Circuit.Location.country,
        countryEs: translateNationality(race.Circuit.Location.country),
        flagUrl: getFlagUrl(race.Circuit.Location.country),
        svgPath: getLatestCircuitSvg(race.Circuit.circuitId) || findSvgForCircuit(race.Circuit, svgFiles),
        sessions,
        winner,
      };
    });

    const completedCount = races.filter((r) => r.status === 'completed').length;
    const sprintCount = races.filter((r) => r.hasSprint).length;
    const totalRounds = races.length;

    const result: CalendarPageData = {
      season: rawRaces[0].season,
      totalRounds,
      completedCount,
      upcomingCount: totalRounds - completedCount,
      sprintCount,
      progressPercent: Math.round((completedCount / totalRounds) * 100),
      nextRound,
      races,
    };

    cachedCalendar = {
      data: result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return result;
  } catch (error) {
    console.error('Error obteniendo calendario de la temporada:', error);
    return cachedCalendar?.data ?? null;
  }
}

export interface NextSeasonOpener {
  season: string;
  raceName: string;
  circuitName: string;
  locality: string;
  country: string;
  targetIso: string; // ISO UTC para la cuenta regresiva
  dateArgLabel: string; // Ej: "Dom 14 Mar · 12:00 hs"
  isProvisional?: boolean;
}

// Fallback opcional solo si Jolpica aún no cargó el calendario del año siguiente.
// Cuando Jolpica publica /{nextSeason}/1.json, este objeto se ignora automáticamente.
const NEXT_SEASON_FALLBACK: Record<string, Omit<NextSeasonOpener, 'dateArgLabel' | 'isProvisional'>> = {
  '2027': {
    season: '2027',
    raceName: 'Gran Premio Inaugural 2027',
    circuitName: 'Ronda 1 · Calendario FIA',
    locality: 'Por confirmar',
    country: '',
    targetIso: '2027-03-07T04:00:00Z',
  },
};

let cachedNextOpener: { key: string; data: NextSeasonOpener | null; expiresAt: number } | null = null;

export async function getNextSeasonOpener(currentSeason: string): Promise<NextSeasonOpener | null> {
  const nextSeason = String(Number(currentSeason) + 1);

  if (
    !import.meta.env.DEV &&
    cachedNextOpener &&
    cachedNextOpener.key === nextSeason &&
    Date.now() < cachedNextOpener.expiresAt
  ) {
    return cachedNextOpener.data;
  }

  try {
    const res = await fetchJolpica(`https://api.jolpi.ca/ergast/f1/${nextSeason}/1.json`);
    const json = await res.json();
    const firstRace = json?.MRData?.RaceTable?.Races?.[0];

    if (firstRace?.date) {
      const time = firstRace.time || '14:00:00Z';
      const targetIso = `${firstRace.date}T${time}`;

      const data: NextSeasonOpener = {
        season: nextSeason,
        raceName: firstRace.raceName,
        circuitName: firstRace.Circuit?.circuitName ?? '',
        locality: firstRace.Circuit?.Location?.locality ?? '',
        country: firstRace.Circuit?.Location?.country ?? '',
        targetIso,
        dateArgLabel: formatSessionToArgTime(firstRace.date, time),
        isProvisional: false,
      };

      cachedNextOpener = { key: nextSeason, data, expiresAt: Date.now() + CACHE_TTL_MS };
      return data;
    }
  } catch (error) {
    console.warn(`Jolpica aún no tiene publicada la Ronda 1 de ${nextSeason}:`, error);
  }

  // Si Jolpica todavía devolvió vacío, se usa el fallback provisional si existe y es futuro
  const fb = NEXT_SEASON_FALLBACK[nextSeason];
  if (fb && new Date(fb.targetIso).getTime() > Date.now()) {
    const [datePart, timePart = '14:00:00Z'] = fb.targetIso.split('T');
    const data: NextSeasonOpener = {
      ...fb,
      dateArgLabel: formatSessionToArgTime(datePart, timePart),
      isProvisional: true,
    };
    cachedNextOpener = { key: nextSeason, data, expiresAt: Date.now() + CACHE_TTL_MS };
    return data;
  }

  return null;
}
