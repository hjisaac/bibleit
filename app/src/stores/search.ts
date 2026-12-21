import { persistentAtom } from '@nanostores/persistent';
import type { RawChunk, ScoredPassage, SearchOriginEnum } from '../core/types';

export const SEARCH_HISTORY_KEY = 'bibleit:activity:search_history';
export const SEARCH_STORAGE_KEY = 'bibleit:ui:last_search';
export const MAX_HISTORY_ITEMS = 3;

export interface StoredSearch {
  query: string;
  passages: ScoredPassage[];
  answerText: string;
  provider?: string;
  model?: string;
  origin?: SearchOriginEnum;
  durationMs?: number;
  ttftMs?: number;
  tokensPerSec?: number;
  translatedQuery?: string;
  translatedBy?: string;
}

const DEFAULT_STORED_SEARCH: StoredSearch = {
  query: '',
  passages: [],
  answerText: '',
};

function createPersistentStore<T>(
  name: string,
  initial: T,
  opts: { encode: (v: T) => string; decode: (raw: string) => T },
) {
  const store = persistentAtom<T>(name, initial, opts);
  let lastSeenRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(name) : null;
  const originalGet = store.get.bind(store);
  const originalSet = store.set.bind(store);

  store.set = (newValue: T) => {
    lastSeenRaw = opts.encode(newValue);
    originalSet(newValue);
  };

  store.get = () => {
    if (typeof localStorage !== 'undefined') {
      const currentRaw = localStorage.getItem(name);
      if (currentRaw !== lastSeenRaw) {
        lastSeenRaw = currentRaw;
        const decoded = currentRaw !== null ? opts.decode(currentRaw) : initial;
        originalSet(decoded);
      }
    }
    return originalGet();
  };

  return store;
}

export const $searchHistory = createPersistentStore<string[]>(
  SEARCH_HISTORY_KEY,
  [],
  {
    encode: JSON.stringify,
    decode: (raw) => {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
      } catch {
        return [];
      }
    },
  },
);

// Passage text is canonical corpus data: persist only chunk pointers, re-hydrate on restore.
function stripChunkText(passages: ScoredPassage[]): (Omit<ScoredPassage, 'chunk'> & { chunk: RawChunk })[] {
  return passages.map(({ chunk: { text: _text, ...pointer }, ...rest }) => ({ ...rest, chunk: pointer }));
}

export const $lastSearch = createPersistentStore<StoredSearch>(
  SEARCH_STORAGE_KEY,
  DEFAULT_STORED_SEARCH,
  {
    encode: (v) => JSON.stringify({ ...v, passages: stripChunkText(v.passages) }),
    decode: (raw) => {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.query === 'string') {
          return {
            query: parsed.query,
            passages: Array.isArray(parsed.passages)
              ? parsed.passages.map((p: ScoredPassage) => ({ ...p, chunk: { ...p.chunk, text: '' } }))
              : [],
            answerText: typeof parsed.answerText === 'string' ? parsed.answerText : '',
            origin: parsed.origin,
            durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : undefined,
            provider: typeof parsed.provider === 'string' ? parsed.provider : undefined,
            model: typeof parsed.model === 'string' ? parsed.model : undefined,
            ttftMs: typeof parsed.ttftMs === 'number' ? parsed.ttftMs : undefined,
            tokensPerSec: typeof parsed.tokensPerSec === 'number' ? parsed.tokensPerSec : undefined,
            translatedQuery: typeof parsed.translatedQuery === 'string' ? parsed.translatedQuery : undefined,
            translatedBy: typeof parsed.translatedBy === 'string' ? parsed.translatedBy : undefined,
          };
        }
      } catch {
        // Storage unavailable or invalid JSON
      }
      return DEFAULT_STORED_SEARCH;
    },
  },
);

export function addSearchHistory(query: string): void {
  const trimmed = query.trim();
  if (trimmed.length < 2) return;
  const prev = $searchHistory.get();
  const filtered = prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase());
  $searchHistory.set([trimmed, ...filtered].slice(0, MAX_HISTORY_ITEMS));
}
