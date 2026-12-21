import type { CareFacility, FacilityCategory } from '../../src/types/vitecare';
import { CARE_FACILITIES } from '../../src/data/seedData.ts';
import {
  KNOWN_COMMUNITY_COORDS,
  getNigeriaLocationViewport,
  getNigeriaStateByName,
} from '../../src/data/nigeriaLocations.ts';
import { calculateHaversineKm } from '../../src/utils/healthLogic.ts';
import type { VitecareStore } from '../db/store.ts';
import type { StoredHealthcareFacility } from '../types.ts';

export interface DiscoveryParams {
  state?: string;
  lga?: string;
  community?: string;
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
const CACHE_TTL_MS = 10 * 60 * 1000;

function isDialablePhone(raw?: string): boolean {
  if (!raw) return false;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7;
}

function mapStoredToCareFacility(
  fac: StoredHealthcareFacility,
  refLat: number,
  refLng: number
): CareFacility {
  const isVerified =
    fac.partnershipStatus === 'verified_partner' && fac.verificationStatus === 'verified';
  const badgeType = isVerified
    ? 'vitecare-verified'
    : fac.partnershipStatus === 'pending' || fac.verificationStatus === 'pending'
      ? 'vitecare-pending'
      : 'external-map';

  let openStatus: CareFacility['openStatus'] = 'Hours not listed';
  if (fac.is24Hours) {
    openStatus = 'Open 24 Hours';
  } else if (fac.operatingHours?.standardSchedule) {
    openStatus = 'Open Now';
  }

  const hoursDisplay = fac.is24Hours
    ? 'Open 24 hours · Emergency & Specialist Care'
    : fac.operatingHours?.standardSchedule || (fac.openPublicHolidays ? 'Open on public holidays' : 'Hours not listed');

  return {
    id: fac.id,
    name: fac.name,
    category:
      fac.category === 'pharmacy' || fac.category === 'chemist'
        ? 'pharmacy'
        : fac.category === 'diagnostic_lab'
          ? 'lab'
          : fac.category === 'phc' || fac.category === 'clinic' || fac.category === 'medical_centre'
            ? 'clinic'
            : 'hospital',
    detailedCategory: fac.category,
    description: fac.description,
    contactPersonName: fac.contactPersonName || undefined,
    contactPersonRole: fac.contactPersonRole || undefined,
    address: fac.address,
    city: fac.community || fac.lga || fac.state,
    community: fac.community || undefined,
    lga: fac.lga,
    state: fac.state,
    lat: fac.lat,
    lng: fac.lng,
    distanceKm: calculateHaversineKm(refLat, refLng, fac.lat, fac.lng),
    rating: fac.rating,
    reviewsCount: fac.reviewsCount,
    openStatus,
    hours: hoursDisplay,
    phone: fac.phone || 'Contact via directory',
    whatsapp: fac.whatsapp || undefined,
    email: fac.email || undefined,
    services: fac.services,
    specialties: fac.specialties,
    diagnosticServices: fac.diagnosticServices,
    hasEmergency: fac.hasEmergency,
    is24Hours: fac.is24Hours,
    acceptsWalkIns: true,
    verified: isVerified,
    partnershipStatus: fac.partnershipStatus,
    verificationStatus: fac.verificationStatus,
    recruitmentStatus: fac.recruitmentStatus,
    badgeType,
    source: isVerified ? 'vitecare-partner' : 'curated-directory',
  };
}

export async function discoverNearbyCareFacilities(
  params: DiscoveryParams,
  store?: VitecareStore
): Promise<{
  facilities: CareFacility[];
  source: 'vitecare-partner' | 'google-places' | 'openstreetmap' | 'hybrid';
  counts: { verifiedPartners: number; externalListings: number; total: number };
}> {
  const stateQuery = params.state && params.state !== 'All States' ? params.state.trim() : '';
  const lgaQuery = params.lga && params.lga !== 'All LGAs' ? params.lga.trim() : '';
  const communityQuery = params.community ? params.community.trim() : '';
  const category = params.category || 'all';
  const searchQuery = params.searchQuery ? params.searchQuery.trim().toLowerCase() : '';
  const hasGps =
    typeof params.lat === 'number' &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lat) &&
    Number.isFinite(params.lng);

