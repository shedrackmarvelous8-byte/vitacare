import { useEffect, useState } from 'react';
import {
  BookOpen,
  Clock,
  FlaskConical,
  Globe,
  Hospital,
  LocateFixed,
  MapPin,
  Phone,
  Pill,
  Search,
  Stethoscope,
} from 'lucide-react';
import type {
  CareFacility,
  FacilityCategory,
  NhsConditionGuide,
  WhoIndicatorItem,
} from '../types/vitecare';
import { CARE_FACILITIES } from '../data/seedData';
import { filterCareFacilities } from '../utils/healthLogic';
import { vitecareApi } from '../services/apiClient';
import {
  openNativeAppSettings,
  openNativeLocationSettings,
  requestDeviceLocation,
} from '../services/nativeDevice';

interface DiscoverCareScreenProps {
  isAuthenticated: boolean;
  locationConsentEnabled: boolean;
}

const CATEGORY_TABS: Array<{
  id: FacilityCategory;
  label: string;
  icon: typeof Hospital;
}> = [
  { id: 'all', label: 'All Nearby', icon: MapPin },
  { id: 'hospital', label: 'Hospitals', icon: Hospital },
  { id: 'clinic', label: 'Clinics', icon: Stethoscope },
  { id: 'pharmacy', label: 'Pharmacies / Chemists', icon: Pill },
  { id: 'lab', label: 'Diagnostic Labs', icon: FlaskConical },
];

