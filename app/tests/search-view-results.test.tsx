import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import { SearchView } from '../src/components/SearchView';
import { SEARCH_STORAGE_KEY } from '../src/stores/search';
import { createHybridEngine } from '../src/adapters/hybrid-engine';
import { RemoteEngine } from '../src/adapters/remote-engine';
import type { SearchEngine, AudioNarrator } from '../src/core/ports';
import type { ComponentProps } from 'preact';
import { seedLastSearch } from './helpers/last-search';

vi.mock('../src/adapters/book-store', async (orig) => {
  const { mockBookStore } = await import('./helpers/last-search');
  return mockBookStore(orig as () => Promise<Record<string, unknown>>);
});
import { getChunkKey, PackageStatusEnum, type ScoredPassage } from '../src/core/types';

type SearchViewProps = ComponentProps<typeof SearchView>;

describe('SearchView Result Cards & User Actions', () => {
  let mockEngine: SearchEngine;
  let mockNarrator: AudioNarrator;
  let retrieveSpy: ReturnType<typeof vi.fn>;
  let playSpy: ReturnType<typeof vi.fn>;
  let onSaveVerseSpy: ReturnType<typeof vi.fn>;
  let onOpenReaderSpy: ReturnType<typeof vi.fn>;
  let onToastSpy: ReturnType<typeof vi.fn>;

  const samplePassages: ScoredPassage[] = [
    {
      chunk: {
        id: 42,
        book: 'PHP',
        start: [4, 4],
        end: [4, 7],
        headings: [[4, 4, 'Rejoice in the Lord']],
        text: 'Rejoice in the Lord always. Again I will say, rejoice! Let your gentleness be known to all men.',
      },
      score: 0.95,
      source: 'semantic',
    },
  ];

  beforeEach(() => {
    localStorage.clear();
    retrieveSpy = vi.fn().mockResolvedValue({
      query: 'peace and joy',
      passages: samplePassages,
      sources: { reference: [], lexical: [], semantic: samplePassages },
      parsedRefs: [],
    });

    mockEngine = {
      ready: Promise.resolve(),
      retrieve: (...args) => retrieveSpy(...args) as Promise<any>,
      answerProvider: {
        available: false,
        answer: async function* () {},
      },
    };

    playSpy = vi.fn();
    mockNarrator = {
      supported: true,
      play: playSpy,
      pause: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      seekToIndex: vi.fn(),
      getState: vi.fn().mockReturnValue({
        status: 'idle',
        queue: [],
        currentIndex: 0,
        activeSegment: null,
        wordBoundary: null,
        rate: 1,
      }),
      setRate: vi.fn(),
      subscribe: vi.fn().mockReturnValue(() => {}),
    };

    onSaveVerseSpy = vi.fn();
    onOpenReaderSpy = vi.fn();
    onToastSpy = vi.fn();
  });

  function renderSearchView(overrides: Partial<SearchViewProps> = {}) {
    // Pre-populate search in localStorage if not already provided
    if (!localStorage.getItem(SEARCH_STORAGE_KEY)) {
      seedLastSearch({ query: 'peace and joy', passages: samplePassages, answerText: '' });
    }

    const props: SearchViewProps = {
      engine: mockEngine,
      narrator: mockNarrator,
      isOnline: true,
      isAiEnabled: false,
      isInspectorMode: false,
      showHeadings: true,
      offlineTextStatus: PackageStatusEnum.DOWNLOADED,
      hasSeenOnboarding: true,
      savedVerses: [],
      onSaveVerse: onSaveVerseSpy,
      onOpenReader: onOpenReaderSpy,
      onToast: onToastSpy,
      ...overrides,
    };
    const rendered = render(<SearchView {...props} />);
    return { ...rendered, props };
  }

  it('renders passage citation, heading badge, and passage text', async () => {
    renderSearchView();
    await screen.findAllByText(/Rejoice in the Lord always/);

    expect(screen.getByText('Philippians 4:4–7')).toBeDefined();
    expect(screen.getByText('Rejoice in the Lord')).toBeDefined();
    expect(screen.getByText(/Rejoice in the Lord always/)).toBeDefined();
  });

  it('triggers audio narration with correct passage payload when clicking listen', async () => {
    renderSearchView();
    await screen.findAllByText(/Rejoice in the Lord always/);

    const listenButton = screen.getByLabelText('Listen to Philippians 4:4–7');
    fireEvent.click(listenButton);

    expect(playSpy).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: 'chunk-PHP:4:4-4:7',
          citation: 'Philippians 4:4–7',
          book: 'PHP',
          chapter: 4,
          verse: 4,
          text: samplePassages[0]!.chunk.text,
        }),
      ],
      0,
    );
  });

  it('triggers onSaveVerse when bookmark button is clicked', () => {
    renderSearchView();

    const bookmarkButton = screen.getByTitle('Save to bookmarks');
    fireEvent.click(bookmarkButton);

    expect(onSaveVerseSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        book: 'PHP',
        chapter: 4,
        verse: 4,
      })
    );
  });

  it('navigates to reader view when clicking Read Chapter button', () => {
    renderSearchView();

    const readChapterButton = screen.getByText('Read chapter');
    fireEvent.click(readChapterButton);

    expect(onOpenReaderSpy).toHaveBeenCalledWith('PHP', 4, 4);
  });

  it('captures search_feedback, fires toast and removes prompt from the results feed', () => {
    const captureSpy = vi.fn();
    renderSearchView({ telemetry: { capture: captureSpy }, onToast: onToastSpy });

    // Passage cards themselves have no vote buttons
    expect(screen.queryByTitle('Relevant passage')).toBeNull();
    expect(screen.queryByTitle('Not relevant')).toBeNull();

    const yesBtn = screen.getByText('Yes, helpful');
    expect(screen.getByText('Not quite')).toBeDefined();

    fireEvent.click(yesBtn);
    expect(captureSpy).toHaveBeenCalledWith('search_feedback', {
      query: 'peace and joy',
      vote: 'up',
      result_count: 1,
      locale: 'en',
    });

    // Toast is displayed
    expect(onToastSpy).toHaveBeenCalledWith('Thank you for your feedback!');

    // Once voted, the question and buttons disappear completely from the DOM
    expect(screen.queryByText('Yes, helpful')).toBeNull();
    expect(screen.queryByText('Not quite')).toBeNull();
    expect(screen.queryByText('Did these passages answer your search?')).toBeNull();
  });

  it('renders Grounded Summary card without vote buttons', () => {
    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({
        query: 'peace and joy',
        passages: samplePassages,
        answerText: 'Rejoice in the Lord always [PHP 4:4].',
        model: 'SmolLM2-360M',
      }),
    );

    renderSearchView({ isAiEnabled: true });
    expect(screen.queryByTitle('Helpful summary')).toBeNull();
    expect(screen.queryByTitle('Not helpful')).toBeNull();
  });

  it('renders passage with collapsed height by default and expands with inside-scroll on toggle', async () => {
    renderSearchView();
    await screen.findAllByText(/Rejoice in the Lord always/);

    const expandBtn = screen.getByText('+ Expand passage');
    expect(expandBtn).toBeDefined();

    // Text container is collapsed to max-h-36 with overflow-hidden
    const textContainer = screen.getByText(/Rejoice in the Lord always/).closest('[class*="transition-[max-height]"]')!;
    expect(textContainer.className).toContain('max-h-36');
    expect(textContainer.className).toContain('overflow-hidden');

    // Click expand
    fireEvent.click(expandBtn);

    // Button label changes to collapse and container becomes max-h-96 with inside scroll
    expect(screen.getByText('– Collapse passage')).toBeDefined();
    expect(textContainer.className).toContain('max-h-96');
    expect(textContainer.className).toContain('overflow-y-auto');
  });

  it('ensures only one card is expanded at a time across multiple results', async () => {
    const twoPassages: ScoredPassage[] = [
      samplePassages[0]!,
      {
        chunk: {
          id: 43,
          book: 'ROM',
          start: [13, 8],
          end: [13, 14],
          headings: [[13, 8, 'Love Fulfills the Law']],
          text: 'Owe no one anything, except to love one another; for he who loves his neighbor has fulfilled the law.',
        },
        score: 0.90,
        source: 'semantic',
      },
    ];

    seedLastSearch({ query: 'love and joy', passages: twoPassages, answerText: '' });

    renderSearchView();
    await screen.findAllByText(/Rejoice in the Lord always/);
    await screen.findAllByText(/Owe no one anything/);

    const expandButtons = screen.getAllByText('+ Expand passage');
    expect(expandButtons.length).toBe(2);

    const card1Text = screen.getByText(/Rejoice in the Lord always/).closest('[class*="transition-[max-height]"]')!;
    const card2Text = screen.getByText(/Owe no one anything/).closest('[class*="transition-[max-height]"]')!;

    // Both cards collapsed initially
    expect(card1Text.className).toContain('max-h-36');
    expect(card2Text.className).toContain('max-h-36');

    // 1. Expand Card 1
    fireEvent.click(expandButtons[0]!);
    expect(card1Text.className).toContain('max-h-96');
    expect(card2Text.className).toContain('max-h-36');

    // 2. Expand Card 2 -> Card 1 MUST collapse!
    const expandCard2Btn = screen.getByText('+ Expand passage');
    fireEvent.click(expandCard2Btn);

    expect(card1Text.className).toContain('max-h-36');
    expect(card2Text.className).toContain('max-h-96');
  });

  it('automatically expands card when audio narration starts', async () => {
    renderSearchView();
    await screen.findAllByText(/Rejoice in the Lord always/);

    const textContainer = screen.getByText(/Rejoice in the Lord always/).closest('[class*="transition-[max-height]"]')!;
    expect(textContainer.className).toContain('max-h-36');

    const listenButton = screen.getByLabelText('Listen to Philippians 4:4–7');
    fireEvent.click(listenButton);

    // Audio narration click immediately expands the card
    expect(textContainer.className).toContain('max-h-96');
    expect(textContainer.className).toContain('overflow-y-auto');
  });

  it('renders section headings inline above their scoped verses', () => {
    const multiHeadingPassage: ScoredPassage = {
      chunk: {
        id: 2417,
        book: 'ROM',
        start: [13, 8],
        end: [13, 14],
        headings: [
          [13, 8, 'Love Fulfills the Law'],
          [13, 11, 'The Day Is Near'],
        ],
        text: 'Owe no one anything, except to love one another. Do this, knowing the time, that it is already time.',
      },
      score: 0.95,
      source: 'semantic',
    };

    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({
        query: 'love your neighbor',
        passages: [multiHeadingPassage],
        answerText: '',
      })
    );

    renderSearchView();

    // Section 1 heading is rendered inline above the verses
    expect(screen.getByText('Love Fulfills the Law')).toBeDefined();
  });

  it('marks active narrating card with search-active-narrating-card id and yellow ring', () => {
    const chunkKey = getChunkKey(samplePassages[0]!.chunk);
    renderSearchView({
      narrationState: {
        status: 'playing',
        queue: [],
        currentIndex: 0,
        activeSegment: {
          id: `chunk-${chunkKey}`,
          book: 'PHP',
          chapter: 4,
          verse: 4,
          citation: 'Philippians 4:4–7',
          text: 'Rejoice in the Lord always.',
        },
        wordBoundary: null,
        rate: 1,
      },
    });

    const activeCard = document.getElementById('search-active-narrating-card');
    expect(activeCard).not.toBeNull();
    expect(activeCard?.className).toContain('ring-amber-500/50');
  });

  it('queues all search result cards and sets clicked card index when clicking listen', () => {
    const passage2: ScoredPassage = {
      chunk: {
        id: 43,
        book: 'PHP',
        start: [4, 8],
        end: [4, 9],
        headings: [[4, 8, 'Think on These Things']],
        text: 'Finally, brothers, whatever things are true...',
      },
      score: 0.9,
      source: 'semantic',
    };

    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({
        query: 'peace and joy',
        passages: [samplePassages[0]!, passage2],
        answerText: '',
      }),
    );

    renderSearchView();

    const listenButtons = screen.getAllByTitle('Listen to passage');
    expect(listenButtons).toHaveLength(2);

    // Click listen on second card (index 1)
    fireEvent.click(listenButtons[1]!);

    expect(playSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'chunk-PHP:4:4-4:7' }),
        expect.objectContaining({ id: 'chunk-PHP:4:8-4:9' }),
      ]),
      1,
    );
  });

  it('retrieves and displays results seamlessly when backed by createHybridEngine with failing remote backend', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Backend Connection Refused'));
    const hybridEngine = createHybridEngine(new RemoteEngine('https://api.bibleit.test'), mockEngine);

    renderSearchView({ engine: hybridEngine });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'peace and joy' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(fetchSpy).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText(/Rejoice in the Lord always/i)).toBeTruthy();
    });
  });

  it('displays offline error state when offline and text not downloaded', async () => {
    retrieveSpy.mockResolvedValueOnce({
      query: 'love',
      passages: [],
      sources: { reference: [], lexical: [], semantic: [] },
      parsedRefs: [],
    });

    renderSearchView({
      isOnline: false,
      offlineTextStatus: PackageStatusEnum.NOT_DOWNLOADED,
    });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'love' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText(/You're currently offline/i)).toBeTruthy();
      expect(screen.getByText(/We couldn't connect to the search server/i)).toBeTruthy();
    });
  });

  it('displays server unavailable error state when remote fails and text not downloaded', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'));
    const emptyLocalEngine: SearchEngine = {
      ready: Promise.resolve(),
      retrieve: vi.fn().mockResolvedValue({ passages: [], parsedRefs: [], origin: 'local' }),
      answerProvider: { available: false, answer: async function* () {} },
    };
    const hybridEngine = createHybridEngine(new RemoteEngine('https://api.bibleit.test'), emptyLocalEngine);

    renderSearchView({
      engine: hybridEngine,
      isOnline: true,
      offlineTextStatus: PackageStatusEnum.NOT_DOWNLOADED,
    });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'love' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText(/Search service currently unavailable/i)).toBeTruthy();
      expect(screen.getByText(/We couldn't connect to the search server/i)).toBeTruthy();
    });
  });

  it('displays active download progress card when offlineTextStatus is DOWNLOADING', () => {
    renderSearchView({
      offlineTextStatus: PackageStatusEnum.DOWNLOADING,
      textProgress: 42,
    });

    expect(screen.getByText(/Saving scripture to this device…/i)).toBeTruthy();
    expect(screen.getByText('42%')).toBeTruthy();
  });

  it('automatically refreshes and retrieves passages when offlineTextStatus transitions to DOWNLOADED', async () => {
    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({ query: 'love your neighbor', passages: [], answerText: '' })
    );

    retrieveSpy.mockResolvedValueOnce({
      query: 'love your neighbor',
      passages: samplePassages,
      sources: { reference: [], lexical: samplePassages, semantic: [] },
      parsedRefs: [],
      origin: 'local',
    });

    const { rerender, props } = renderSearchView({
      offlineTextStatus: PackageStatusEnum.DOWNLOADING,
    });

    // Simulate download completing and transitioning to DOWNLOADED
    rerender(<SearchView {...props} offlineTextStatus={PackageStatusEnum.DOWNLOADED} />);

    await waitFor(() => {
      expect(retrieveSpy).toHaveBeenCalledWith('love your neighbor');
      expect(screen.getByText(/Rejoice in the Lord always/i)).toBeTruthy();
    });
  });

  it('re-runs a persisted empty search on remount when text is already downloaded', async () => {
    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({ query: 'love your neighbor', passages: [], answerText: '', origin: 'local' })
    );

    renderSearchView({ offlineTextStatus: PackageStatusEnum.DOWNLOADED });

    await waitFor(() => {
      expect(retrieveSpy).toHaveBeenCalledWith('love your neighbor');
      expect(screen.getByText(/Rejoice in the Lord always/i)).toBeTruthy();
    });
    expect(screen.queryByText('No matching passages found')).toBeNull();
  });

  it('renders search timing and source telemetry when isInspectorMode is enabled', () => {
    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({
        query: 'rejoice',
        passages: samplePassages,
        answerText: 'Rejoice in the Lord always.',
        model: 'gemini-3.5-flash-lite',
        origin: 'remote',
        durationMs: 42,
      }),
    );

    renderSearchView({ isInspectorMode: true, isAiEnabled: true });

    expect(screen.getByText('TTFT: NA')).toBeTruthy();
    expect(screen.getByText('Server retrieval: 42ms')).toBeTruthy();
    expect(screen.getByText('Generated by gemini-3.5-flash-lite')).toBeTruthy();
  });

  it('renders TTFT and throughput tok/s in Inspector Mode when available', () => {
    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({
        query: 'peace',
        passages: samplePassages,
        answerText: 'Peace be with you.',
        origin: 'remote',
        durationMs: 120,
        ttftMs: 320,
        tokensPerSec: 42,
      }),
    );

    renderSearchView({ isInspectorMode: true, isAiEnabled: true });

    expect(screen.getByText('TTFT: 320ms (42 tok/s)')).toBeTruthy();
    expect(screen.getByText('Server retrieval: 120ms')).toBeTruthy();
  });

  it('renders retrieved passage card skeletons while search retrieval is in-flight', async () => {
    let resolveRetrieve: (value: any) => void = () => {};
    retrieveSpy.mockReturnValue(
      new Promise((resolve) => {
        resolveRetrieve = resolve;
      }),
    );

    renderSearchView({ isAiEnabled: false });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'righteousness' } });
    const form = input.closest('form')!;
    fireEvent.submit(form);

    expect(screen.getByLabelText('Loading retrieved passages')).toBeDefined();

    resolveRetrieve({
      query: 'righteousness',
      passages: samplePassages,
      sources: { reference: [], lexical: [], semantic: samplePassages },
      parsedRefs: [],
    });

    await waitFor(() => {
      expect(screen.queryByLabelText('Loading retrieved passages')).toBeNull();
      expect(screen.getByText('Philippians 4:4–7')).toBeDefined();
    });
  });

  it('renders Grounded Summary badge with restored palette styling', () => {
    localStorage.setItem(
      SEARCH_STORAGE_KEY,
      JSON.stringify({
        query: 'peace',
        passages: samplePassages,
        answerText: 'Peace be with you.',
        origin: 'remote',
      }),
    );

    renderSearchView({ isAiEnabled: true });

    const badge = screen.getByText('Grounded Summary').parentElement!;
    expect(badge.style.backgroundColor).toBe('var(--badge-ai-bg)');
    expect(badge.style.color).toBe('var(--badge-ai-text)');
  });

  it('triggers onToast when search result falls back due to server timeout', async () => {
    retrieveSpy.mockResolvedValueOnce({
      query: 'grace',
      passages: samplePassages,
      sources: { reference: [], lexical: [], semantic: samplePassages },
      parsedRefs: [],
      origin: 'local',
      fallbackReason: 'timeout',
    });

    renderSearchView({ isAiEnabled: false });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'grace' } });
    const form = input.closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(onToastSpy).toHaveBeenCalledWith(
        'Search server timed out: showing on-device results',
      );
    });
  });

  it('localizes pericope headings to French when locale is fr', async () => {
    const { $isMultilingualEnabled, $localeSetting } = await import('../src/stores/i18n');
    const prevMulti = $isMultilingualEnabled.get();
    const prevLocale = $localeSetting.get();
    $isMultilingualEnabled.set(true);
    $localeSetting.set('fr');

    try {
      renderSearchView();
      expect(await screen.findByText('Réjouissez-vous dans le Seigneur')).toBeDefined();
    } finally {
      $localeSetting.set(prevLocale);
      $isMultilingualEnabled.set(prevMulti);
    }
  });

  it('renders all headings for passages with 3 or more headings', async () => {
    const { verses } = await import('./helpers/last-search');
    verses.set('MAT:5:13', 'You are the salt of the earth.');
    verses.set('MAT:5:14', 'You are the light of the world.');

    const threeHeadingPassage: ScoredPassage = {
      chunk: {
        id: 5001,
        book: 'MAT',
        start: [5, 1],
        end: [5, 16],
        headings: [
          [5, 1, 'The Beatitudes'],
          [5, 13, 'Salt of the Earth'],
          [5, 14, 'Light of the World'],
        ],
        text: 'Seeing the multitudes, he went up onto the mountain. You are the salt of the earth. You are the light of the world.',
      },
      score: 0.92,
      source: 'semantic',
    };

    retrieveSpy.mockResolvedValueOnce({
      query: 'salt and light',
      passages: [threeHeadingPassage],
      sources: { reference: [], lexical: [], semantic: [threeHeadingPassage] },
      parsedRefs: [],
    });

    renderSearchView({ isAiEnabled: false });
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'salt and light' } });
    fireEvent.submit(input.closest('form')!);

    expect(await screen.findByText('The Beatitudes')).toBeDefined();
    expect(await screen.findByText('Salt of the Earth')).toBeDefined();
    expect(await screen.findByText('Light of the World')).toBeDefined();
  });
});


