import { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  Map,
  AdvancedMarker,
  Pin,
} from '@vis.gl/react-google-maps';
import L from 'leaflet';
import {
  AlertTriangle,
  Clock,
  FlaskConical,
  Globe,
  Hospital,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Pill,
  Search,
  Star,
  Stethoscope,
  X,
} from 'lucide-react';
import type { CareFacility, FacilityCategory } from '../types/vitecare';
import { CARE_FACILITIES } from '../data/seedData';
import {
  NIGERIA_CENTER,
  getLgasForState,
  getNigeriaLocationViewport,
  getNigeriaStateByName,
  isValidLgaForState,
} from '../data/nigeriaLocations';
import { filterCareFacilities } from '../utils/healthLogic';
import {
  NigeriaLocationFields,
  type NigeriaLocationValue,
} from './NigeriaLocationFields';
import { vitecareApi } from '../services/apiClient';
import {
  openNativeAppSettings,
  openNativeLocationSettings,
  requestDeviceLocation,
} from '../services/nativeDevice';

const GUEST_LOCATION_STORAGE_KEY = 'vitecare_saved_location_v1';

interface NearbyCareScreenProps {
  isAuthenticated: boolean;
  locationConsentEnabled: boolean;
  savedLocation?: NigeriaLocationValue;
  onSaveLocation?: (next: NigeriaLocationValue) => Promise<{ ok: boolean; error?: string }>;
}

function isDialablePhone(raw?: string): boolean {
  if (!raw) return false;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7;
}

function readGuestSavedLocation(): NigeriaLocationValue {
  try {
    if (typeof window === 'undefined') return { state: '', lga: '', community: '' };
    const raw = window.localStorage.getItem(GUEST_LOCATION_STORAGE_KEY);
    if (!raw) return { state: '', lga: '', community: '' };
    const parsed = JSON.parse(raw) as Partial<NigeriaLocationValue>;
    const st = typeof parsed.state === 'string' ? getNigeriaStateByName(parsed.state)?.name || '' : '';
    const lga =
      st && typeof parsed.lga === 'string' && isValidLgaForState(st, parsed.lga)
        ? parsed.lga.trim()
        : '';
    const community =
      st && lga && typeof parsed.community === 'string'
        ? parsed.community.trim().slice(0, 100)
        : '';
    return { state: st, lga, community };
  } catch {
    return { state: '', lga: '', community: '' };
  }
}

function writeGuestSavedLocation(loc: NigeriaLocationValue): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(GUEST_LOCATION_STORAGE_KEY, JSON.stringify(loc));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const CATEGORY_TABS: Array<{
  id: FacilityCategory;
  label: string;
  icon: typeof Hospital;
}> = [
  { id: 'all', label: 'All Facilities', icon: MapPin },
  { id: 'hospital', label: 'Hospitals', icon: Hospital },
  { id: 'clinic', label: 'Clinics', icon: Stethoscope },
  { id: 'pharmacy', label: 'Pharmacies / Chemists', icon: Pill },
  { id: 'lab', label: 'Diagnostic Labs', icon: FlaskConical },
];

