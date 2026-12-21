export interface OpenFdaDrugReport {
  query: string;
  brandNames: string[];
  genericNames: string[];
  activeIngredients: string[];
  dosageForms: string[];
  indicationsAndUsage: string;
  warnings: string;
  contraindications: string;
  dosageAndAdministration: string;
  activeRecallsCount: number;
  recentRecallReason: string | null;
  commonReportedReactions: string[];
  sourceUrl: string;
  regulatoryNote: string;
  source: 'openfda';
}

export interface WhoIndicatorItem {
  code: string;
  name: string;
  language: string;
  referenceUrl: string;
}

export interface NhsConditionGuide {
  slug: string;
  title: string;
  summary: string;
  url: string;
  sections: Array<{ heading: string; text: string }>;
  source: 'nhs';
}

export interface RetrievedSourceRef {
  source: 'openfda' | 'who' | 'nhs';
  title: string;
  url?: string;
  snippet?: string;
}

export interface MedicalEvidenceBundle {
  sources: RetrievedSourceRef[];
  medicineInfo: OpenFdaDrugReport | null;
  evidencePromptBlock: string;
  retrievalNotes: string[];
}

function sanitizeSearchTerm(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9\s\-]/g, ' ').trim().slice(0, 80);
}

function truncateClean(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const safeEnd = lastSpace > Math.floor(maxLen * 0.65) ? lastSpace : maxLen;
  return `${sliced.slice(0, safeEnd).replace(/[,;:\s]+$/, '')}…`;
}

function sanitizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

function formatOpenFdaDosageForms(label?: {
  openfda?: { route?: string[]; dosage_form?: string[] };
  dosage_forms_and_strengths?: string[];
}): string[] {
  const fromOpenFda = label?.openfda?.dosage_form || [];
  if (fromOpenFda.length > 0) return fromOpenFda.slice(0, 5);
  const routes = label?.openfda?.route || [];
  if (routes.length > 0) return routes.slice(0, 4);
  const text = label?.dosage_forms_and_strengths?.[0]?.trim();
  if (text) return [text.slice(0, 120)];
  return [];
}

const MEDICAL_API_CACHE_TTL_MS = 10 * 60_000;
const MEDICAL_API_CACHE_MAX_ENTRIES = 200;

type MedicalCacheEntry<T> = { value: T; expiresAt: number };
const medicalApiCache = new Map<string, MedicalCacheEntry<unknown>>();

