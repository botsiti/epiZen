import { useId, useState, type CSSProperties } from 'react';
import { TIERS, type Tier } from '../../lib/quests';
import { tiers, tierGuidance } from './questTiers';

/** One cut per tier. The shapes stay distinct without color. */
export function TierGem({ tier }: { tier: Tier }) {
  return <svg className="tier-gem" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
    {tier === 'common' && <><path d="M16 5 26 16 16 27 6 16Z" fill="currentColor" fillOpacity=".12"/><path d="m16 5 3 11-3 11-3-11Z" fill="currentColor" fillOpacity=".36"/></>}
    {tier === 'rare' && <><path d="M16 3 27 12 23 23 16 29 9 23 5 12Z" fill="currentColor" fillOpacity=".13"/><path d="m16 3 5 10-5 16-5-16Z" fill="currentColor" fillOpacity=".45"/><path d="m5 12 11 3 11-3"/></>}
    {tier === 'epic' && <><path d="M16 2 24 13 16 29 8 13Z" fill="currentColor" fillOpacity=".22"/><path d="M16 2v27L12 13Z" fill="currentColor" fillOpacity=".48"/><path d="m8 13 8 4 8-4M7 9l-5 4 4 9 6 4M25 9l5 4-4 9-6 4"/></>}
    {tier === 'legendary' && <><path d="M16 1 20 12 31 16 20 20 16 31 12 20 1 16 12 12Z" fill="currentColor" fillOpacity=".18"/><path d="m16 1 1 14 14 1-14 1-1 14-1-14-14-1 14-1Z" fill="currentColor"/><path d="m8 11-3-6 6 3m10 0 6-3-3 6M8 21l-3 6 6-3m10 0 6 3-3-6"/></>}
  </svg>;
}

interface Props {
  tier: Tier;
  presets?: Record<Tier, number>;
  disabled?: boolean;
  onPick: (tier: Tier, xp: number) => void;
}

export function QuestTier({ tier, presets, disabled, onPick }: Props) {
  const [hover, setHover] = useState<Tier>();
  const [focus, setFocus] = useState<Tier>();
  const id = useId();
  const current = hover ?? focus ?? tier;
  return <div className="quest-tier-field">
    <div className="quest-tiers" role="radiogroup" aria-label="Quest tier">
      {tiers.map((name, index) => {
        const xp = presets?.[name] ?? TIERS[name].xp;
        return <button type="button" key={name} role="radio" aria-checked={tier === name}
          className="quest-tier-chip" style={{ '--tier': TIERS[name].color } as CSSProperties}
          data-testid="quest-tier" data-tier={name} tabIndex={tier === name ? 0 : -1}
          disabled={disabled} onClick={() => onPick(name, xp)}
          onPointerEnter={() => setHover(name)} onPointerLeave={() => setHover(undefined)}
          onFocus={() => setFocus(name)} onBlur={() => setFocus(undefined)} aria-describedby={id + name}
          onKeyDown={event => {
            const dir = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
            if (!dir) return;
            event.preventDefault();
            const next = (index + dir + tiers.length) % tiers.length;
            setHover(undefined);
            const button = event.currentTarget.parentElement?.querySelectorAll('button')[next];
            button?.focus();
            button?.click();
          }}>
          <TierGem tier={name}/><span>{name}</span><small>{xp.toLocaleString('en-US')} XP</small>
        </button>;
      })}
    </div>
    <div className="quest-tier-description">
      {tiers.map(name => <span key={name} id={id + name} hidden={current !== name}>{tierGuidance[name]}</span>)}
    </div>
  </div>;
}