  // Determine reference geographic coordinate for distance calculation and map centering
  let centerLat = 6.5244;
  let centerLng = 3.3792;
  let boundingBox: [number, number, number, number] | null = null; // [s, w, n, e]

  if (hasGps) {
    centerLat = params.lat!;
    centerLng = params.lng!;
    boundingBox = [centerLat - 0.08, centerLng - 0.08, centerLat + 0.08, centerLng + 0.08];
  } else if (communityQuery && stateQuery && lgaQuery) {
    const commKey = `${stateQuery}::${lgaQuery}::${communityQuery}`;
    const exactComm = KNOWN_COMMUNITY_COORDS[commKey];
    if (exactComm) {
      centerLat = exactComm.lat;
      centerLng = exactComm.lng;
    } else {
      const vp = getNigeriaLocationViewport(stateQuery, lgaQuery, communityQuery);
      centerLat = vp.lat;
      centerLng = vp.lng;
    }
    // Focused hyperlocal radius around community (~5km)
    boundingBox = [centerLat - 0.05, centerLng - 0.05, centerLat + 0.05, centerLng + 0.05];
  } else if (lgaQuery && stateQuery) {
    const vp = getNigeriaLocationViewport(stateQuery, lgaQuery);
    centerLat = vp.lat;
    centerLng = vp.lng;
    const delta = vp.precision === 'lga' ? 0.1 : 0.16;
    boundingBox = [centerLat - delta, centerLng - delta, centerLat + delta, centerLng + delta];
  } else if (stateQuery) {
    const stObj = getNigeriaStateByName(stateQuery);
    if (stObj) {
      centerLat = stObj.lat;
      centerLng = stObj.lng;
      boundingBox = [centerLat - 0.45, centerLng - 0.45, centerLat + 0.45, centerLng + 0.45];
    }
  }

  // 1. Retrieve stored directory facilities (from database store or fallback seed)
  let storedFacilities: StoredHealthcareFacility[] = [];
  if (store && typeof store.listFacilities === 'function') {
    try {
      storedFacilities = await store.listFacilities({
        state: stateQuery || undefined,
        lga: lgaQuery || undefined,
        community: communityQuery || undefined,
        category: category !== 'all' ? category : undefined,
        q: searchQuery || undefined,
      });
    } catch {
      storedFacilities = [];
    }
  }

  let mappedDirectoryFacilities: CareFacility[] = [];
  if (storedFacilities.length > 0) {
    mappedDirectoryFacilities = storedFacilities
      .filter((f) => f.partnershipStatus !== 'suspended' && f.verificationStatus !== 'suspended')
      .map((f) => mapStoredToCareFacility(f, centerLat, centerLng));
  } else {
    // Fallback to CARE_FACILITIES in seed data
    mappedDirectoryFacilities = CARE_FACILITIES.filter((f) => {
      if (category !== 'all' && f.category !== category) return false;
      if (stateQuery && f.state.toLowerCase() !== stateQuery.toLowerCase()) return false;
      if (lgaQuery) {
        const fLga = (f.lga || f.city || '').toLowerCase();
        if (!fLga.includes(lgaQuery.toLowerCase()) && !f.address.toLowerCase().includes(lgaQuery.toLowerCase())) {
          return false;
        }
      }
      if (communityQuery) {
        const fComm = (f.community || '').toLowerCase();
        if (fComm && !fComm.includes(communityQuery.toLowerCase()) && !f.address.toLowerCase().includes(communityQuery.toLowerCase())) {
          // If filtering specifically by community, prioritize community matches
        }
      }
      if (searchQuery) {
        const nameMatch = f.name.toLowerCase().includes(searchQuery);
        const addrMatch = f.address.toLowerCase().includes(searchQuery);
        const svcMatch = f.services.some((s) => s.toLowerCase().includes(searchQuery));
        if (!nameMatch && !addrMatch && !svcMatch) return false;
      }
      return true;
    }).map((f) => ({
      ...f,
      distanceKm: calculateHaversineKm(centerLat, centerLng, f.lat, f.lng),
      badgeType: f.verified ? ('vitecare-verified' as const) : ('external-map' as const),
    }));
  }