function getCachedMedicalResult<T>(key: string): T | null {
  const entry = medicalApiCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    medicalApiCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCachedMedicalResult<T>(key: string, value: T): void {
  if (medicalApiCache.size >= MEDICAL_API_CACHE_MAX_ENTRIES && !medicalApiCache.has(key)) {
    const oldestKey = medicalApiCache.keys().next().value;
    if (oldestKey !== undefined) {
      medicalApiCache.delete(oldestKey);
    }
  }
  medicalApiCache.set(key, {
    value,
    expiresAt: Date.now() + MEDICAL_API_CACHE_TTL_MS,
  });
}

export function clearMedicalApiCacheForTests(): void {
  medicalApiCache.clear();
}

export async function lookupOpenFdaDrug(
  rawQuery: string,
  options?: { timeoutMs?: number }
): Promise<{ ok: true; data: OpenFdaDrugReport } | { ok: false; status: number; error: string }> {
  const query = sanitizeSearchTerm(rawQuery);
  if (!query || query.length < 2) {
    return { ok: false, status: 400, error: 'Please enter a valid medication or ingredient name.' };
  }

  const cacheKey = `openfda:${query.toLowerCase()}`;
  const cached = getCachedMedicalResult<
    { ok: true; data: OpenFdaDrugReport } | { ok: false; status: number; error: string }
  >(cacheKey);
  if (cached) {
    return cached;
  }

  const timeoutMs = options?.timeoutMs ?? 6500;
  const apiKey = process.env.OPENFDA_API_KEY?.trim();
  const keyParam = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : '';
  const encodedQuery = encodeURIComponent(
    `openfda.generic_name:"${query}"+openfda.brand_name:"${query}"+openfda.substance_name:"${query}"`
  );

  try {
    const [labelResp, recallResp, eventResp] = await Promise.all([
      fetch(`https://api.fda.gov/drug/label.json?search=${encodedQuery}&limit=1${keyParam}`, {
        signal: AbortSignal.timeout(timeoutMs),
      }),
      fetch(
        `https://api.fda.gov/drug/enforcement.json?search=${encodeURIComponent(
          `product_description:"${query}"`
        )}&limit=1${keyParam}`,
        { signal: AbortSignal.timeout(timeoutMs) }
      ),
      fetch(
        `https://api.fda.gov/drug/event.json?search=${encodeURIComponent(
          `patient.drug.medicinalproduct:"${query}"`
        )}&count=patient.reaction.reactionmeddrapt.exact&limit=5${keyParam}`,
        { signal: AbortSignal.timeout(timeoutMs) }
      ),
    ]);

    if (!labelResp.ok && labelResp.status !== 404) {
      return { ok: false, status: 502, error: `OpenFDA returned HTTP ${labelResp.status}.` };
    }

    const labelJson = labelResp.ok
      ? ((await labelResp.json()) as {
          results?: Array<{
            id?: string;
            openfda?: {
              brand_name?: string[];
              generic_name?: string[];
              substance_name?: string[];
              route?: string[];
              dosage_form?: string[];
              spl_id?: string[];
            };
            active_ingredient?: string[];
            indications_and_usage?: string[];
            warnings?: string[];
            warnings_and_cautions?: string[];
            contraindications?: string[];
            dosage_and_administration?: string[];
            dosage_forms_and_strengths?: string[];
          }>;
        })
      : { results: [] };

    const recallJson = recallResp.ok
      ? ((await recallResp.json()) as {
          meta?: { results?: { total?: number } };
          results?: Array<{ reason_for_recall?: string }>;
        })
      : { meta: { results: { total: 0 } }, results: [] };

    const eventJson = eventResp.ok
      ? ((await eventResp.json()) as {
          results?: Array<{ term?: string }>;
        })
      : { results: [] };

    const item = labelJson.results?.[0];
    if (!item && (eventJson.results?.length || 0) === 0) {
      const notFound = {
        ok: false as const,
        status: 404,
        error: `No OpenFDA medication record found matching "${query}".`,
      };
      setCachedMedicalResult(cacheKey, notFound);
      return notFound;
    }

    const activeIngredients = (
      item?.openfda?.substance_name?.slice(0, 5) ||
      item?.active_ingredient?.slice(0, 3).map((s) => s.slice(0, 120)) ||
      []
    ).filter(Boolean);

    const splId = item?.openfda?.spl_id?.[0];
    const sourceUrl = splId
      ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(splId)}`
      : `https://open.fda.gov/apis/drug/label/`;

    const successResult = {
      ok: true as const,
      data: {
        query,
        brandNames: item?.openfda?.brand_name?.slice(0, 5) || [],
        genericNames: item?.openfda?.generic_name?.slice(0, 5) || [],
        activeIngredients,
        dosageForms: formatOpenFdaDosageForms(item),
        indicationsAndUsage: truncateClean(
          item?.indications_and_usage?.[0] || 'No FDA label indication summary returned.',
          700
        ),
        warnings: truncateClean(
          item?.warnings?.[0] ||
            item?.warnings_and_cautions?.[0] ||
            'No specific warning text returned in first label match.',
          700
        ),
        contraindications: truncateClean(
          item?.contraindications?.[0] ||
            'Not listed in the first matched OpenFDA label snippet; verify full leaflet or ask a pharmacist.',
          450
        ),
        dosageAndAdministration: truncateClean(
          item?.dosage_and_administration?.[0] ||
            'Consult prescribing clinician, pharmacist, or product label.',
          500
        ),
        activeRecallsCount: Number(recallJson.meta?.results?.total || 0),
        recentRecallReason: recallJson.results?.[0]?.reason_for_recall
          ? truncateClean(recallJson.results[0].reason_for_recall, 260)
          : null,
        commonReportedReactions: (eventJson.results || [])
          .map((r) => r.term || '')
          .filter(Boolean)
          .slice(0, 5),
        sourceUrl,
        regulatoryNote:
          'Data comes from the US OpenFDA database (not NAFDAC Nigeria). Brand names, strengths, approvals, and recalls can differ in Nigeria and other countries. Always confirm with a licensed pharmacist or doctor.',
        source: 'openfda' as const,
      },
    };
    setCachedMedicalResult(cacheKey, successResult);
    return successResult;
  } catch (err) {
    return {
      ok: false,
      status: 504,
      error: err instanceof Error ? err.message : 'Unable to reach OpenFDA API.',
    };
  }
}

