import type { StagedFileToken } from '../../lib/api';
import type { CaptureMention } from '../../lib/capture';
import { formatDate, today as currentDay } from '../../lib/dates';

export type CaptureDestination =
  | { kind: 'day'; dateIso: string }
  | { kind: 'note'; path: string };

export interface QuickEntryFileDraft {
  id: string;
  name: string;
  size?: number;
  staged?: StagedFileToken;
  error?: string;
}

export interface QuickEntryDraftState {
  batchId: string;
  requestId: string;
  text: string;
  url: string;
  urlTitle: string;
  mentions: CaptureMention[];
  destination: CaptureDestination;
  files: QuickEntryFileDraft[];
}

function makeId(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyQuickEntryDraft(date: Date = currentDay()): QuickEntryDraftState {
  return {
    batchId: makeId('batch'),
    requestId: makeId('cap'),
    text: '',
    url: '',
    urlTitle: '',
    mentions: [],
    destination: { kind: 'day', dateIso: formatDate(date, 'YYYY-MM-DD') },
    files: [],
  };
}
