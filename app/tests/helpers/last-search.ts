import { SEARCH_STORAGE_KEY, type StoredSearch } from '../../src/stores/search';
import { getChunkKey } from '../../src/core/types';

// Persisted searches hold only chunk pointers; this fake corpus supplies the text on re-hydration.
export const corpus = new Map<string, string>();
export const verses = new Map<string, string>();

export function seedLastSearch(state: unknown): void {
  const search = state as StoredSearch;
  for (const { chunk } of search.passages ?? []) corpus.set(getChunkKey(chunk), chunk.text);
  localStorage.setItem(SEARCH_STORAGE_KEY, JSON.stringify(state));
}

export async function mockBookStore(importOriginal: () => Promise<Record<string, unknown>>) {
  return {
    ...(await importOriginal()),
    resolvePassageText: async (book: string, start: [number, number], end: [number, number]) =>
      corpus.get(getChunkKey({ book, start, end })),
    resolveVerseText: async (book: string, ch: number, v: number) =>
      verses.get(`${book}:${ch}:${v}`),
  };
}
