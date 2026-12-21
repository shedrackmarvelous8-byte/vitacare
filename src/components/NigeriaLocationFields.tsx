import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  NIGERIA_STATES,
  getCommunitiesForLga,
  getLgasForState,
  getNigeriaStateByName,
} from '../data/nigeriaLocations';
import { vitecareApi } from '../services/apiClient';
import {
  SearchableNigeriaLocationSelect,
  type LocationOptionItem,
} from './SearchableNigeriaLocationSelect';

export interface NigeriaLocationValue {
  state: string;
  lga: string;
  community: string;
}

interface NigeriaLocationFieldsProps {
  value: NigeriaLocationValue;
  onChange: (next: NigeriaLocationValue, reason: 'state' | 'lga' | 'community') => void;
  includeAllStatesOption?: boolean;
  includeAllLgasOption?: boolean;
  compact?: boolean;
}

/**
 * Shared 3-level Nigerian administrative hierarchy selector:
 * State -> Local Government Area (LGA) -> Community
 *
 * Strictly clears dependent fields when a parent changes:
 * - Changing State clears both LGA and Community.
 * - Changing LGA clears Community.
 *
 * Loads verified communities from `/api/locations/states/:state/lgas/:lga/communities`
 * with explicit loading, empty, and error states plus a Retry button when the API fails.
 */
