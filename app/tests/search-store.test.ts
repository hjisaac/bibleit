import { describe, expect, it, beforeEach } from 'vitest';
import { $lastSearch, type StoredSearch } from '../src/stores/search';
import { SearchOriginEnum } from '../src/core/types';

describe('$lastSearch store', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores and restores translatedQuery and translatedBy', () => {
    const entry: StoredSearch = {
      query: "paix dans l'anxiété",
      passages: [],
      answerText: '',
      origin: SearchOriginEnum.REMOTE,
      translatedQuery: 'peace anxiety fear comfort',
      translatedBy: 'gemini',
    };

    $lastSearch.set(entry);

    const retrieved = $lastSearch.get();
    expect(retrieved.query).toBe("paix dans l'anxiété");
    expect(retrieved.translatedQuery).toBe('peace anxiety fear comfort');
    expect(retrieved.translatedBy).toBe('gemini');
    expect(retrieved.origin).toBe(SearchOriginEnum.REMOTE);
  });

  it('persists chunk pointers without passage text', () => {
    const passage = {
      chunk: { id: 1, book: 'ROM', start: [13, 8], end: [13, 14], text: 'Owe no one anything' },
      score: 1,
      source: 'semantic',
    } as StoredSearch['passages'][number];

    $lastSearch.set({ query: 'love', passages: [passage], answerText: '' });

    const raw = localStorage.getItem('bibleit:ui:last_search')!;
    expect(raw).not.toContain('Owe no one anything');
    expect(JSON.parse(raw).passages[0].chunk).toMatchObject({ book: 'ROM', start: [13, 8], end: [13, 14] });
  });
});
