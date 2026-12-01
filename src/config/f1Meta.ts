export const TEAM_COLORS: Record<string, string> = {
  red_bull: '#3671C6',
  mclaren: '#FF8000',
  ferrari: '#E8002D',
  mercedes: '#27F4D2',
  aston_martin: '#229971',
  alpine: '#0093CC',
  williams: '#64C4FF',
  rb: '#6692FF',
  racing_bulls: '#6692FF',
  sauber: '#52E252',
  audi: '#D10A11',
  haas: '#B6BABD',
  cadillac: '#C5A059',
};

const NATIONALITY_TO_ISO: Record<string, string> = {
  Argentine: 'ar',
  Argentinian: 'ar',
  Australian: 'au',
  Austrian: 'at',
  Belgian: 'be',
  Brazilian: 'br',
  British: 'gb',
  Canadian: 'ca',
  Chinese: 'cn',
  Danish: 'dk',
  Dutch: 'nl',
  Finnish: 'fi',
  French: 'fr',
  German: 'de',
  Italian: 'it',
  Japanese: 'jp',
  Mexican: 'mx',
  Monegasque: 'mc',
  'New Zealander': 'nz',
  Polish: 'pl',
  Portuguese: 'pt',
  Spanish: 'es',
  Swedish: 'se',
  Swiss: 'ch',
  Thai: 'th',
  American: 'us',
};

const TEAM_LOGO_STYLE: Record<string, string> = {
  aston_martin: 'scale-125',
  cadillac: 'scale-125',
  // 'scale-110 translate-y-0.5',
};

export function getTeamColor(constructorId: string): string {
  return TEAM_COLORS[constructorId.toLowerCase()] ?? '#64748B';
}

export function getFlagUrl(nationality: string): string | null {
  const code = NATIONALITY_TO_ISO[nationality];
  return code ? `https://flagcdn.com/w40/${code}.png` : null;
}

const regionNamesEs = new Intl.DisplayNames(['es'], { type: 'region' });

export function getCountryNameEs(nationality: string): string {
  const isoCode = NATIONALITY_TO_ISO[nationality];
  if (!isoCode) return nationality;
  return regionNamesEs.of(isoCode.toUpperCase()) ?? nationality;
}

export function getTeamLogoClass(constructorId: string): string {
  return TEAM_LOGO_STYLE[constructorId] ?? '';
}