export function DiscoverCareScreen({
  isAuthenticated,
  locationConsentEnabled,
}: DiscoverCareScreenProps) {
  const [category, setCategory] = useState<FacilityCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [walkInOnly, setWalkInOnly] = useState(false);
  const [facilities, setFacilities] = useState<CareFacility[]>(CARE_FACILITIES);
  const [selectedFacility, setSelectedFacility] = useState<CareFacility>(CARE_FACILITIES[0]);
  const [statusMessage, setStatusMessage] = useState(
    'Showing Vitecare local care directory. Use Check Live Nearby Care with consent to personalize results.'
  );
  const [locating, setLocating] = useState(false);
  const [locationRecoveryAction, setLocationRecoveryAction] = useState<'none' | 'app_settings' | 'location_settings'>('none');

  // WHO Global Health Observatory indicators
  const [whoTopic, setWhoTopic] = useState('malaria');
  const [whoIndicators, setWhoIndicators] = useState<WhoIndicatorItem[]>([]);
  const [whoLoading, setWhoLoading] = useState(false);
  const [whoError, setWhoError] = useState('');

  // NHS Website Content Condition Reference
  const [nhsSlug, setNhsSlug] = useState('fever-in-adults');
  const [nhsGuide, setNhsGuide] = useState<NhsConditionGuide | null>(null);
  const [nhsMessage, setNhsMessage] = useState('');
  const [nhsLoading, setNhsLoading] = useState(false);

  const loadWhoIndicators = async (topicQuery: string) => {
    setWhoLoading(true);
    setWhoError('');
    const res = await vitecareApi.getWhoIndicators(topicQuery);
    setWhoLoading(false);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setWhoError(errRes.error);
      return;
    }
    setWhoIndicators(res.data.indicators);
  };

  useEffect(() => {
    loadWhoIndicators('malaria');
  }, []);

  const handleNhsLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setNhsLoading(true);
    setNhsMessage('');
    setNhsGuide(null);
    const res = await vitecareApi.getNhsCondition(nhsSlug);
    setNhsLoading(false);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setNhsMessage(errRes.error);
      return;
    }
    setNhsGuide(res.data.guide);
  };

  const handleUseLocation = async () => {
    setLocationRecoveryAction('none');
    if (!isAuthenticated) {
      setStatusMessage('Sign in to request location-aware care lookup.');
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
    const loc = await requestDeviceLocation(15_000);
    if (!loc.ok) {
      setLocating(false);
      setStatusMessage(loc.message);
      if (loc.canOpenAppSettings) setLocationRecoveryAction('app_settings');
      else if (loc.canOpenLocationSettings) setLocationRecoveryAction('location_settings');
      return;
    }

    const res = await vitecareApi.getNearbyCare({
      lat: loc.lat,
      lng: loc.lng,
      category,
    });
    setLocating(false);
    if (!res.ok) {
      const errRes = res as { ok: false; error: string };
      setStatusMessage(errRes.error);
      return;
    }
    if (Array.isArray(res.data.facilities)) {
      setFacilities(res.data.facilities);
      if (res.data.facilities[0]) setSelectedFacility(res.data.facilities[0]);
    }
    setStatusMessage(res.data.message);
    if (res.data.whoIndicators.length > 0) {
      setWhoIndicators(res.data.whoIndicators);
    }
  };

  const filtered = filterCareFacilities(facilities, category, searchQuery, walkInOnly);
  const activeFacility =
    filtered.find((f) => f.id === selectedFacility.id) || filtered[0] || selectedFacility;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] sm:text-[28px] font-bold text-[#2A1F1D]">
            Discover Care &amp; Public Health
          </h1>
          <p className="text-[16px] text-[#5C4B47]">
            Locate hospitals, walk-in clinics, pharmacies, diagnostic labs, WHO health benchmarks, and NHS guidance.
          </p>
        </div>

        <button
          type="button"
          disabled={locating}
          onClick={handleUseLocation}
          className="min-h-[44px] px-4 rounded-xl bg-[#FCE9D9] hover:bg-[#F7DEC8] text-[#2A1F1D] text-[15px] font-semibold inline-flex items-center gap-2"
        >
          <LocateFixed className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
          <span>{locating ? 'Locating…' : 'Check Live Nearby Care'}</span>
        </button>
      </div>

      <div className="rounded-2xl bg-[#F7EEDC] border border-[#EFE1DA] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <p className="text-[14px] text-[#5C4B47]">{statusMessage}</p>
        {locationRecoveryAction === 'app_settings' && (
          <button
            type="button"
            onClick={() => openNativeAppSettings()}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] text-white text-[13px] font-semibold shrink-0"
          >
            Open App Settings
          </button>
        )}
        {locationRecoveryAction === 'location_settings' && (
          <button
            type="button"
            onClick={() => openNativeLocationSettings()}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#C44736] text-white text-[13px] font-semibold shrink-0"
          >
            Enable GPS Settings
          </button>
        )}
      </div>

      <div className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-5 h-5 text-[#7D6B67] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <label htmlFor="care-search" className="sr-only">
              Search hospitals, clinics, pharmacies, labs, or services
            </label>
            <input
              id="care-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by facility name, street, or service (e.g. CBC, Emergency)..."
              className="w-full min-h-[46px] pl-11 pr-4 rounded-xl bg-white border border-[#E5D5CD] text-[16px]"
            />
          </div>

          <button
            type="button"
            aria-pressed={walkInOnly}
            onClick={() => setWalkInOnly((v) => !v)}
            className={`min-h-[46px] px-4 rounded-xl text-[15px] font-semibold whitespace-nowrap ${
              walkInOnly
                ? 'bg-[#C44736] text-white'
                : 'bg-[#FCE9D9] text-[#2A1F1D] hover:bg-[#F7DEC8]'
            }`}
          >
            {walkInOnly ? 'Walk-Ins Only ✓' : 'Walk-Ins Available'}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {CATEGORY_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(tab.id)}
                className={`min-h-[42px] px-4 rounded-xl text-[14px] font-semibold inline-flex items-center gap-2 whitespace-nowrap ${
                  active
                    ? 'bg-[#C44736] text-white'
                    : 'bg-[#F7EEDC] text-[#2A1F1D] hover:bg-[#EFE2C8]'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-3">
          {filtered.length === 0 ? (
            <div className="rounded-3xl bg-[#FCE9D9]/55 border border-[#EFE1DA] p-6 text-center space-y-2">
              <p className="text-[18px] font-bold text-[#2A1F1D]">No matching facilities found</p>
              <p className="text-[15px] text-[#5C4B47]">
                Try clearing your search filter or switching back to All Nearby.
              </p>
            </div>
          ) : (
            filtered.map((facility) => {
              const isSelected = activeFacility.id === facility.id;
              return (
                <button
                  key={facility.id}
                  type="button"
                  onClick={() => setSelectedFacility(facility)}
                  className={`w-full text-left rounded-3xl p-5 border space-y-2 ${
                    isSelected
                      ? 'bg-[#FCE9D9]/65 border-[#C44736]'
                      : 'bg-[#FFF9F6] border-[#EFE1DA] hover:bg-[#FCE9D9]/35'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[14px] font-medium text-[#C44736] capitalize">
                        {facility.category === 'lab' ? 'Diagnostic Laboratory' : facility.category} ·{' '}
                        {facility.openStatus}
                      </p>
                      <h2 className="text-[18px] font-bold text-[#2A1F1D] mt-0.5">
                        {facility.name}
                      </h2>
                    </div>
                    <span className="text-[15px] font-bold text-[#2A1F1D] tabular-nums shrink-0">
                      {facility.distanceKm.toFixed(1)} km
                    </span>
                  </div>
                  <p className="text-[15px] text-[#5C4B47]">{facility.address}</p>
                  <p className="text-[14px] text-[#7D6B67]">
                    {facility.hours} · {facility.acceptsWalkIns ? 'Walk-ins welcome' : 'Appointment required'}
                  </p>
                </button>
              );
            })
          )}
        </div>

        <aside
          aria-label="Selected facility details"
          className="lg:col-span-5 rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-5"
        >
          <div>
            <p className="text-[14px] font-semibold text-[#C44736] uppercase tracking-wide">
              {activeFacility.category === 'lab'
                ? 'Diagnostic Laboratory'
                : activeFacility.category}
            </p>
            <h2 className="text-[22px] font-bold text-[#2A1F1D] mt-1">
              {activeFacility.name}
            </h2>
            <p className="text-[15px] text-[#5C4B47] mt-1">{activeFacility.openStatus}</p>
          </div>

          <div className="space-y-3 text-[15px] text-[#2A1F1D]">
            <div className="flex items-start gap-3">
              <MapPin className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {activeFacility.address} ({activeFacility.distanceKm.toFixed(1)} km away)
              </span>
            </div>
            <div className="flex items-start gap-3">
              <Clock className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{activeFacility.hours}</span>
            </div>
            <div className="flex items-start gap-3">
              <Phone className="w-5 h-5 text-[#C44736] shrink-0 mt-0.5" aria-hidden="true" />
              <span className="tabular-nums">{activeFacility.phone}</span>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-[16px] font-bold text-[#2A1F1D]">Available Services</h3>
            <ul className="list-disc pl-5 space-y-1 text-[15px] text-[#5C4B47]">
              {activeFacility.services.map((srv) => (
                <li key={srv}>{srv}</li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl bg-[#FBE8E8]/70 p-4 space-y-1.5">
            <p className="text-[14px] font-semibold text-[#8E2416]">
              Direct Contact &amp; Directions
            </p>
            <p className="text-[14px] text-[#5C4B47]">
              Call <strong className="text-[#2A1F1D] tabular-nums">{activeFacility.phone}</strong> directly to confirm same-day clinician availability.
            </p>
          </div>
        </aside>
      </div>

      {/* Approved Medical Knowledge Sources: WHO & NHS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-3xl bg-[#FFF9F6] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">
              WHO Global Health Observatory
            </h2>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadWhoIndicators(whoTopic);
            }}
            className="flex gap-2"
          >
            <label htmlFor="who-topic" className="sr-only">
              Search WHO health indicators
            </label>
            <input
              id="who-topic"
              type="text"
              value={whoTopic}
              onChange={(e) => setWhoTopic(e.target.value)}
              placeholder="Topic e.g. malaria, maternal, anemia..."
              className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
            />
            <button
              type="submit"
              disabled={whoLoading}
              className="min-h-[42px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold"
            >
              {whoLoading ? 'Loading…' : 'Search WHO'}
            </button>
          </form>

          {whoError && <p className="text-[14px] text-[#B33524]">{whoError}</p>}

          <div className="divide-y divide-[#EFE1DA] text-[14px]">
            {whoIndicators.slice(0, 4).map((ind) => (
              <div key={ind.code} className="py-2.5">
                <p className="font-semibold text-[#2A1F1D]">{ind.name}</p>
                <p className="text-[#7D6B67]">Code: {ind.code}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-3xl bg-[#F7EEDC] border border-[#EFE1DA] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-[#C44736]" aria-hidden="true" />
            <h2 className="text-[20px] font-bold text-[#2A1F1D]">
              NHS Condition Reference
            </h2>
          </div>

          <form onSubmit={handleNhsLookup} className="flex gap-2">
            <label htmlFor="nhs-slug" className="sr-only">
              NHS Condition Slug
            </label>
            <input
              id="nhs-slug"
              type="text"
              value={nhsSlug}
              onChange={(e) => setNhsSlug(e.target.value)}
              placeholder="e.g. fever-in-adults, asthma, anaemia"
              className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E5D5CD] text-[15px]"
            />
            <button
              type="submit"
              disabled={nhsLoading}
              className="min-h-[42px] px-4 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[14px] font-semibold"
            >
              {nhsLoading ? 'Fetching…' : 'Lookup NHS'}
            </button>
          </form>

          {nhsMessage && (
            <p className="text-[14px] text-[#5C4B47] bg-[#FFF9F6] rounded-xl p-3.5 border border-[#EFE1DA]">
              {nhsMessage}
            </p>
          )}

          {nhsGuide && (
            <div className="rounded-2xl bg-[#FFF9F6] border border-[#EFE1DA] p-4 space-y-2">
              <h3 className="text-[17px] font-bold text-[#2A1F1D]">{nhsGuide.title}</h3>
              <p className="text-[14px] text-[#5C4B47]">{nhsGuide.summary}</p>
              {nhsGuide.sections.slice(0, 2).map((sec) => (
                <div key={sec.heading} className="pt-1">
                  <p className="text-[14px] font-semibold text-[#C44736]">{sec.heading}</p>
                  <p className="text-[13px] text-[#5C4B47]">{sec.text}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
