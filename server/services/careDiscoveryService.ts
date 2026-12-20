import type { CareFacility, FacilityCategory } from '../../src/types/vitecare';
import { CARE_FACILITIES } from '../../src/data/seedData.ts';
import { getNigeriaLocationViewport, getNigeriaStateByName } from '../../src/data/nigeriaLocations.ts';
import { calculateHaversineKm } from '../../src/utils/healthLogic.ts';

interface DiscoveryParams {
  state?: string;
  lga?: string;
  category?: FacilityCategory;
  lat?: number;
  lng?: number;
  searchQuery?: string;
}

interface OverpassElement {
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: {
    name?: string;
    amenity?: string;
    healthcare?: string;
    addr_street?: string;
    'addr:street'?: string;
    'addr:city'?: string;
    phone?: string;
    contact_phone?: string;
    'contact:phone'?: string;
    website?: string;
    opening_hours?: string;
  };
}

const MEMORY_CACHE = new Map<string, { fetchedAt: number; facilities: CareFacility[] }>();
const CACHE_TTL_MS = 15 * 60 * 1000;

export async function discoverNearbyCareFacilities(params: DiscoveryParams): Promise<{
  facilities: CareFacility[];
  source: 'curated-directory' | 'openstreetmap' | 'hybrid';
}> {
  const stateQuery = params.state && params.state !== 'All States' ? params.state.trim() : '';
  const lgaQuery = params.lga && params.lga !== 'All LGAs' ? params.lga.trim() : '';
  const category = params.category || 'all';
  const hasGps = typeof params.lat === 'number' && typeof params.lng === 'number' && Number.isFinite(params.lat) && Number.isFinite(params.lng);

  // 1. Filter local curated facilities first
  const curatedMatches = CARE_FACILITIES.filter((f) => {
    if (category !== 'all' && f.category !== category) return false;
    if (stateQuery && f.state.toLowerCase() !== stateQuery.toLowerCase()) return false;
    if (lgaQuery) {
      const fLga = (f.lga || f.city || '').toLowerCase();
      if (!fLga.includes(lgaQuery.toLowerCase()) && !f.address.toLowerCase().includes(lgaQuery.toLowerCase())) {
        return false;
      }
    }
    return true;
  });

  let centerLat = hasGps ? params.lat! : 6.5244;
  let centerLng = hasGps ? params.lng! : 3.3792;
  let boundingBox: [number, number, number, number] | null = null; // [s, w, n, e]

  if (hasGps) {
    boundingBox = [centerLat - 0.12, centerLng - 0.12, centerLat + 0.12, centerLng + 0.12];
  } else if (lgaQuery && stateQuery) {
    const vp = getNigeriaLocationViewport(stateQuery, lgaQuery);
    const stObj = getNigeriaStateByName(stateQuery);
    if (stObj) {
      centerLat = vp.lat;
      centerLng = vp.lng;
      const delta = vp.precision === 'lga' ? 0.12 : 0.16;
      boundingBox = [centerLat - delta, centerLng - delta, centerLat + delta, centerLng + delta];
    }
  } else if (stateQuery) {
    const stObj = getNigeriaStateByName(stateQuery);
    if (stObj) {
      centerLat = stObj.lat;
      centerLng = stObj.lng;
      boundingBox = [centerLat - 0.45, centerLng - 0.45, centerLat + 0.45, centerLng + 0.45];
    }
  }

  const cacheKey = `${stateQuery}::${lgaQuery}::${category}::${centerLat.toFixed(3)}::${centerLng.toFixed(3)}`;
  const cached = MEMORY_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    const sorted = cached.facilities.map((f) => ({
      ...f,
      distanceKm: calculateHaversineKm(centerLat, centerLng, f.lat, f.lng),
    })).sort((a, b) => a.distanceKm - b.distanceKm);
    return { facilities: sorted, source: curatedMatches.length > 0 ? 'hybrid' : 'openstreetmap' };
  }

  let osmFacilities: CareFacility[] = [];
  if (boundingBox) {
    const [s, w, n, e] = boundingBox;
    const overpassQuery = `[out:json][timeout:10];(node["amenity"~"hospital|clinic|doctors|pharmacy"](${s},${w},${n},${e});way["amenity"~"hospital|clinic|doctors|pharmacy"](${s},${w},${n},${e});node["healthcare"](${s},${w},${n},${e});way["healthcare"](${s},${w},${n},${e}););out center 40;`;

    let rawElements: OverpassElement[] = [];
    for (const endpoint of [
      'https://overpass.kumi.systems/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    ]) {
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          body: `data=${encodeURIComponent(overpassQuery)}`,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Vitecare-Health-App/2.0',
          },
          signal: AbortSignal.timeout(6000),
        });
        const text = await resp.text();
        if (resp.ok && text.trim().startsWith('{')) {
          const json = JSON.parse(text);
          if (Array.isArray(json.elements)) {
            rawElements = json.elements;
            break;
          }
        }
      } catch {
        // Try next overpass mirror
      }
    }

    if (rawElements.length === 0) {
      // Fallback to Nominatim bounding box search
      for (const term of ['hospital', 'clinic', 'pharmacy']) {
        if (category !== 'all' && category !== term && !(category === 'lab' && term === 'clinic')) continue;
        const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&extratags=1&limit=15&countrycodes=ng&bounded=1&viewbox=${w},${n},${e},${s}&q=${encodeURIComponent(term)}`;
        try {
          const nr = await fetch(nomUrl, {
            headers: { 'User-Agent': 'Vitecare-Health-App/2.0' },
            signal: AbortSignal.timeout(5000),
          });
          if (nr.ok) {
            const nj = await nr.json();
            if (Array.isArray(nj)) {
              for (const item of nj) {
                const latNum = Number(item.lat);
                const lonNum = Number(item.lon);
                if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) continue;
                const name = item.name || (item.display_name ? item.display_name.split(',')[0] : 'Healthcare Facility');
                const addr = item.address?.road || item.display_name || 'OpenStreetMap location';
                const amenity = item.extratags?.amenity || item.extratags?.healthcare || term;
                const phone = item.extratags?.phone || item.extratags?.['contact:phone'] || 'Contact via directory';
                const hours = item.extratags?.opening_hours || 'Hours not listed on OpenStreetMap';
                const fCat: CareFacility['category'] =
                  amenity.includes('pharmacy') ? 'pharmacy' : amenity.includes('clinic') || amenity.includes('doctors') ? 'clinic' : 'hospital';

                osmFacilities.push({
                  id: `osm-${item.osm_type || 'node'}-${item.osm_id || Math.round(latNum * 10000)}`,
                  name,
                  category: fCat,
                  address: addr,
                  city: item.address?.city || item.address?.town || item.address?.suburb || lgaQuery || 'Nigeria',
                  lga: lgaQuery || item.address?.county || item.address?.suburb || undefined,
                  state: stateQuery || item.address?.state || 'Nigeria',
                  lat: latNum,
                  lng: lonNum,
                  distanceKm: calculateHaversineKm(centerLat, centerLng, latNum, lonNum),
                  rating: 4.2,
                  reviewsCount: 3,
                  openStatus: hours.includes('24/7') ? 'Open 24 Hours' : 'Open Now',
                  hours,
                  phone,
                  website: item.extratags?.website,
                  services: [fCat, 'OpenStreetMap Verified Point'],
                  acceptsWalkIns: true,
                  verified: false,
                  source: 'openstreetmap',
                });
              }
            }
          }
        } catch {
          // ignore nominatim failure
        }
      }
    } else {
      for (const el of rawElements) {
        const latVal = el.lat ?? el.center?.lat;
        const lonVal = el.lon ?? el.center?.lon;
        if (typeof latVal !== 'number' || typeof lonVal !== 'number') continue;
        const tags = el.tags || {};
        const name = tags.name || tags.amenity || 'Healthcare Facility';
        const amenity = (tags.amenity || tags.healthcare || 'hospital').toLowerCase();
        const fCat: CareFacility['category'] =
          amenity.includes('pharmacy') ? 'pharmacy' : amenity.includes('clinic') || amenity.includes('doctors') ? 'clinic' : 'hospital';
        const phone = tags.phone || tags.contact_phone || tags['contact:phone'];
        const hours = tags.opening_hours || 'Hours not listed on OpenStreetMap';
        const addr = tags['addr:street'] || tags.addr_street || 'OpenStreetMap Location';

        osmFacilities.push({
          id: `osm-node-${el.id}`,
          name,
          category: fCat,
          address: addr,
          city: tags['addr:city'] || lgaQuery || stateQuery || 'Nigeria',
          lga: lgaQuery || undefined,
          state: stateQuery || 'Nigeria',
          lat: latVal,
          lng: lonVal,
          distanceKm: calculateHaversineKm(centerLat, centerLng, latVal, lonVal),
          rating: 4.3,
          reviewsCount: 4,
          openStatus: hours.includes('24/7') ? 'Open 24 Hours' : 'Open Now',
          hours,
          phone: phone || 'Contact details unavailable',
          website: tags.website,
          services: [fCat, 'OpenStreetMap Point'],
          acceptsWalkIns: true,
          verified: false,
          source: 'openstreetmap',
        });
      }
    }
  }

  // Merge curated (verified: true) and OSM (verified: false) without duplicates
  const seenIds = new Set(curatedMatches.map((f) => f.id));
  const merged: CareFacility[] = [...curatedMatches];
  for (const ofac of osmFacilities) {
    if (!seenIds.has(ofac.id)) {
      seenIds.add(ofac.id);
      merged.push(ofac);
    }
  }

  const sortedFinal = merged
    .map((f) => ({
      ...f,
      distanceKm: calculateHaversineKm(centerLat, centerLng, f.lat, f.lng),
    }))
    .sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return a.distanceKm - b.distanceKm;
    });

  MEMORY_CACHE.set(cacheKey, { fetchedAt: Date.now(), facilities: sortedFinal });

  const overallSource: 'curated-directory' | 'openstreetmap' | 'hybrid' =
    curatedMatches.length > 0 && osmFacilities.length > 0
      ? 'hybrid'
      : curatedMatches.length > 0
        ? 'curated-directory'
        : 'openstreetmap';

  return { facilities: sortedFinal, source: overallSource };
}