export async function fetchWhoIndicators(
  rawTopic?: string,
  options?: { timeoutMs?: number }
): Promise<{ ok: true; indicators: WhoIndicatorItem[] } | { ok: false; status: number; error: string }> {
  const topic = sanitizeSearchTerm(rawTopic || '');
  const cacheKey = `who:${topic.toLowerCase()}`;
  const cached = getCachedMedicalResult<
    { ok: true; indicators: WhoIndicatorItem[] } | { ok: false; status: number; error: string }
  >(cacheKey);
  if (cached) {
    return cached;
  }

  const timeoutMs = options?.timeoutMs ?? 5500;
  const filterParam = topic
    ? `&$filter=contains(tolower(IndicatorName),tolower('${topic.replace(/'/g, '')}'))`
    : '';
  const url = `https://ghoapi.azureedge.net/api/Indicator?$top=6${filterParam}`;

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok) {
      return { ok: false, status: 502, error: `WHO GHO API returned HTTP ${resp.status}.` };
    }
    const json = (await resp.json()) as {
      value?: Array<{ IndicatorCode?: string; IndicatorName?: string; Language?: string }>;
    };

    const indicators: WhoIndicatorItem[] = (json.value || [])
      .filter((v) => v.IndicatorCode && v.IndicatorName)
      .map((v) => ({
        code: String(v.IndicatorCode),
        name: String(v.IndicatorName),
        language: String(v.Language || 'EN'),
        referenceUrl: `https://www.who.int/data/gho/data/indicators/indicator-details/GHO/${encodeURIComponent(
          String(v.IndicatorCode)
        )}`,
      }));

    const result = { ok: true as const, indicators };
    setCachedMedicalResult(cacheKey, result);
    return result;
  } catch (err) {
    return {
      ok: false,
      status: 504,
      error: err instanceof Error ? err.message : 'Unable to reach WHO GHO API.',
    };
  }
}

export async function fetchNhsCondition(
  rawSlug: string,
  options?: { timeoutMs?: number }
): Promise<
  | { ok: true; guide: NhsConditionGuide }
  | { ok: false; status: number; configured: boolean; error: string }