export function NearbyCareScreen({
  isAuthenticated,
  locationConsentEnabled,
  savedLocation,
  onSaveLocation,
}: NearbyCareScreenProps) {
  const initialLocation = useMemo<NigeriaLocationValue>(() => {
    if (savedLocation && savedLocation.state) {
      return {
        state: savedLocation.state,
        lga: savedLocation.lga || '',
        community: savedLocation.community || '',
      };
    }
    return readGuestSavedLocation();
  }, [savedLocation?.state, savedLocation?.lga, savedLocation?.community]);

  const [category, setCategory] = useState<FacilityCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedState, setSelectedState] = useState<string>(
    initialLocation.state || 'All States'
  );
  const [selectedLga, setSelectedLga] = useState<string>(
    initialLocation.state && initialLocation.lga ? initialLocation.lga : 'All LGAs'
  );
  const [selectedCommunity, setSelectedCommunity] = useState<string>(
    initialLocation.state && initialLocation.lga ? initialLocation.community : ''
  );
  const [sortBy, setSortBy] = useState<'distance' | 'rating'>('distance');
  const [viewMode, setViewMode] = useState<'split' | 'map' | 'list'>('split');
  const [mapProvider, setMapProvider] = useState<'osm' | 'google'>('osm');
  const [walkInOnly, setWalkInOnly] = useState(false);

  const [facilities, setFacilities] = useState<CareFacility[]>(CARE_FACILITIES);
  const [loadingCare, setLoadingCare] = useState(false);
  const [selectedFacility, setSelectedFacility] = useState<CareFacility>(CARE_FACILITIES[0]);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [mapViewport, setMapViewport] = useState<{ lat: number; lng: number; zoom: number }>(() => {
    const vp = getNigeriaLocationViewport(
      initialLocation.state || 'All States',
      initialLocation.lga || 'All LGAs'
    );
    return { lat: vp.lat, lng: vp.lng, zoom: vp.zoom };
  });
  const [statusMessage, setStatusMessage] = useState(() => {
    if (initialLocation.state) {
      const label = [initialLocation.community, initialLocation.lga, initialLocation.state]
        .filter(Boolean)
        .join(', ');
      return `Restored your saved location: ${label}.`;
    }
    return 'Browse verified hospitals, clinics, pharmacies, and diagnostic labs across all 36 states, FCT, and 774 LGAs in Nigeria.';
  });
  const [locationSaveNote, setLocationSaveNote] = useState('');
  const [locationSaveError, setLocationSaveError] = useState('');
  const [locating, setLocating] = useState(false);
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);
  const [locationRecoveryAction, setLocationRecoveryAction] = useState<'none' | 'app_settings' | 'location_settings'>('none');

  const googleApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

  const osmMapContainerRef = useRef<HTMLDivElement>(null);
  const osmMapInstanceRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.Marker[]>([]);

  // Restore saved profile location whenever the authenticated user updates it (e.g. from Profile & Settings or sign-in)
  useEffect(() => {
    const st = savedLocation?.state || '';
    const lga = st ? savedLocation?.lga || '' : '';
    const comm = st && lga ? savedLocation?.community || '' : '';
    if (!st) return;
    setSelectedState(st);
    setSelectedLga(lga || 'All LGAs');
    setSelectedCommunity(comm);
    const vp = getNigeriaLocationViewport(st, lga || 'All LGAs');
    setMapViewport({ lat: vp.lat, lng: vp.lng, zoom: vp.zoom });
  }, [savedLocation?.state, savedLocation?.lga, savedLocation?.community]);

  useEffect(() => {
    let active = true;
    setLoadingCare(true);
    vitecareApi
      .getNearbyCare({
        state: selectedState,
        lga: selectedLga,
        community: selectedCommunity || undefined,
        category,
        q: searchQuery.trim() || undefined,
        ...(userCoords ? { lat: userCoords.lat, lng: userCoords.lng } : {}),
      })
      .then((res: any) => {
        if (!active) return;
        setLoadingCare(false);
        if (res.ok && Array.isArray(res.data.facilities)) {
          setFacilities(res.data.facilities);
          setStatusMessage(res.data.message);
          if (res.data.facilities[0]) {
            setSelectedFacility(res.data.facilities[0]);
          }
        } else {
          const errText = res.error || 'Could not reach the nearby care search service. Please retry or adjust your filters.';
          setStatusMessage(errText);
        }
      })
      .catch(() => {
        if (active) {
          setLoadingCare(false);
          setStatusMessage('Unable to fetch nearby healthcare facilities right now. Please check your connection and try again.');
        }
      });

    return () => {
      active = false;
    };
  }, [selectedState, selectedLga, selectedCommunity, category, searchQuery, userCoords]);

  const referenceCoords = useMemo(() => {
    if (userCoords) return userCoords;
    if (selectedState !== 'All States') {
      const vp = getNigeriaLocationViewport(selectedState, selectedLga);
      return { lat: vp.lat, lng: vp.lng };
    }
    return null;
  }, [userCoords, selectedState, selectedLga]);

  const filtered = useMemo(() => {
    const items = filterCareFacilities(facilities, category, searchQuery, walkInOnly, {
      state: selectedState,
      lga: selectedLga,
      referenceCoords,
    });
    if (sortBy === 'rating') {
      return [...items].sort((a, b) => b.rating - a.rating);
    }
    return items;
  }, [facilities, category, searchQuery, walkInOnly, selectedState, selectedLga, referenceCoords, sortBy]);

  const activeFacility =
    filtered.find((f) => f.id === selectedFacility.id) || filtered[0] || null;

  const persistLocation = async (loc: NigeriaLocationValue) => {
    setLocationSaveError('');
    setLocationSaveNote('');
    writeGuestSavedLocation(loc);
    if (isAuthenticated && onSaveLocation) {
      const res = await onSaveLocation(loc);
      if (res.ok) {
        setLocationSaveNote(
          loc.state
            ? `Saved to your account: ${[loc.community, loc.lga, loc.state].filter(Boolean).join(', ')}`
            : 'Saved location cleared.'
        );
      } else {
        setLocationSaveError(res.error || 'Unable to save location to your profile.');
      }
    } else {
      setLocationSaveNote(
        loc.state
          ? `Remembered on this device: ${[loc.community, loc.lga, loc.state].filter(Boolean).join(', ')}`
          : ''
      );
    }
  };

  const handleLocationHierarchyChange = (
    next: NigeriaLocationValue,
    reason: 'state' | 'lga' | 'community'
  ) => {
    const nextStateVal = next.state || 'All States';
    const nextLgaVal = next.state && next.lga ? next.lga : 'All LGAs';
    const nextCommVal = next.state && next.lga ? next.community : '';

    setSelectedState(nextStateVal);
    setSelectedLga(nextLgaVal);
    setSelectedCommunity(nextCommVal);
    setUserCoords(null);

    const vp = getNigeriaLocationViewport(nextStateVal, nextLgaVal);
    setMapViewport({ lat: vp.lat, lng: vp.lng, zoom: vp.zoom });

    if (reason === 'state') {
      if (!next.state) {
        setStatusMessage('Showing curated healthcare directory across Nigeria (all 36 states & FCT).');
      } else {
        const lgasCount = getLgasForState(next.state).length;
        setStatusMessage(
          `Focused on ${next.state} (${lgasCount} LGAs / Area Councils). LGA and community were cleared — select an LGA next.`
        );
      }
    } else if (reason === 'lga') {
      if (!next.lga) {
        setStatusMessage(`Viewing all care facilities in ${next.state}. Community cleared.`);
      } else {
        setStatusMessage(
          `Map centered on ${next.lga}, ${next.state}. Select or enter your community below.`
        );
      }
    } else if (nextCommVal) {
      setStatusMessage(
        `Location set to ${nextCommVal}, ${next.lga}, ${next.state}.`
      );
    }

    void persistLocation({
      state: next.state,
      lga: next.state ? next.lga : '',
      community: next.state && next.lga ? next.community : '',
    });
  };

  const handleStateChange = (nextState: string) => {
    handleLocationHierarchyChange(
      { state: nextState === 'All States' ? '' : nextState, lga: '', community: '' },
      'state'
    );
  };

  const handleLgaChange = (nextLga: string) => {
    handleLocationHierarchyChange(
      {
        state: selectedState === 'All States' ? '' : selectedState,
        lga: nextLga === 'All LGAs' ? '' : nextLga,
        community: '',
      },
      'lga'
    );
  };

  // Initialize & sync Leaflet OpenStreetMap
  useEffect(() => {
    if (
      mapProvider === 'osm' &&
      (viewMode === 'split' || viewMode === 'map') &&
      osmMapContainerRef.current
    ) {
      if (!osmMapInstanceRef.current) {
        const map = L.map(osmMapContainerRef.current, {
          center: [mapViewport.lat, mapViewport.lng],
          zoom: mapViewport.zoom,
          zoomControl: true,
        });

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);

        osmMapInstanceRef.current = map;
      } else {
        osmMapInstanceRef.current.setView([mapViewport.lat, mapViewport.lng], mapViewport.zoom);
      }
    }

    return () => {
      if (mapProvider === 'osm' && osmMapInstanceRef.current && viewMode === 'list') {
        osmMapInstanceRef.current.remove();
        osmMapInstanceRef.current = null;
      }
    };
  }, [mapProvider, viewMode, mapViewport]);

  // Clean up map on unmount
  useEffect(() => {
    return () => {
      if (osmMapInstanceRef.current) {
        osmMapInstanceRef.current.remove();
        osmMapInstanceRef.current = null;
      }
    };
  }, []);

  // Update Leaflet markers when filtered facilities or active selection change
  useEffect(() => {
    if (mapProvider === 'osm' && osmMapInstanceRef.current) {
      const map = osmMapInstanceRef.current;

      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];

      filtered.forEach((fac) => {
        const isSelected = activeFacility?.id === fac.id;
        const customIcon = L.divIcon({
          className: 'custom-leaflet-pin',
          html: `<div style="background-color: ${isSelected ? '#C44736' : '#2A1F1D'}; color: white; width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: bold; border: 2px solid white; box-shadow: 0 2px 6px rgba(0,0,0,0.3); font-size: 13px;">+</div>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        });

        const marker = L.marker([fac.lat, fac.lng], { icon: customIcon }).addTo(map);
        marker.bindPopup(
          `<b>${fac.name}</b><br/>${fac.address}${fac.lga ? `, ${fac.lga}` : ''}, ${fac.state}<br/>Rating: ${fac.rating.toFixed(1)} (${fac.reviewsCount} reviews)`
        );
        marker.on('click', () => {
          setSelectedFacility(fac);
        });

        markersRef.current.push(marker);
      });
    }
  }, [mapProvider, filtered, activeFacility]);

  const handleUseCurrentLocation = async () => {
    setShowLocationPrompt(false);
    setLocationRecoveryAction('none');

    if (!isAuthenticated) {
      setStatusMessage('Please sign in to enable precise location-aware healthcare discovery.');
      return;
    }
    if (!locationConsentEnabled) {
      setStatusMessage(
        'Location consent is disabled. Enable "Approximate Location for Nearby Care" in Profile & Settings first.'
      );
      return;
    }

    setLocating(true);
    setStatusMessage('Requesting your device GPS location...');
    const result = await requestDeviceLocation(15_000);
    setLocating(false);

    if (!result.ok) {
      setStatusMessage(result.message);
      if (result.canOpenAppSettings) {
        setLocationRecoveryAction('app_settings');
      } else if (result.canOpenLocationSettings) {
        setLocationRecoveryAction('location_settings');
      }
      return;
    }

    setLocationRecoveryAction('none');
    const userLat = result.lat;
    const userLng = result.lng;
    setUserCoords({ lat: userLat, lng: userLng });
    setSelectedState('All States');
    setSelectedLga('All LGAs');
    setSelectedCommunity('');
    setMapViewport({ lat: userLat, lng: userLng, zoom: 13 });
    setStatusMessage(
      `Using your device GPS (${userLat.toFixed(4)}, ${userLng.toFixed(4)}). Searching real nearby hospitals, clinics, pharmacies, chemists, and labs sorted by distance.`
    );
  };

  const stateFacilitiesCount = useMemo(() => {
    if (selectedState === 'All States') return facilities.length;
    return filterCareFacilities(facilities, 'all', '', false, { state: selectedState }).length;
  }, [facilities, selectedState]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-white rounded-3xl p-5 sm:p-6 border border-[#EFE1DA] shadow-sm">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-wider text-[#C44736] mb-1">
            Nigeria Healthcare Directory · 36 States, FCT &amp; 774 LGAs
          </p>
          <h1 className="text-[24px] sm:text-[30px] font-bold text-[#2A1F1D]">
            Discover Care &amp; Facilities
          </h1>
          <p className="text-[15px] text-[#5C4B47] mt-1 max-w-2xl">
            Search verified hospitals, clinics, pharmacies, and diagnostic laboratories by Nigerian state and local government area.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <button
            type="button"
            disabled={locating}
            onClick={() => setShowLocationPrompt(true)}
            className="min-h-[44px] px-4 rounded-xl bg-[#C44736] hover:bg-[#B03A2B] disabled:opacity-60 text-white text-[14px] font-semibold inline-flex items-center gap-2 shadow-sm transition-colors"
          >
            <LocateFixed className="w-4 h-4" aria-hidden="true" />
            <span>{locating ? 'Locating…' : 'Use My Location'}</span>
          </button>

          {/* Map Provider Toggle */}
          <div className="flex items-center bg-[#FFF9F6] rounded-xl p-1 border border-[#EFE1DA]">
            <button
              type="button"
              onClick={() => setMapProvider('osm')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-[13px] font-semibold transition-colors ${
                mapProvider === 'osm'
                  ? 'bg-[#C44736] text-white shadow-sm'
                  : 'text-[#5C4B47] hover:text-[#2A1F1D]'
              }`}
            >
              OpenStreetMap
            </button>
            <button
              type="button"
              onClick={() => setMapProvider('google')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-[13px] font-semibold transition-colors ${
                mapProvider === 'google'
                  ? 'bg-[#C44736] text-white shadow-sm'
                  : 'text-[#5C4B47] hover:text-[#2A1F1D]'
              }`}
            >
              Google Maps
            </button>
          </div>

          <div className="flex items-center bg-[#FFF9F6] rounded-xl p-1 border border-[#EFE1DA]">
            {(['split', 'map', 'list'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-[13px] font-medium capitalize transition-colors ${
                  viewMode === mode
                    ? 'bg-[#C44736] text-white shadow-sm'
                    : 'text-[#5C4B47] hover:text-[#2A1F1D]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Status & Safety Notice */}
      <div className="space-y-3">
        <div className="rounded-2xl bg-[#F7EEDC] border border-[#EFE1DA] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <MapPin className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" />
            <p className="text-[14px] text-[#5C4B47] font-medium">
              {statusMessage}
            </p>
          </div>
          {locationRecoveryAction === 'app_settings' && (
            <button
              type="button"
              onClick={() => openNativeAppSettings()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold shrink-0"
            >
              Open App Settings
            </button>
          )}
          {locationRecoveryAction === 'location_settings' && (
            <button
              type="button"
              onClick={() => openNativeLocationSettings()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[13px] font-semibold shrink-0"
            >
              Enable GPS Settings
            </button>
          )}
        </div>

        <div className="rounded-2xl bg-[#FBE8E8] border border-[#F5C6CB] px-4 py-3 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" />
          <div className="text-[13px] sm:text-[14px] text-[#78281F]">
            <strong className="font-semibold">Medical Emergency Notice:</strong> Discover Care does not guarantee real-time bed capacity or clinician availability. For acute emergencies such as chest pain, severe bleeding, or breathing difficulty, contact emergency services or go to the nearest emergency hospital immediately.
          </div>
        </div>
      </div>

      {/* Location Permission Modal */}
      {showLocationPrompt && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFF9F6] rounded-3xl border border-[#EFE1DA] max-w-md w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#FBE8E8] flex items-center justify-center text-[#C44736]">
                  <LocateFixed className="w-6 h-6" />
                </div>
                <h3 className="text-[20px] font-bold text-[#2A1F1D]">Location Access</h3>
              </div>
              <button
                type="button"
                aria-label="Close location modal"
                onClick={() => setShowLocationPrompt(false)}
                className="w-9 h-9 rounded-full bg-[#FCE9D9] hover:bg-[#F7DEC8] flex items-center justify-center text-[#2A1F1D]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-[15px] text-[#5C4B47] leading-relaxed">
              Vitecare uses your approximate device location only to calculate distances to verified clinics and center the map. We never track background movements.
            </p>

            <div className="space-y-3 pt-2">
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                className="w-full min-h-[48px] rounded-xl bg-[#C44736] hover:bg-[#B03A2B] text-white font-semibold text-[15px] flex items-center justify-center gap-2 shadow-sm"
              >
                <LocateFixed className="w-5 h-5" />
                <span>Use My Current Location</span>
              </button>

              <button
                type="button"
                onClick={() => setShowLocationPrompt(false)}
                className="w-full min-h-[48px] rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] font-semibold text-[15px] flex items-center justify-center gap-2"
              >
                <span>Choose State &amp; LGA Manually</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Search & Hierarchical Nigerian State -> LGA -> Community Controls */}
      <div className="rounded-3xl bg-white border border-[#EFE1DA] p-4 sm:p-5 shadow-sm space-y-4">
        <NigeriaLocationFields
          value={{
            state: selectedState === 'All States' ? '' : selectedState,
            lga: selectedLga === 'All LGAs' ? '' : selectedLga,
            community: selectedCommunity,
          }}
          onChange={handleLocationHierarchyChange}
          includeAllStatesOption
          includeAllLgasOption
        />

        {(locationSaveNote || locationSaveError) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            {locationSaveError ? (
              <p role="alert" className="font-medium text-[#8E2416]">
                {locationSaveError}
              </p>
            ) : (
              <p className="font-medium text-[#5C4B47]">{locationSaveNote}</p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
          <div className="sm:col-span-9">
            <label
              htmlFor="facility-search"
              className="block text-[12px] font-semibold uppercase tracking-wide text-[#6E5C58] mb-1"
            >
              Search Directory
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-[#7D6B67] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="facility-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Hospital name, service (e.g. Maternity, CBC), or street..."
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#FFF9F6] border border-[#E5D5CD] text-[15px] text-[#2A1F1D] focus:outline-none focus:ring-2 focus:ring-[#C44736]"
              />
            </div>
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="sort-select"
              className="block text-[12px] font-semibold uppercase tracking-wide text-[#6E5C58] mb-1"
            >
              Sort By
            </label>
            <select
              id="sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'distance' | 'rating')}
              className="w-full min-h-[46px] px-3 rounded-xl bg-[#FFF9F6] border border-[#E5D5CD] text-[14px] font-semibold text-[#2A1F1D]"
            >
              <option value="distance">Nearest</option>
              <option value="rating">Top Rated</option>
            </select>
          </div>
        </div>

        {/* Category Tabs & Walk-in filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F2E5DE]">
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORY_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`min-h-[40px] px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-2 transition-all ${
                    isActive
                      ? 'bg-[#C44736] text-white shadow-sm'
                      : 'bg-[#FFF9F6] text-[#5C4B47] hover:bg-[#FCE9D9] border border-[#EFE1DA]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={walkInOnly}
            onClick={() => setWalkInOnly((v) => !v)}
            className={`min-h-[40px] px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-2 transition-all ${
              walkInOnly
                ? 'bg-[#C44736] text-white'
                : 'bg-[#FCE9D9] text-[#2A1F1D] hover:bg-[#F7DEC8]'
            }`}
          >
            <span>Walk-ins Welcome</span>
          </button>
        </div>
      </div>

      {/* Main Content: Map & Facility List */}
      <div className={`grid grid-cols-1 gap-6 ${viewMode === 'split' ? 'lg:grid-cols-12' : ''}`}>
        {/* Map View */}
        {(viewMode === 'split' || viewMode === 'map') && (
          <div
            className={`${viewMode === 'split' ? 'lg:col-span-7' : 'w-full'} rounded-3xl overflow-hidden border border-[#EFE1DA] shadow-sm bg-white relative h-[420px] sm:h-[480px] lg:h-[620px]`}
          >
            {mapProvider === 'osm' ? (
              <div ref={osmMapContainerRef} className="w-full h-full z-10" />
            ) : googleApiKey ? (
              <APIProvider apiKey={googleApiKey}>
                <Map
                  defaultZoom={mapViewport.zoom}
                  center={{ lat: mapViewport.lat, lng: mapViewport.lng }}
                  zoom={mapViewport.zoom}
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  style={{ width: '100%', height: '100%' }}
                >
                  {filtered.map((fac) => (
                    <AdvancedMarker
                      key={fac.id}
                      position={{ lat: fac.lat, lng: fac.lng }}
                      onClick={() => setSelectedFacility(fac)}
                    >
                      <Pin
                        background={activeFacility?.id === fac.id ? '#C44736' : '#2A1F1D'}
                        glyphColor="#FFF9F6"
                        borderColor="#FFF9F6"
                      />
                    </AdvancedMarker>
                  ))}
                </Map>
              </APIProvider>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-[#FFF9F6] text-center">
                <AlertTriangle className="w-10 h-10 text-[#C44736] mb-3" />
                <h3 className="text-[18px] font-bold text-[#2A1F1D]">Google API Key Missing</h3>
                <p className="text-[14px] text-[#5C4B47] mt-1">
                  Switch to OpenStreetMap mode above to explore Nigeria locations without billing keys.
                </p>
              </div>
            )}

            {/* Map Overlay Info — placed at top-left beside Leaflet zoom controls to avoid overlap */}
            <div className="absolute top-3 left-14 right-3 sm:right-auto max-w-[calc(100%-4.5rem)] z-20 bg-white/95 backdrop-blur-xs px-3.5 py-2 rounded-xl shadow-md border border-[#EFE1DA] text-[12px] font-semibold text-[#2A1F1D] tabular-nums truncate">
              {loadingCare ? 'Updating… · ' : ''}
              {filtered.length} {filtered.length === 1 ? 'facility' : 'facilities'} ·{' '}
              {[
                selectedCommunity,
                selectedLga !== 'All LGAs' ? selectedLga : '',
                selectedState !== 'All States' ? selectedState : 'All Nigeria',
              ]
                .filter(Boolean)
                .join(', ')}{' '}
              · {mapProvider === 'osm' ? 'OpenStreetMap' : 'Google Maps'}
            </div>
          </div>
        )}

        {/* List & Detail View */}
        {(viewMode === 'split' || viewMode === 'list') && (
          <div
            className={`${viewMode === 'split' ? 'lg:col-span-5' : 'w-full'} space-y-4 lg:max-h-[620px] lg:overflow-y-auto pr-0.5`}
          >
            {filtered.length === 0 ? (
              <div className="rounded-3xl bg-white border border-[#EFE1DA] p-6 sm:p-8 text-center space-y-4">
                <MapPin className="w-10 h-10 text-[#C44736] mx-auto" />
                <div className="space-y-1.5">
                  <h3 className="text-[18px] font-bold text-[#2A1F1D]">
                    {selectedLga !== 'All LGAs'
                      ? `No verified facilities listed in ${selectedLga}, ${selectedState} yet`
                      : selectedState !== 'All States'
                        ? `No verified facilities listed in ${selectedState} yet`
                        : 'No facilities matched your filters'}
                  </h3>
                  <p className="text-[14px] text-[#5C4B47] leading-relaxed">
                    Vitecare only displays verified directory entries and does not fabricate clinics for unmapped LGAs.
                    {selectedLga !== 'All LGAs' && stateFacilitiesCount > 0
                      ? ` There ${stateFacilitiesCount === 1 ? 'is 1 verified facility' : `are ${stateFacilitiesCount} verified facilities`} elsewhere in ${selectedState}.`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  {selectedLga !== 'All LGAs' && (
                    <button
                      type="button"
                      onClick={() => handleLgaChange('All LGAs')}
                      className="min-h-[42px] px-4 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[13px] font-semibold"
                    >
                      View all in {selectedState}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setCategory('all');
                      setSearchQuery('');
                      setWalkInOnly(false);
                      handleStateChange('All States');
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-[#C44736] hover:bg-[#B03A2B] text-white text-[13px] font-semibold"
                  >
                    Show all verified Nigeria facilities
                  </button>
                </div>
              </div>
            ) : (
              filtered.map((fac) => {
                const isSelected = activeFacility?.id === fac.id;
                return (
                  <div
                    key={fac.id}
                    onClick={() => {
                      setSelectedFacility(fac);
                      setMapViewport({ lat: fac.lat, lng: fac.lng, zoom: 14 });
                      if (mapProvider === 'osm' && osmMapInstanceRef.current) {
                        osmMapInstanceRef.current.setView([fac.lat, fac.lng], 14);
                      }
                    }}
                    className={`rounded-3xl p-5 border transition-all cursor-pointer text-left space-y-3 ${
                      isSelected
                        ? 'bg-[#FFF9F6] border-[#C44736] shadow-md ring-2 ring-[#C44736]/20'
                        : 'bg-white border-[#EFE1DA] hover:border-[#D5C1B6]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="px-2.5 py-0.5 rounded-md bg-[#FCE9D9] text-[#2A1F1D] text-[11px] font-semibold uppercase tracking-wider">
                            {fac.category}
                          </span>
                          {fac.verified && (
                            <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                              Verified Directory
                            </span>
                          )}
                        </div>
                        <h3 className="text-[17px] font-bold text-[#2A1F1D]">{fac.name}</h3>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="flex items-center justify-end gap-1 text-[14px] font-bold text-[#C44736]">
                          <Star className="w-4 h-4 fill-[#C44736]" />
                          <span>{fac.rating.toFixed(1)}</span>
                        </div>
                        <span className="text-[12px] text-[#7D6B67]">({fac.reviewsCount})</span>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-[14px] text-[#5C4B47]">
                      <div className="flex items-start gap-2">
                        <MapPin className="w-4 h-4 text-[#C44736] shrink-0 mt-0.5" />
                        <span>
                          {fac.address} · {fac.lga ? `${fac.lga}, ` : ''}
                          {fac.state}{' '}
                          <span className="tabular-nums font-medium text-[#2A1F1D]">
                            ({fac.distanceKm.toFixed(1)} km)
                          </span>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-[#7D6B67] shrink-0" />
                        <span>{fac.hours}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Phone className="w-4 h-4 text-[#7D6B67] shrink-0" />
                        <span className="font-medium text-[#2A1F1D] tabular-nums">{fac.phone}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {fac.services.slice(0, 4).map((service, idx) => (
                        <span
                          key={idx}
                          className="px-2.5 py-1 rounded-lg bg-[#F7EEDC] text-[#2A1F1D] text-[12px] font-medium"
                        >
                          {service}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-[#F2E5DE]">
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                          `${fac.name} ${fac.address} ${fac.state} Nigeria`
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#C44736] hover:bg-[#B03A2B] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>Directions</span>
                      </a>

                      {isDialablePhone(fac.phone) && (
                        <a
                          href={`tel:${fac.phone.replace(/[^\d+]/g, '')}`}
                          onClick={(e) => e.stopPropagation()}
                          className="min-h-[40px] px-3 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#C44736]" />
                          <span>Call</span>
                        </a>
                      )}

                      {fac.website && (
                        <a
                          href={fac.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="min-h-[40px] px-3 rounded-xl bg-[#F7EEDC] hover:bg-[#EFE1DA] text-[#2A1F1D] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          <span>Web</span>
                        </a>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
