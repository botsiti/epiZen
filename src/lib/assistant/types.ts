import { voiceSettings, type VoiceSettings } from './voice';
import type { Settings, VaultFile } from '../api';
import type { PracticeMode } from '../language/types';
import type { PeriodicRecognition, PeriodicSettings } from '../periodic';

export type AssistantProvider = 'codex' | 'openai';
export interface OpenLanguageRequest {
  date?: string;
  intent?: 'curriculum' | 'placement' | 'check' | 'exercise';
  mode?: PracticeMode;
  topic?: string;
}
export interface AssistantSettings {
  provider: AssistantProvider;
  voice: VoiceSettings;
  enabled: boolean;
  model: string;
  effort: 'default' | 'low' | 'medium' | 'high' | 'xhigh';
  inboxFolder: string;
}
export const DEFAULT_ASSISTANT: AssistantSettings = {
  provider: 'codex', voice: voiceSettings(undefined),
  inboxFolder: 'Inbox', enabled: false, model: 'gpt-6.1-sol', effort: 'default',
};
export interface AssistantContext {
  root: string;
  now: Date;
  files: VaultFile[];
  texts: ReadonlyMap<string, string>;
  currentPath?: string;
  dailyPath?: string;
  dailyAmbiguous?: boolean;
  calendarTimeZone?: string;
  questPresets?: Record<import('../quests').Tier, number>;
  questAreas?: readonly { name: string }[];
  languageFolder?: string;
  features?: { periodic: boolean; cbt: boolean; quests: boolean; library: boolean; calendar: boolean; language?: boolean };
  periodic: PeriodicSettings;
  recognition?: PeriodicRecognition;
  settings: AssistantSettings;
}
export interface ToolCall extends Record<string, unknown> { type: 'function_call'; call_id: string; name: string; arguments: string }
export type ResponseItem = Record<string, unknown>;
export interface NoteChange {
  artwork?: { url: string; path: string; embed: string };
  kind: 'note';
  root: string;
  path: string;
  before: string | null;
  after: string;
  description: string;
}
export interface CalendarChange {
  kind: 'calendar';
  timeZone?: string;
  avoidConflicts?: boolean;
  root: string;
  calendar: string;
  title: string;
  start: number;
  end: number;
  notes?: string;
  description: string;
}
export type AssistantChange = NoteChange | CalendarChange;
export interface ToolResult { openCalendar?: number; value?: unknown; change?: AssistantChange; openPath?: string; openCbt?: boolean; startCbt?: boolean; openLanguage?: OpenLanguageRequest }

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Record<string, unknown>;
}
export function assistantSettings(value: unknown): AssistantSettings {
  let saved: Record<string, unknown> = {};
  try { saved = object(value); } catch { /* A missing preference uses defaults. */ }
  const text = (key: 'model' | 'inboxFolder') => typeof saved[key] === 'string' && saved[key].trim() ? saved[key] : DEFAULT_ASSISTANT[key];
  return {
    provider: saved.provider === 'openai' || saved.provider === undefined && saved.enabled === true ? 'openai' : 'codex',
    voice: voiceSettings(saved.voice, saved.provider === 'openai' || saved.provider === undefined && saved.enabled === true ? 'openai' : 'local'),
    enabled: saved.enabled === true,
    effort: saved.effort === 'low' || saved.effort === 'medium' || saved.effort === 'high' || saved.effort === 'xhigh' ? saved.effort : 'default',
    model: text('model'), inboxFolder: text('inboxFolder'),
  };
}
export function vaultReviewSettings(settings: Settings, root: string): AssistantSettings {
  try {
    const vault = object(object(settings.vaults)[root]);
    return assistantSettings(vault.languageReview ?? vault.assistant);
  }
  catch { return { ...DEFAULT_ASSISTANT }; }
}
export function reviewPreferencesPatch(settings: Settings, root: string, assistant: AssistantSettings): Settings {
  let vaults: Record<string, unknown> = {}, vault: Record<string, unknown> = {};
  try { vaults = object(settings.vaults); vault = object(vaults[root]); } catch { /* A new vault has no preferences yet. */ }
  return { vaults: { ...vaults, [root]: { ...vault, languageReview: assistant } } };
}