> {
  const apiKey = process.env.NHS_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      configured: false,
      error: 'NHS_API_KEY is not configured yet.',
    };
  }

  const slug = sanitizeSlug(rawSlug) || 'fever-in-adults';
  const cacheKey = `nhs:${slug}`;
  const cached = getCachedMedicalResult<
    | { ok: true; guide: NhsConditionGuide }
    | { ok: false; status: number; configured: boolean; error: string }
  >(cacheKey);
  if (cached) {
    return cached;
  }

  const timeoutMs = options?.timeoutMs ?? 5500;
  try {
    const resp = await fetch(
      `https://int.api.service.nhs.uk/nhs-website-content/conditions/${encodeURIComponent(slug)}`,
      {
        headers: {
          apikey: apiKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!resp.ok) {
      const errResult = {
        ok: false as const,
        status: resp.status === 401 || resp.status === 403 ? 401 : resp.status === 404 ? 404 : 502,
        configured: true,
        error: `NHS API returned HTTP ${resp.status} for "${slug}".`,
      };
      if (resp.status === 404) {
        setCachedMedicalResult(cacheKey, errResult);
      }
      return errResult;
    }

    const json = (await resp.json()) as {
      name?: string;
      description?: string;
      url?: string;
      mainEntityOfPage?: Array<{ headline?: string; description?: string; text?: string }>;
    };

    const sections = (json.mainEntityOfPage || [])
      .filter((s) => s.headline || s.description || s.text)
      .slice(0, 5)
      .map((s) => ({
        heading: String(s.headline || 'Clinical Guidance'),
        text: String(s.description || s.text || '').replace(/<[^>]+>/g, ' ').trim().slice(0, 500),
      }));

    const successResult = {
      ok: true as const,
      guide: {
        slug,
        title: String(json.name || slug),
        summary: String(json.description || '').slice(0, 500),
        url: String(json.url || `https://www.nhs.uk/conditions/${slug}/`),
        sections,
        source: 'nhs' as const,
      },
    };
    setCachedMedicalResult(cacheKey, successResult);
    return successResult;
  } catch (err) {
    return {
      ok: false,
      status: 504,
      configured: true,
      error: err instanceof Error ? err.message : 'Unable to reach NHS Content API.',
    };
  }
}

export async function retrieveMedicalEvidence(params: {
  medicationQuery?: { rawTerm: string; openFdaTerm: string; mappedFromAlias: boolean } | null;
  nhsSlug?: string | null;
  whoTopic?: string | null;
  maxWaitMs?: number;
}): Promise<MedicalEvidenceBundle> {
  const sources: RetrievedSourceRef[] = [];
  const retrievalNotes: string[] = [];
  const promptBlocks: string[] = [];
  let medicineInfo: OpenFdaDrugReport | null = null;
  const maxWaitMs = params.maxWaitMs ?? 2400;

  const tasks: Promise<void>[] = [];

  if (params.medicationQuery) {
    const mq = params.medicationQuery;
    tasks.push(
      lookupOpenFdaDrug(mq.openFdaTerm, { timeoutMs: maxWaitMs }).then((res) => {
        if (res.ok) {
          medicineInfo = res.data;
          const displayName = mq.mappedFromAlias
            ? `${mq.rawTerm} (OpenFDA: ${mq.openFdaTerm})`
            : mq.openFdaTerm;
          sources.push({
            source: 'openfda',
            title: `OpenFDA Drug Label: ${displayName}`,
            url: res.data.sourceUrl,
            snippet: res.data.indicationsAndUsage.slice(0, 180),
          });
          promptBlocks.push(
            [
              `LIVE OPENFDA MEDICATION RECORD (${displayName}):`,
              `Brands: ${res.data.brandNames.join(', ') || 'None listed'}`,
              `Generics: ${res.data.genericNames.join(', ') || 'None listed'}`,
              `Active ingredients: ${res.data.activeIngredients.join(', ') || 'Not listed'}`,
              `Dosage forms / route: ${res.data.dosageForms.join(', ') || 'Not listed'}`,
              `Indications: ${res.data.indicationsAndUsage}`,
              `Dosage & administration: ${res.data.dosageAndAdministration}`,
              `Warnings: ${res.data.warnings}`,
              `Contraindications: ${res.data.contraindications}`,
              `Commonly reported reactions (FAERS): ${res.data.commonReportedReactions.join(', ') || 'None listed'}`,
              `US Recall records matching query: ${res.data.activeRecallsCount}${res.data.recentRecallReason ? ` (Most recent: ${res.data.recentRecallReason})` : ''}`,
              `Regulatory caveat: ${res.data.regulatoryNote}`,
            ].join('\n')
          );
        } else {
          const err = res as { ok: false; status: number; error: string };
          retrievalNotes.push(`OpenFDA lookup for "${mq.rawTerm}": ${err.error}`);
        }
      })
    );
  }

  if (params.nhsSlug) {
    const slug = params.nhsSlug;
    tasks.push(
      fetchNhsCondition(slug, { timeoutMs: maxWaitMs }).then((res) => {
        if (res.ok) {
          sources.push({
            source: 'nhs',
            title: `NHS: ${res.guide.title}`,
            url: res.guide.url,
            snippet: res.guide.summary.slice(0, 180),
          });
          promptBlocks.push(
            [
              `LIVE NHS CONDITION GUIDE (${res.guide.title}):`,
              `URL: ${res.guide.url}`,
              `Summary: ${res.guide.summary}`,
              ...res.guide.sections.slice(0, 3).map((s) => `${s.heading}: ${s.text}`),
            ].join('\n')
          );
        } else {
          const err = res as { ok: false; configured: boolean; error: string };
          if (!err.configured) {
            retrievalNotes.push('NHS Content API is not configured (missing NHS_API_KEY).');
          } else {
            retrievalNotes.push(`NHS lookup for "${slug}": ${err.error}`);
          }
        }
      })
    );
  }

  if (params.whoTopic) {
    const topic = params.whoTopic;
    tasks.push(
      fetchWhoIndicators(topic, { timeoutMs: maxWaitMs }).then((res) => {
        if (res.ok && res.indicators.length > 0) {
          const first = res.indicators[0];
          sources.push({
            source: 'who',
            title: `WHO Global Health Observatory: ${topic}`,
            url: first.referenceUrl,
            snippet: res.indicators.slice(0, 2).map((i) => i.name).join(' · '),
          });
          promptBlocks.push(
            `LIVE WHO GHO INDICATORS (${topic}):\n${res.indicators
              .slice(0, 3)
              .map((i) => `- ${i.name} (${i.referenceUrl})`)
              .join('\n')}`
          );
        } else if (!res.ok) {
          const err = res as { ok: false; error: string };
          retrievalNotes.push(`WHO GHO lookup for "${topic}": ${err.error}`);
        }
      })
    );
  }

  if (tasks.length > 0) {
    let budgetTimer: ReturnType<typeof setTimeout> | null = null;
    let budgetExceeded = false;
    await Promise.race([
      Promise.all(tasks),
      new Promise<void>((resolve) => {
        budgetTimer = setTimeout(() => {
          budgetExceeded = true;
          resolve();
        }, maxWaitMs + 150);
      }),
    ]);
    if (budgetTimer) clearTimeout(budgetTimer);
    if (budgetExceeded) {
      retrievalNotes.push(
        `External medical source lookup exceeded ${maxWaitMs}ms budget and continued without blocking chat.`
      );
    }
  }

  return {
    sources,
    medicineInfo,
    evidencePromptBlock: promptBlocks.join('\n\n'),
    retrievalNotes,
  };
}
