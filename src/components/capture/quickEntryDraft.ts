import type { CaptureMention } from '../../lib/capture';
import { formatDate, today as currentDay } from '../../lib/dates';

export type CaptureDestination =
  | { kind: 'day'; dateIso: string }
  | { kind: 'note'; path: string };

export interface QuickEntryFileDraft {
  id: string;
  name: string;
  size?: number;
  file?: File;
  stagedId?: string;
  error?: string;
}

export interface QuickEntryDraftState {
  text: string;
  url: string;
  urlTitle: string;
  mentions: CaptureMention[];
  destination: CaptureDestination;
  files: QuickEntryFileDraft[];
}

export function createEmptyQuickEntryDraft(date: Date = currentDay()): QuickEntryDraftState {
  return {
    text: '',
    url: '',
    urlTitle: '',
    mentions: [],
    destination: { kind: 'day', dateIso: formatDate(date, 'YYYY-MM-DD') },
    files: [],
  };
}
