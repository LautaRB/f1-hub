export interface WikiSummary {
  extract: string;
  url: string;
  lang: 'es' | 'en';
}

interface MediaWikiLangLinksResponse {
  query?: {
    pages?: Array<{
      missing?: boolean;
      langlinks?: Array<{
        lang: string;
        title: string;
      }>;
    }>;
  };
}

interface WikiRestSummaryResponse {
  extract?: string;
  content_urls?: {
    desktop?: {
      page?: string;
    };
  };
}

const WIKI_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas en memoria
const summaryCache = new Map<string, { data: WikiSummary | null; expiresAt: number }>();

const WIKI_HEADERS = {
  'User-Agent': 'F1Hub/1.0 (Astro)',
  Accept: 'application/json',
};

function extractTitleFromUrl(wikiUrl: string): string | null {
  try {
    const parsed = new URL(wikiUrl);
    const raw = parsed.pathname.replace(/^\/wiki\//, '');
    return raw ? decodeURIComponent(raw) : null;
  } catch {
    return null;
  }
}

function trimToMiniParagraph(text: string, maxSentences = 4, maxChars = 700): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const sentences = clean.match(/[^.!?]+[.!?]+/g);
  if (!sentences) {
    return clean.length > maxChars ? `${clean.slice(0, maxChars).trimEnd()}…` : clean;
  }

  let result = '';
  for (const sentence of sentences.slice(0, maxSentences)) {
    const candidate = `${result} ${sentence.trim()}`.trim();
    if (candidate.length > maxChars && result.length > 0) break;
    result = candidate;
  }

  return result || `${clean.slice(0, maxChars).trimEnd()}…`;
}

async function fetchRestSummary(lang: 'es' | 'en', title: string): Promise<WikiSummary | null> {
  const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
  const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
    headers: WIKI_HEADERS,
  });

  if (!res.ok) return null;

  const json: WikiRestSummaryResponse = await res.json();
  if (!json.extract) return null;

  return {
    extract: trimToMiniParagraph(json.extract),
    url: json.content_urls?.desktop?.page ?? `https://${lang}.wikipedia.org/wiki/${slug}`,
    lang,
  };
}

export async function getWikiSummaryEs(enWikiUrl: string | null): Promise<WikiSummary | null> {
  if (!enWikiUrl) return null;

  const cached = summaryCache.get(enWikiUrl);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  try {
    const enTitle = extractTitleFromUrl(enWikiUrl);
    if (!enTitle) return null;

    // 1. Busca el título equivalente en Wikipedia en español
    const langRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(enTitle)}&redirects=1&prop=langlinks&lllang=es&format=json&formatversion=2`,
      { headers: WIKI_HEADERS }
    );

    let esTitle: string | null = null;
    if (langRes.ok) {
      const langJson: MediaWikiLangLinksResponse = await langRes.json();
      esTitle = langJson.query?.pages?.[0]?.langlinks?.[0]?.title ?? null;
    }

    // 2. Trae el resumen en español (o cae a inglés si no existe artículo en ES)
    const summary = esTitle
      ? (await fetchRestSummary('es', esTitle)) ?? (await fetchRestSummary('en', enTitle))
      : await fetchRestSummary('en', enTitle);

    summaryCache.set(enWikiUrl, {
      data: summary,
      expiresAt: Date.now() + WIKI_CACHE_TTL_MS,
    });

    return summary;
  } catch (error) {
    console.error(`Error obteniendo resumen de Wikipedia (${enWikiUrl}):`, error);
    return cached?.data ?? null;
  }
}