  // 2. Discover real external healthcare listings (Google Places API or OpenStreetMap Overpass)
  const externalListings: CareFacility[] = [];
  const googleApiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';

  if (googleApiKey.trim() && (communityQuery || lgaQuery || hasGps)) {
    try {
      const locationLabel = [communityQuery, lgaQuery, stateQuery, 'Nigeria'].filter(Boolean).join(', ');
      const queryTerm =
        category === 'pharmacy'
          ? `pharmacies and chemists in ${locationLabel}`
          : category === 'lab'
            ? `medical laboratories in ${locationLabel}`
            : category === 'clinic'
              ? `clinics and healthcare centres in ${locationLabel}`
              : `hospitals, clinics and medical centres in ${locationLabel}`;

      const placesResp = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': googleApiKey.trim(),
          'X-Goog-FieldMask':
            'places.id,places.displayName,places.formattedAddress,places.location,places.types,places.nationalPhoneNumber,places.currentOpeningHours,places.websiteUri,places.googleMapsUri',
        },
        body: JSON.stringify({
          textQuery: queryTerm,
          locationBias: {
            circle: {
              center: { latitude: centerLat, longitude: centerLng },
              radius: 12000.0,
            },
          },
          maxResultCount: 15,
        }),
        signal: AbortSignal.timeout(6000),
      });

      if (placesResp.ok) {
        const placesJson = await placesResp.json();
        if (Array.isArray(placesJson.places)) {
          for (const p of placesJson.places) {
            const pLat = p.location?.latitude;
            const pLng = p.location?.longitude;
            if (typeof pLat !== 'number' || typeof pLng !== 'number') continue;
            const name = p.displayName?.text || 'Healthcare Facility';
            const addr = p.formattedAddress || 'Google Maps Location';
            const phone = p.nationalPhoneNumber || 'Contact via directory';
            const is24h = Boolean(p.currentOpeningHours?.periods?.some((pr: any) => pr.open?.day === 0 && !pr.close));
            const openStatus: CareFacility['openStatus'] = is24h
              ? 'Open 24 Hours'
              : p.currentOpeningHours?.openNow
                ? 'Open Now'
                : 'Hours not listed';

            const types = Array.isArray(p.types) ? p.types : [];
            const isPharm = types.some((t: string) => t.includes('pharmacy') || t.includes('drugstore'));
            const isLab = types.some((t: string) => t.includes('medical_lab') || t.includes('laboratory'));
            const isClinic = types.some((t: string) => t.includes('clinic') || t.includes('doctor'));
            const fCat: CareFacility['category'] = isPharm ? 'pharmacy' : isLab ? 'lab' : isClinic ? 'clinic' : 'hospital';

            externalListings.push({
              id: `gmp-${p.id}`,
              name,
              category: fCat,
              address: addr,
              city: communityQuery || lgaQuery || stateQuery || 'Nigeria',
              community: communityQuery || undefined,
              lga: lgaQuery || undefined,
              state: stateQuery || 'Nigeria',
              lat: pLat,
              lng: pLng,
              distanceKm: calculateHaversineKm(centerLat, centerLng, pLat, pLng),
              rating: 4.4,
              reviewsCount: 8,
              openStatus,
              hours: is24h ? 'Open 24 hours daily' : 'Opening hours via Google Maps',
              phone,
              website: p.websiteUri,
              services: [fCat, 'Google Places Healthcare Listing'],
              acceptsWalkIns: true,
              verified: false,
              badgeType: 'external-map',
              source: 'google-places',
            });
          }
        }
      }
    } catch {
      // Fall through to OpenStreetMap on Google Places failure
    }
  }

  // 3. Fallback to OpenStreetMap Overpass if Google Places returned no items or wasn't configured
  if (externalListings.length === 0 && boundingBox) {
    const [s, w, n, e] = boundingBox;
    const overpassQuery = `[out:json][timeout:10];(node["amenity"~"hospital|clinic|doctors|pharmacy"](${s},${w},${n},${e});way["amenity"~"hospital|clinic|doctors|pharmacy"](${s},${w},${n},${e});node["shop"~"chemist|pharmacy|drugstore"](${s},${w},${n},${e});way["shop"~"chemist|pharmacy|drugstore"](${s},${w},${n},${e});node["healthcare"](${s},${w},${n},${e});way["healthcare"](${s},${w},${n},${e}););out center 50;`;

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
      // Fallback to targeted Nominatim search around the community bounding box
      const terms =
        category === 'pharmacy'
          ? ['pharmacy', 'chemist']
          : category === 'clinic'
            ? ['clinic', 'health centre', 'hospital']
            : ['hospital', 'clinic', 'pharmacy'];

      for (const term of terms) {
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
                const fCat: CareFacility['category'] = amenity.includes('pharmacy')
                  ? 'pharmacy'
                  : amenity.includes('clinic') || amenity.includes('doctors')
                    ? 'clinic'
                    : 'hospital';

                externalListings.push({
                  id: `osm-${item.osm_type || 'node'}-${item.osm_id || Math.round(latNum * 10000)}`,
                  name,
                  category: fCat,
                  address: addr,
                  city: communityQuery || lgaQuery || stateQuery || 'Nigeria',
                  community: communityQuery || undefined,
                  lga: lgaQuery || undefined,
                  state: stateQuery || item.address?.state || 'Nigeria',
                  lat: latNum,
                  lng: lonNum,
                  distanceKm: calculateHaversineKm(centerLat, centerLng, latNum, lonNum),
                  rating: 4.2,
                  reviewsCount: 3,
                  openStatus: hours.includes('24/7') ? 'Open 24 Hours' : 'Hours not listed',
                  hours,
                  phone,
                  website: item.extratags?.website,
                  services: [fCat, 'OpenStreetMap Healthcare Point'],
                  acceptsWalkIns: true,
                  verified: false,
                  badgeType: 'external-map',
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
        const shopTag = (tags as Record<string, string | undefined>).shop || '';
        const name = tags.name || tags.amenity || shopTag || 'Healthcare Facility';
        const amenity = (tags.amenity || tags.healthcare || shopTag || 'hospital').toLowerCase();
        const fCat: CareFacility['category'] =
          amenity.includes('pharmacy') || amenity.includes('chemist') || amenity.includes('drugstore')
            ? 'pharmacy'
            : amenity.includes('laboratory') || amenity.includes('diagnostic') || amenity.includes('medical_lab')
              ? 'lab'
              : amenity.includes('clinic') || amenity.includes('doctors')
                ? 'clinic'
                : 'hospital';
        const phone = tags.phone || tags.contact_phone || tags['contact:phone'] || 'Contact via directory';
        const hours = tags.opening_hours || 'Hours not listed on OpenStreetMap';
        const addr = tags['addr:street'] || tags.addr_street || `${lgaQuery ? `${lgaQuery}, ` : ''}${stateQuery || 'Nigeria'}`;

        externalListings.push({
          id: `osm-node-${el.id}`,
          name,
          category: fCat,
          address: addr,
          city: tags['addr:city'] || communityQuery || lgaQuery || stateQuery || 'Nigeria',
          community: communityQuery || undefined,
          lga: lgaQuery || undefined,
          state: stateQuery || 'Nigeria',
          lat: latVal,
          lng: lonVal,
          distanceKm: calculateHaversineKm(centerLat, centerLng, latVal, lonVal),
          rating: 4.3,
          reviewsCount: 4,
          openStatus: hours.includes('24/7') ? 'Open 24 Hours' : 'Hours not listed',
          hours,
          phone,
          website: tags.website,
          services: [fCat, 'OpenStreetMap Healthcare Point'],
          acceptsWalkIns: true,
          verified: false,
          badgeType: 'external-map',
          source: 'openstreetmap',
        });
      }
    }
  }

  // 4. Strict Result Prioritization (Part 3 Requirement):
  // Group 1: Verified Vitecare partners in selected community
  // Group 2: Verified partners in nearby communities in selected LGA
  // Group 3: Verified partners elsewhere in selected state
  // Group 4: Relevant real external Google Places or OpenStreetMap healthcare listings around selected location
  const group1CommunityPartners: CareFacility[] = [];
  const group2LgaPartners: CareFacility[] = [];
  const group3StatePartners: CareFacility[] = [];
  const group4PendingOrOtherDirectory: CareFacility[] = [];

  const normCommunity = communityQuery.toLowerCase();
  const normLga = lgaQuery.toLowerCase();
  const normState = stateQuery.toLowerCase();

  for (const fac of mappedDirectoryFacilities) {
    if (fac.verified && fac.badgeType === 'vitecare-verified') {
      const facComm = (fac.community || '').toLowerCase();
      const facLga = (fac.lga || '').toLowerCase();
      const facState = (fac.state || '').toLowerCase();

      if (normCommunity && facComm === normCommunity) {
        group1CommunityPartners.push(fac);
      } else if (normLga && facLga === normLga) {
        group2LgaPartners.push(fac);
      } else if (normState && facState === normState) {
        group3StatePartners.push(fac);
      } else {
        group3StatePartners.push(fac);
      }
    } else {
      group4PendingOrOtherDirectory.push(fac);
    }
  }

  // Deduplicate external listings against directory facilities by name proximity and coordinates
  const seenIds = new Set<string>();
  const isDuplicate = (candidate: CareFacility) => {
    if (seenIds.has(candidate.id)) return true;
    for (const id of seenIds) {
      // Name similarity match
      const existing =
        mappedDirectoryFacilities.find((f) => f.id === id) ||
        externalListings.find((f) => f.id === id);
      if (existing) {
        const distKm = calculateHaversineKm(existing.lat, existing.lng, candidate.lat, candidate.lng);
        if (distKm < 0.3 && existing.name.toLowerCase().includes(candidate.name.toLowerCase().slice(0, 8))) {
          return true;
        }
      }
    }
    return false;
  };

  const prioritizedList: CareFacility[] = [];

  // Sort each tier by distance from user's active search center
  const sortByDistance = (a: CareFacility, b: CareFacility) => a.distanceKm - b.distanceKm;

  group1CommunityPartners.sort(sortByDistance);
  group2LgaPartners.sort(sortByDistance);
  group3StatePartners.sort(sortByDistance);
  group4PendingOrOtherDirectory.sort(sortByDistance);
  externalListings.sort(sortByDistance);

  for (const fac of group1CommunityPartners) {
    if (!isDuplicate(fac)) {
      seenIds.add(fac.id);
      prioritizedList.push(fac);
    }
  }

  for (const fac of group2LgaPartners) {
    if (!isDuplicate(fac)) {
      seenIds.add(fac.id);
      prioritizedList.push(fac);
    }
  }

  // Add external nearby facilities before distant state partners if user is in an LGA/community
  for (const fac of externalListings) {
    if (!isDuplicate(fac)) {
      seenIds.add(fac.id);
      prioritizedList.push(fac);
    }
  }

  for (const fac of group3StatePartners) {
    if (!isDuplicate(fac)) {
      seenIds.add(fac.id);
      prioritizedList.push(fac);
    }
  }

  for (const fac of group4PendingOrOtherDirectory) {
    if (!isDuplicate(fac)) {
      seenIds.add(fac.id);
      prioritizedList.push(fac);
    }
  }

  if (hasGps) {
    prioritizedList.sort(sortByDistance);
  }

  const verifiedCount = prioritizedList.filter((f) => f.badgeType === 'vitecare-verified').length;
  const externalCount = prioritizedList.filter((f) => f.badgeType === 'external-map').length;

  let overallSource: 'vitecare-partner' | 'google-places' | 'openstreetmap' | 'hybrid' = 'vitecare-partner';
  if (verifiedCount > 0 && externalCount > 0) {
    overallSource = 'hybrid';
  } else if (externalCount > 0) {
    overallSource = externalListings[0]?.source === 'google-places' ? 'google-places' : 'openstreetmap';
  }

  return {
    facilities: prioritizedList,
    source: overallSource,
    counts: {
      verifiedPartners: verifiedCount,
      externalListings: externalCount,
      total: prioritizedList.length,
    },
  };
}
