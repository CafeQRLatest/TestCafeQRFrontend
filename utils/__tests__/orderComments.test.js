import { mergeRemarksAndDescription } from '../orderComments';

describe('mergeRemarksAndDescription', () => {
  it('shows the cancel reason once for a cancelled merged bill', () => {
    expect(mergeRemarksAndDescription(
      'Cancel reason: Hshs',
      'Merged bill MB-2026-0000001-HQ\nCancel reason: Hshs',
    )).toBe('Cancel reason: Hshs\nMerged bill MB-2026-0000001-HQ');
  });

  it('does not repeat an order note held in both fields', () => {
    expect(mergeRemarksAndDescription(
      'No onion\nCancel reason: Hshs',
      'No onion\nMerged bill MB-1\nCancel reason: Hshs',
    )).toBe('No onion\nCancel reason: Hshs\nMerged bill MB-1');
  });

  it('keeps description lines that are not in remarks', () => {
    expect(mergeRemarksAndDescription('No onion', 'Merged bill MB-1')).toBe('No onion\nMerged bill MB-1');
  });

  it('shows identical fields once', () => {
    expect(mergeRemarksAndDescription('Cancel reason: x', 'Cancel reason: x')).toBe('Cancel reason: x');
  });

  it('matches whole lines, not parts of one', () => {
    expect(mergeRemarksAndDescription('No onion please', 'No onion')).toBe('No onion please\nNo onion');
  });
});
