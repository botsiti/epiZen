import {
  DEFAULT_STOREFRONT,
  SOURCE_OPTIONS,
  STOREFRONT_OPTIONS,
  type AlbumStorefront,
  type LibrarySources,
} from '../../lib/librarySources';
import { SOURCE_NAMES } from '../../lib/lookup';
import type { PodcastSettings } from '../../lib/podcasts';
import { KindMark } from '../library/marks';
import { Select } from '../Select';
import { SettingRow } from './SettingRow';

interface Props {
  sources: LibrarySources;
  storefront?: AlbumStorefront;
  podcasts: PodcastSettings;
  onSources: (sources: LibrarySources) => void;
  onStorefront?: (storefront: AlbumStorefront) => void;
  onPodcasts: (podcasts: PodcastSettings) => void;
}
export function LibraryPreferences({
  sources,
  storefront = DEFAULT_STOREFRONT,
  podcasts,
  onSources,
  onStorefront,
  onPodcasts,
}: Props) {
  return <>
    <section className="pref-group"><div className="pref-group-caption"><h3>Library sources</h3><p>Catalogues used for titles, metadata and cover artwork when adding media.</p></div>
      <div><div className="preferences-card">{([['album', 'Music albums'], ['film', 'Movies & series'], ['book', 'Books'], ['podcast', 'Podcasts']] as const).map(([kind, label]) =>
        <label className="preference-row source-row" key={kind}><span><KindMark kind={kind} />{label}</span>
          <Select
            aria-label={`${label} source`}
            data-testid={`settings-source-${kind}`}
            value={sources[kind]}
            onChange={(next) => onSources({ ...sources, [kind]: next })}
            align="end"
            options={SOURCE_OPTIONS[kind].map((source) => ({
              value: source,
              label: source === 'auto-album' ? 'Auto (iTunes → MusicBrainz)' : SOURCE_NAMES[source],
            }))}
          />
        </label>)}
        {onStorefront && (
          <SettingRow
            title="Album storefront"
            description="Region used first by iTunes album search. Japanese queries automatically check JP too."
          >
            <Select
              aria-label="Album storefront"
              data-testid="settings-album-storefront"
              value={storefront}
              onChange={(next) => onStorefront(next)}
              align="end"
              options={STOREFRONT_OPTIONS}
            />
          </SettingRow>
        )}
      </div>
        <p className="preferences-footnote">Auto searches iTunes first, then falls back to MusicBrainz and Wikipedia. iTunes lists podcast episodes; with Wikipedia, enter the episode title after choosing a show.</p>
      </div>
    </section>
    <section className="pref-group" data-testid="settings-podcasts"><div className="pref-group-caption"><h3>Podcast artwork</h3></div><div className="preferences-card">
      <SettingRow title="Artwork for new episodes" description="Uses the other artwork when your first choice is unavailable.">
        <Select
          aria-label="Artwork for new episodes"
          data-testid="settings-podcast-artwork"
          value={podcasts.artwork}
          onChange={(next) => onPodcasts({ artwork: next === 'episode' ? 'episode' : 'show' })}
          align="end"
          options={[
            { value: 'show', label: 'Show thumbnail' },
            { value: 'episode', label: 'Episode artwork' },
          ]}
        />
      </SettingRow>
    </div></section>
  </>;
}
