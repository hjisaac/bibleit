import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import { SavedView, type SavedVerse } from '../src/components/SavedView';

vi.mock('../src/adapters/book-store', () => ({
  resolveVerseText: async () => 'For God so loved the world...',
}));

const mockVerses: SavedVerse[] = [
  {
    id: 'JHN.3.16',
    book: 'JHN',
    chapter: 3,
    verse: 16,
    savedAt: 1234567890,
  },
];

describe('SavedView Component', () => {
  it('renders saved verses and handles unsave directly without navigation', async () => {
    const handleOpen = vi.fn();
    const handleUnsave = vi.fn();

    render(
      <SavedView
        savedVerses={mockVerses}
        onOpenVerse={handleOpen}
        onUnsaveVerse={handleUnsave}
      />,
    );

    expect(screen.getByText('John 3:16')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('"For God so loved the world..."')).toBeTruthy());

    const unbookmarkBtn = screen.getByTitle('Remove from bookmarks');
    expect(unbookmarkBtn).toBeTruthy();
    expect(screen.getByText('Unsave')).toBeTruthy();

    // Clicking unbookmark should immediately call onUnsaveVerse without navigating
    fireEvent.click(unbookmarkBtn);
    expect(handleUnsave).toHaveBeenCalledWith(mockVerses[0]);
    expect(handleOpen).not.toHaveBeenCalled();
  });

  it('triggers onOpenVerse when tapping anywhere else on the card', () => {
    const handleOpen = vi.fn();

    render(
      <SavedView
        savedVerses={mockVerses}
        onOpenVerse={handleOpen}
      />,
    );

    fireEvent.click(screen.getByText('John 3:16'));
    expect(handleOpen).toHaveBeenCalledWith(mockVerses[0]);
  });

  it('renders clean unboxed empty state message when no verses are saved', () => {
    render(<SavedView savedVerses={[]} onOpenVerse={vi.fn()} />);

    expect(
      screen.getByText(/Tap the bookmark icon in search results or long-press a verse in the reader/i),
    ).toBeTruthy();
  });

  it('renders localized citation when switching language to French', async () => {
    const { $isMultilingualEnabled, $localeSetting } = await import('../src/stores/i18n');
    $isMultilingualEnabled.set(true);
    $localeSetting.set('fr');

    render(<SavedView savedVerses={mockVerses} onOpenVerse={vi.fn()} />);

    // Citation dynamically resolves to Jean 3:16 instead of static John 3:16
    expect(screen.getByText('Jean 3:16')).toBeTruthy();

    $localeSetting.set('en');
  });
});
