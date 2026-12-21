import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { VitecareStore } from '../db/store.ts';
import type { AuthenticatedRequest } from '../types.ts';
import { requireAdminAuth, requireAdminRole } from '../middleware/adminAuth.ts';
import { asyncRoute } from '../utils/asyncRoute.ts';
import {
  NIGERIA_STATES,
  getCommunitiesForLga,
  getNigeriaStateByName,
  normalizeStateName,
} from '../../src/data/nigeriaLocations.ts';

type ImportedCommunitiesMap = Record<string, string[]>;

const IMPORT_FILE_PATH = path.resolve(process.cwd(), 'data', 'imported-communities.json');

let memoryImportedCommunities: ImportedCommunitiesMap | null = null;

function loadImportedCommunities(): ImportedCommunitiesMap {
  if (memoryImportedCommunities) return memoryImportedCommunities;
  try {
    if (fs.existsSync(IMPORT_FILE_PATH)) {
      const raw = fs.readFileSync(IMPORT_FILE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean: ImportedCommunitiesMap = {};
        for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
          if (Array.isArray(val)) {
            clean[k] = val
              .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
              .map((item) => item.trim().slice(0, 100));
          }
        }
        memoryImportedCommunities = clean;
        return clean;
      }
    }
  } catch {
    // Corrupt/unreadable file falls back cleanly to empty overlay
  }
  memoryImportedCommunities = {};
  return memoryImportedCommunities;
}