export const NigeriaLocationFields: React.FC<NigeriaLocationFieldsProps> = ({
  value,
  onChange,
  includeAllStatesOption = false,
  includeAllLgasOption = false,
  compact = false,
}) => {
  const normalizedState =
    value.state && value.state !== 'All States' ? value.state : '';
  const normalizedLga =
    normalizedState && value.lga && value.lga !== 'All LGAs' ? value.lga : '';

  const [communities, setCommunities] = useState<string[]>([]);
  const [communitiesStatus, setCommunitiesStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');
  const [communitiesError, setCommunitiesError] = useState('');
  const [coverageNote, setCoverageNote] = useState('');
  const requestSeqRef = useRef(0);

  const loadCommunities = useCallback(async (stateName: string, lgaName: string) => {
    const seq = ++requestSeqRef.current;
    if (!stateName || !lgaName) {
      setCommunities([]);
      setCommunitiesStatus('idle');
      setCommunitiesError('');
      setCoverageNote('');
      return;
    }

    setCommunities([]);
    setCommunitiesStatus('loading');
    setCommunitiesError('');
    setCoverageNote('');

    const res = await vitecareApi.getLocationCommunities(stateName, lgaName);
    if (seq !== requestSeqRef.current) return;

    if (!res.ok) {
      const errRes = res as { ok: false; error: string; offline?: boolean };
      const localVerified = getCommunitiesForLga(stateName, lgaName);
      if (errRes.offline && localVerified.length > 0) {
        setCommunities([...localVerified]);
        setCommunitiesStatus('loaded');
        setCommunitiesError(
          'Offline mode: showing cached verified communities saved on this device.'
        );
        return;
      }
      setCommunities([]);
      setCommunitiesStatus('error');
      setCommunitiesError(
        errRes.error || `Unable to load communities for ${lgaName}, ${stateName}.`
      );
      return;
    }

    setCommunities(Array.isArray(res.data.communities) ? res.data.communities : []);
    setCoverageNote(res.data.note || '');
    setCommunitiesStatus('loaded');
  }, []);

  useEffect(() => {
    void loadCommunities(normalizedState, normalizedLga);
  }, [normalizedState, normalizedLga, loadCommunities]);

  const activeStateObj = useMemo(
    () => (normalizedState ? getNigeriaStateByName(normalizedState) : undefined),
    [normalizedState]
  );

  const stateOptions: LocationOptionItem[] = useMemo(() => {
    const items: LocationOptionItem[] = NIGERIA_STATES.map((st) => ({
      value: st.name,
      label: st.name,
      meta: `${st.capital} · ${st.lgas.length} LGAs · ${st.zone}`,
    }));
    if (includeAllStatesOption) {
      return [
        {
          value: 'All States',
          label: 'All States & FCT (37)',
          meta: 'Nationwide Nigeria directory',
        },
        ...items,
      ];
    }
    return items;
  }, [includeAllStatesOption]);

  const lgaOptions: LocationOptionItem[] = useMemo(() => {
    if (!normalizedState) {
      return [
        {
          value: includeAllLgasOption ? 'All LGAs' : '',
          label: 'Select a State first',
          meta: '774 LGAs organized by state',
        },
      ];
    }
    const lgas = getLgasForState(normalizedState);
    const items: LocationOptionItem[] = lgas.map((lgaName) => ({
      value: lgaName,
      label: lgaName,
      meta: `${normalizedState} LGA`,
    }));
    if (includeAllLgasOption) {
      return [
        {
          value: 'All LGAs',
          label: `All LGAs in ${normalizedState} (${lgas.length})`,
          meta: activeStateObj ? `Capital: ${activeStateObj.capital}` : undefined,
        },
        ...items,
      ];
    }
    return items;
  }, [normalizedState, activeStateObj, includeAllLgasOption]);

  const communityOptions: LocationOptionItem[] = useMemo(() => {
    if (!normalizedState || !normalizedLga) return [];
    return communities.map((name) => ({
      value: name,
      label: name,
      meta: `${normalizedLga}, ${normalizedState}`,
    }));
  }, [normalizedState, normalizedLga, communities]);

  const stateSelectValue =
    normalizedState || (includeAllStatesOption ? 'All States' : '');
  const lgaSelectValue =
    normalizedLga || (includeAllLgasOption ? 'All LGAs' : '');

  const gridClass = compact
    ? 'grid grid-cols-1 gap-3'
    : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5';

  const communityLabel =
    communitiesStatus === 'loading'
      ? 'Community (Loading...)'
      : communitiesStatus === 'loaded' && communityOptions.length > 0
        ? `Community (${communityOptions.length} verified)`
        : 'Community (Optional)';

  return (
    <div className="space-y-2">
      <div className={gridClass}>
        <SearchableNigeriaLocationSelect
          label="State (36 + FCT)"
          value={stateSelectValue}
          onChange={(nextState) => {
            const cleanState = nextState === 'All States' ? '' : nextState;
            onChange({ state: cleanState, lga: '', community: '' }, 'state');
          }}
          options={stateOptions}
          placeholder={includeAllStatesOption ? 'All States & FCT (37)' : 'Select State or FCT'}
          searchPlaceholder="Search state or capital..."
          emptyText="No Nigerian state matched."
          allowClear={!includeAllStatesOption}
        />

        <SearchableNigeriaLocationSelect
          label={
            activeStateObj
              ? `LGA (${activeStateObj.lgas.length} in ${activeStateObj.code})`
              : 'Local Government Area'
          }
          value={lgaSelectValue}
          onChange={(nextLga) => {
            const cleanLga = nextLga === 'All LGAs' ? '' : nextLga;
            onChange(
              { state: normalizedState, lga: cleanLga, community: '' },
              'lga'
            );
          }}
          options={lgaOptions}
          disabled={!normalizedState}
          placeholder={
            !normalizedState
              ? 'Select State first'
              : includeAllLgasOption
                ? 'All LGAs'
                : 'Select LGA'
          }
          searchPlaceholder={`Search LGA in ${normalizedState || 'state'}...`}
          emptyText="No LGA matched in this state."
          allowClear={!includeAllLgasOption}
        />

        <SearchableNigeriaLocationSelect
          label={communityLabel}
          value={value.community}
          onChange={(nextCommunity) => {
            onChange(
              {
                state: normalizedState,
                lga: normalizedLga,
                community: nextCommunity.trim(),
              },
              'community'
            );
          }}
          options={communityOptions}
          disabled={!normalizedState || !normalizedLga}
          placeholder={
            !normalizedState || !normalizedLga
              ? 'Select LGA first'
              : communitiesStatus === 'loading'
                ? 'Loading communities...'
                : communitiesStatus === 'error'
                  ? 'Failed to load — retry or type'
                  : communityOptions.length > 0
                    ? `Select community (${communityOptions.length})`
                    : 'Enter community manually'
          }
          searchPlaceholder={
            normalizedLga
              ? `Search or type community in ${normalizedLga}...`
              : 'Select LGA first...'
          }
          emptyText={
            communitiesStatus === 'loading'
              ? `Loading verified communities for ${normalizedLga}, ${normalizedState}...`
              : communitiesStatus === 'error'
                ? `Could not load communities for ${normalizedLga}, ${normalizedState}. Retry below or type your community name above.`
                : communityOptions.length === 0
                  ? coverageNote ||
                    `Verified community list for ${normalizedLga}, ${normalizedState} is incomplete. Type your community name above to enter it manually.`
                  : 'No listed community matched. Select "Use" above to enter it manually.'
          }
          allowCustomValue
          customValueHint="You can always type your community name if it is not yet listed."
          allowClear
        />
      </div>

      {/* Explicit error or offline fallback notice (never silently show empty dropdown on API failure) */}
      {normalizedState && normalizedLga && communitiesError && (
        <div
          role={communitiesStatus === 'error' ? 'alert' : 'status'}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px] ${
            communitiesStatus === 'error'
              ? 'bg-[#FBE8E8] border border-[#EDC6C2] text-[#68251C]'
              : 'bg-[#F7EEDC] border border-[#EAE0CC] text-[#5C4B47]'
          }`}
        >
          <span>{communitiesError}</span>
          <button
            type="button"
            onClick={() => void loadCommunities(normalizedState, normalizedLga)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#E5D5CD] text-[#2A1F1D] font-semibold hover:bg-[#FCE9D9]/60"
          >
            <RefreshCw className="w-3 h-3 text-[#C44736]" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Honest empty-coverage notice when API succeeds with no verified records yet */}
      {normalizedState &&
        normalizedLga &&
        communitiesStatus === 'loaded' &&
        communityOptions.length === 0 &&
        !communitiesError && (
          <p className="text-[12px] text-[#7D6B67] px-1">
            {coverageNote ||
              `Verified community records for ${normalizedLga}, ${normalizedState} are incomplete yet. You can type your community name manually in the field above.`}
          </p>
        )}
    </div>
  );
};
