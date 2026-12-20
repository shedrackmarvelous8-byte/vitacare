import React, { useMemo } from 'react';
import {
  NIGERIA_STATES,
  getCommunitiesForLga,
  getLgasForState,
  getNigeriaStateByName,
} from '../data/nigeriaLocations';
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
 * Community lists are intentionally non-exhaustive; users can always enter
 * their community manually when it is not listed.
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
    const listed = getCommunitiesForLga(normalizedState, normalizedLga);
    return listed.map((name) => ({
      value: name,
      label: name,
      meta: `${normalizedLga}, ${normalizedState}`,
    }));
  }, [normalizedState, normalizedLga]);

  const stateSelectValue =
    normalizedState || (includeAllStatesOption ? 'All States' : '');
  const lgaSelectValue =
    normalizedLga || (includeAllLgasOption ? 'All LGAs' : '');

  const gridClass = compact
    ? 'grid grid-cols-1 gap-3'
    : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5';

  return (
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
        label="Community (Optional)"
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
            : 'Select or enter community'
        }
        searchPlaceholder={
          normalizedLga
            ? `Search or type community in ${normalizedLga}...`
            : 'Select LGA first...'
        }
        emptyText={
          communityOptions.length === 0
            ? 'Community list is not comprehensive yet. Type your community name above to enter it manually.'
            : 'No listed community matched. Select "Use" above to enter it manually.'
        }
        allowCustomValue
        customValueHint="Listed communities are not exhaustive — type your community name if it is not shown."
        allowClear
      />
    </div>
  );
};
