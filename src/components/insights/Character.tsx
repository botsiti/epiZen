import { useMemo, type CSSProperties } from 'react';
import { formatDate } from '../../lib/dates';
import { lifeXp, progress, rankOf, sphereXp, streak } from '../../lib/home';
import { questSphereXp, questXp, TIERS, type QuestEntry } from '../../lib/quests';
import type { RewardSettings } from '../../lib/rewardRules';
import type { DayEntry } from '../../lib/rollup';
import { Spheres } from '../home/Spheres';
import { TierGem } from '../periodic/QuestTier';
import { tiers } from '../periodic/questTiers';
import { Ring } from '../periodic/charts';
import './character.css';

const amount = (xp: number) => xp.toLocaleString('en-US', { maximumFractionDigits: 2 });
const empty: DayEntry[] = [];

/** Character progress always spans the whole vault. Month controls below
 * change the quest log only, never the character's lifetime level. */
export function Character({ days = empty, quests, rewards, today }: {
  days?: DayEntry[]; quests: QuestEntry[]; rewards?: RewardSettings; today: Date;
}) {
  const profile = useMemo(() => {
    const net = questXp(quests, formatDate(today, 'YYYY-MM-DD'));
    return {
      level: progress(lifeXp(days, net)), run: streak(days, today),
      spheres: sphereXp(days, questSphereXp(quests), rewards),
      completed: quests.filter(entry => entry.quest.done),
    };
  }, [days, quests, rewards, today]);
  const { level, completed, spheres, run } = profile;
  return <section className="character" aria-label="Character progress">
    <div className="character-landscape">
      {Number.isFinite(level.xp) ? <>
        <div className="character-identity">
          <Ring size={82} width={3} value={level.share} max={1}>
            <span className="character-level">Level <strong>{level.level}</strong></span>
          </Ring>
          <div>
            <h2>{rankOf(level.level)}</h2>
            <p>{amount(level.left)} XP to level {level.level + 1}</p>
          </div>
        </div>
        <dl className="character-stats">
          <div><dt>Life XP</dt><dd>{amount(level.xp)}</dd></div>
          <div><dt>Quests done</dt><dd>{completed.length}</dd></div>
          <div><dt>Streak</dt><dd>{run.current} <small>{run.current === 1 ? 'day' : 'days'}</small></dd></div>
        </dl>
      </> : <p>Check quest rewards to restore the level calculation.</p>}
    </div>
    <div className="character-honours" aria-label="Completed quests by tier">
      {tiers.map(tier => {
        const count = completed.filter(q => q.quest.tier === tier).length;
        return <div key={tier} className="character-medal" style={{ '--gem': TIERS[tier].color } as CSSProperties} data-earned={count > 0}>
          <TierGem tier={tier} /><span>{tier}</span><strong>{count}</strong>
        </div>;
      })}
    </div>
    <details className="character-spheres" open>
      <summary>Life spheres <span aria-hidden="true">⌄</span></summary>
      <Spheres spheres={spheres} i={1} embedded />
    </details>
  </section>;
}