function saveImportedCommunities(map: ImportedCommunitiesMap): void {
  memoryImportedCommunities = map;
  try {
    const dir = path.dirname(IMPORT_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(IMPORT_FILE_PATH, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // Ephemeral/read-only filesystem keeps changes in memory for this runtime
  }
}

export function clearImportedCommunitiesForTests(): void {
  memoryImportedCommunities = {};
}

function mergeUniqueCommunities(baseList: readonly string[], importedList: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...baseList, ...importedList]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function getMergedCommunities(stateName: string, lgaName: string): {
  communities: string[];
  staticCount: number;
  importedCount: number;
} {
  const baseList = getCommunitiesForLga(stateName, lgaName);
  const imported = loadImportedCommunities()[`${stateName}::${lgaName}`] ?? [];
  const merged = mergeUniqueCommunities(baseList, imported);
  return {
    communities: merged,
    staticCount: baseList.length,
    importedCount: merged.length - baseList.length,
  };
}

export function createLocationsRouter(store: VitecareStore): Router {
  const router = Router();

  router.get('/states', (_req, res) => {
    const states = NIGERIA_STATES.map((st) => {
      let populatedLgasCount = 0;
      for (const lga of st.lgas) {
        if (getMergedCommunities(st.name, lga).communities.length > 0) {
          populatedLgasCount += 1;
        }
      }
      return {
        code: st.code,
        name: st.name,
        capital: st.capital,
        zone: st.zone,
        lgaCount: st.lgas.length,
        populatedLgasCount,
      };
    });
    res.json({ ok: true, states });
  });

  router.get('/states/:state/lgas', (req, res) => {
    const rawState = decodeURIComponent(String(req.params.state || '')).trim();
    const st = getNigeriaStateByName(rawState);
    if (!st) {
      res.status(404).json({ ok: false, error: `Unknown Nigerian state: "${rawState}".` });
      return;
    }

    const lgas = st.lgas.map((lgaName) => {
      const merged = getMergedCommunities(st.name, lgaName);
      return {
        name: lgaName,
        communityCount: merged.communities.length,
        coverageStatus: merged.communities.length > 0 ? 'populated' : 'incomplete',
      };
    });

    res.json({
      ok: true,
      state: st.name,
      code: st.code,
      totalLgas: lgas.length,
      lgas,
    });
  });

  router.get('/states/:state/lgas/:lga/communities', (req, res) => {
    const rawState = decodeURIComponent(String(req.params.state || '')).trim();
    const rawLga = decodeURIComponent(String(req.params.lga || '')).trim();
    const st = getNigeriaStateByName(rawState);
    if (!st) {
      res.status(404).json({ ok: false, error: `Unknown Nigerian state: "${rawState}".` });
      return;
    }

    const exactLga = st.lgas.find((l) => l.toLowerCase() === rawLga.toLowerCase());
    if (!exactLga) {
      res.status(404).json({
        ok: false,
        error: `LGA "${rawLga}" does not belong to ${st.name}.`,
      });
      return;
    }

    const { communities, staticCount, importedCount } = getMergedCommunities(st.name, exactLga);
    res.json({
      ok: true,
      country: 'Nigeria',
      state: st.name,
      lga: exactLga,
      communities,
      totalCount: communities.length,
      staticCount,
      importedCount,
      coverageStatus: communities.length > 0 ? 'populated' : 'incomplete',
      note:
        communities.length > 0
          ? 'Showing verified towns and communities for this LGA. You may also type your community manually if unlisted.'
          : `Verified community data for ${exactLga}, ${st.name} is still incomplete. Enter your community manually or import verified records via /api/locations/communities/import.`,
    });
  });

  // Coverage report showing exactly which LGAs have verified communities vs which remain incomplete
  router.get('/coverage', (_req, res) => {
    let totalLgas = 0;
    let totalPopulatedLgas = 0;
    let totalCommunities = 0;

    const states = NIGERIA_STATES.map((st) => {
      const missingLgas: string[] = [];
      let statePopulated = 0;
      let stateCommunities = 0;

      for (const lga of st.lgas) {
        totalLgas += 1;
        const count = getMergedCommunities(st.name, lga).communities.length;
        if (count > 0) {
          statePopulated += 1;
          totalPopulatedLgas += 1;
          stateCommunities += count;
          totalCommunities += count;
        } else {
          missingLgas.push(lga);
        }
      }

      return {
        state: st.name,
        code: st.code,
        totalLgas: st.lgas.length,
        populatedLgas: statePopulated,
        incompleteLgasCount: missingLgas.length,
        communitiesCount: stateCommunities,
        missingLgas,
      };
    });

    res.json({
      ok: true,
      summary: {
        totalStates: NIGERIA_STATES.length,
        totalLgas,
        populatedLgas: totalPopulatedLgas,
        incompleteLgas: totalLgas - totalPopulatedLgas,
        totalCommunities,
      },
      states,
    });
  });

  // Maintainable admin bulk import endpoint for adding/updating verified community records
  const adminAuth = requireAdminAuth(store);
  router.post(
    '/communities/import',
    adminAuth,
    requireAdminRole(store, ['super_admin', 'admin']),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const body = req.body as {
        state?: string;
        lga?: string;
        communities?: string[];
        entries?: Array<{ state?: string; lga?: string; communities?: string[] }>;
      };

      const rawEntries = Array.isArray(body?.entries)
        ? body.entries
        : body?.state && body?.lga && Array.isArray(body?.communities)
          ? [{ state: body.state, lga: body.lga, communities: body.communities }]
          : [];

      if (rawEntries.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'Provide { state, lga, communities: [] } or { entries: [{ state, lga, communities: [] }] }.',
        });
        return;
      }

      const importedMap = { ...loadImportedCommunities() };
      let addedCount = 0;
      const errors: string[] = [];
      const updatedKeys: string[] = [];

      for (const entry of rawEntries) {
        const stateInput = typeof entry.state === 'string' ? normalizeStateName(entry.state) : '';
        const lgaInput = typeof entry.lga === 'string' ? entry.lga.trim() : '';
        const st = getNigeriaStateByName(stateInput);
        if (!st) {
          errors.push(`Invalid state "${entry.state || ''}".`);
          continue;
        }
        const exactLga = st.lgas.find((l) => l.toLowerCase() === lgaInput.toLowerCase());
        if (!exactLga) {
          errors.push(`LGA "${lgaInput}" does not belong to ${st.name}.`);
          continue;
        }
        if (!Array.isArray(entry.communities)) {
          errors.push(`Communities for ${st.name} -> ${exactLga} must be an array.`);
          continue;
        }

        const key = `${st.name}::${exactLga}`;
        const existingStatic = getCommunitiesForLga(st.name, exactLga);
        const existingImported = importedMap[key] ?? [];
        const beforeSet = new Set([...existingStatic, ...existingImported].map((c) => c.toLowerCase()));
        const nextImported = [...existingImported];

        for (const rawName of entry.communities) {
          if (typeof rawName !== 'string') continue;
          const cleanName = rawName.trim().slice(0, 100);
          if (!cleanName || cleanName.length < 2) continue;
          if (beforeSet.has(cleanName.toLowerCase())) continue;
          beforeSet.add(cleanName.toLowerCase());
          nextImported.push(cleanName);
          addedCount += 1;
        }

        if (nextImported.length !== existingImported.length) {
          importedMap[key] = nextImported;
          updatedKeys.push(key);
        }
      }

      if (updatedKeys.length === 0 && errors.length > 0) {
        res.status(400).json({ ok: false, error: 'No valid community records were imported.', errors });
        return;
      }

      saveImportedCommunities(importedMap);
      res.status(200).json({
        ok: true,
        addedCount,
        updatedKeys,
        errors,
      });
    })
  );

  return router;
}
