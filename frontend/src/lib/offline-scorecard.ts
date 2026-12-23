import type { ScorecardInnings, ScorecardMatchResult, ScorecardTeamInfo } from '@krikbuzz/shared';

const DB_NAME = 'krikbuzz-offline';
const DB_VERSION = 1;
const STORE_NAME = 'scorecards';
const MAX_CACHED_RECENT_BALLS = 20;

export interface CachedRecentBall {
  seq: number;
  batterRuns: number;
  extraRuns: number;
  extraType: string;
  totalRuns: number;
  isWicket: boolean;
}

/**
 * Strictly public scorecard snapshot stored in IndexedDB for offline reload.
 * NEVER stores auth tokens, user profiles, predictions, chat messages, or Ask answers.
 */
export interface OfflineScorecardRecord {
  matchId: string;
  cycleId: string | null;
  title: string;
  status: string;
  inningsNumber?: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  remainingLegalBalls?: number;
  targetRuns?: number | null;
  requiredRunRate?: number | null;
  homeTeam?: ScorecardTeamInfo | null;
  awayTeam?: ScorecardTeamInfo | null;
  result?: ScorecardMatchResult | null;
  innings?: ScorecardInnings[];
  lastSeq: number;
  recentBalls: CachedRecentBall[];
  syncedAt: string;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOfflineScorecard(
  record: Omit<OfflineScorecardRecord, 'syncedAt'>,
): Promise<void> {
  const db = await openDb();
  if (!db) return;

  const sanitized: OfflineScorecardRecord = {
    matchId: record.matchId,
    cycleId: record.cycleId ?? null,
    title: record.title,
    status: record.status,
    inningsNumber: record.inningsNumber,
    totalRuns: record.totalRuns,
    wickets: record.wickets,
    legalBalls: record.legalBalls,
    overs: record.overs,
    runRate: record.runRate,
    remainingLegalBalls: record.remainingLegalBalls,
    targetRuns: record.targetRuns ?? null,
    requiredRunRate: record.requiredRunRate ?? null,
    homeTeam: record.homeTeam ?? null,
    awayTeam: record.awayTeam ?? null,
    result: record.result ?? null,
    innings: record.innings,
    lastSeq: record.lastSeq,
    recentBalls: (record.recentBalls ?? []).slice(-MAX_CACHED_RECENT_BALLS),
    syncedAt: new Date().toISOString(),
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(sanitized);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadOfflineScorecard(
  matchId: string,
): Promise<OfflineScorecardRecord | null> {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(matchId);
      req.onsuccess = () => {
        db.close();
        const result = req.result as OfflineScorecardRecord | undefined;
        resolve(result && typeof result.lastSeq === 'number' ? result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}
