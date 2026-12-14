import type { Tier } from '../../lib/quests';

export const tiers: readonly Tier[] = ['common', 'rare', 'epic', 'legendary'];
export const tierGuidance: Record<Tier, string> = {
  common: 'A small win you can finish in one sitting. Build momentum with a clear first step.',
  rare: 'A meaningful goal that takes a few focused sessions. Give it space in your week.',
  epic: 'A stretch that could change part of your life. It’s hard, but within reach if you break it into steps.',
  legendary: 'A rare turning point in your journey. Its lasting impact and sustained effort earn a larger reward.',
};
