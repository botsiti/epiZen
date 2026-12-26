import { SearchVaultContext } from './workspace/searchContext';
import { EmbeddedSearch } from './workspace/EmbeddedSearch';
import { createContext, lazy, memo, Suspense, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { VaultFile } from '../lib/api';
import {
  findHeadingMatch,
  formatHeadingWikilinkLabel,
  headingLinkKey,
  resolveHeadingWikilink,
  type HeadingIndex,
} from '../lib/headingLinks';
import { markdownLinkTarget, linkResolver } from '../lib/links';
import { highlightInk, remarkHighlights } from '../lib/highlights';
import { findBlockMatch, getCachedNoteBlocks } from '../lib/blockLinks';
import { parseVaultUrl, remarkBlockIds, remarkCallouts, remarkWikilinks, urlTransform } from '../lib/markdown';
import { VaultImage } from './VaultImage';
import { openClicks } from './workspace/clicks';
import { BaseBlock } from './bases/BaseBlock';
const BaseDocument = lazy(() => import('./bases/BaseDocument').then((m) => ({ default: m.BaseDocument })));
import { ErrorBoundary } from './ErrorBoundary';
import { MermaidBlock } from './editor/MermaidBlock';
import { useBases } from './bases/context';
import { baseBlockOccurrence } from '../lib/bases/document';

// All note fragments in a render share the same immutable vault listing. Only link-bearing
// notes need the index, and switching vaults or refreshing the listing releases it.
const resolvers = new WeakMap<VaultFile[], ReturnType<typeof linkResolver>>();
function getResolver(files: VaultFile[]) {
  let resolve = resolvers.get(files);
  if (!resolve) {
    resolve = linkResolver(files);
    resolvers.set(files, resolve);
  }
  return resolve;
}
function resolveLink(target: string, files: VaultFile[], from: string) {
  return getResolver(files)(target, from);
}

const remarkPlugins = [remarkGfm, remarkCallouts, remarkHighlights, remarkWikilinks, remarkBlockIds];

export interface HeadingJump {
  heading?: string;
  blockId?: string;
  token: number;
}

interface Props {
  path: string; body: string; files: VaultFile[];
  vaultRoot?: string;
  headings?: HeadingIndex;
  texts?: ReadonlyMap<string, string>;
  scrollToHeading?: HeadingJump;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onChangeBase?: (before: string, after: string, occurrence: number) => Promise<void>;
  onRecoverBase?: (path: string, draft: string, problem: string) => void;
}
const Context = createContext<Props | undefined>(undefined);
const useNote = () => useContext(Context)!;
// Stable component types are essential: metadata refreshes must not remount an unsaved Base editor.
const components: Components = {
  pre: function MarkdownPre({ node, children }) {
    const { path, body, onOpenLink, onChangeBase, onRecoverBase } = useNote();
    const bases = useBases();
    const enabled = bases?.enabled !== false;
    const searchVault = useContext(SearchVaultContext);
    const code = node?.children[0], languages = code?.type === 'element' ? code.properties.className : undefined;
    if (searchVault && Array.isArray(languages) && languages.includes('language-query') && code?.type === 'element') {
      const query = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('').trim();
      return <ErrorBoundary label="Embedded search"><EmbeddedSearch vault={searchVault} query={query} onOpen={(target, newTab) => onOpenLink('/' + target, path, newTab)} /></ErrorBoundary>;
    }
    if (Array.isArray(languages) && languages.includes('language-mermaid') && code?.type === 'element') {
      const source = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('').replace(/\n$/, '');
      return <ErrorBoundary label="Mermaid diagram"><MermaidBlock source={source} /></ErrorBoundary>;
    }
    const language = Array.isArray(languages) && languages.includes('language-base') ? 'base' : Array.isArray(languages) && languages.includes('language-dataview') ? 'dataview' : undefined;
    if (language && (enabled || language === 'base') && code?.type === 'element') {
      const source = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('').replace(/\n$/, '');
      // epiBase's legacy compatibility is for TABLE queries; other Dataview blocks stay inert.
      if (language === 'dataview' && !/^\s*table\s/i.test(source)) return <pre>{children}</pre>;
      const occurrence = baseBlockOccurrence(body, source, node?.position?.start.offset ?? 0);
      return <ErrorBoundary label="This table"><BaseBlock source={source} language={language} path={path} onOpenLink={onOpenLink} onSaveSource={language === 'base' && onChangeBase ? (before, after) => onChangeBase(before, after, occurrence) : undefined} onRecover={(draft, problem) => (onRecoverBase ?? bases?.onRecover)?.(path, draft, `Unsaved embedded Base YAML. ${problem}`)} /></ErrorBoundary>;
    }
    return <pre>{children}</pre>;
  },
  p: function MarkdownParagraph({ node, children }) {
    const hasBase = node?.children.some((child) => child.type === 'element' && child.tagName === 'img' && /\.base$/i.test(parseVaultUrl(String(child.properties.src))?.target ?? ''));
    const blockId = typeof node?.properties?.dataBlockId === 'string' ? node.properties.dataBlockId : undefined;
    return hasBase ? <div className="note-base-embed" data-block-id={blockId}>{children}</div> : <p data-block-id={blockId}>{children}</p>;
  },
  mark({ node, children }) { const color = node?.properties?.dataHighlightColor; const hex = typeof color === 'string' ? color : undefined; return <mark className="note-highlight" style={hex ? { backgroundColor: hex, color: highlightInk(hex) } : undefined}>{children}</mark>; },
  span({ node, children, className }) { const color = node?.properties?.dataHighlightColor; return <span className={typeof color === 'string' ? 'note-colored-text' : className} style={typeof color === 'string' ? { color } : undefined}>{children}</span>; },
  a: function MarkdownLink({ href, children, node }) {
    const { path, body, vaultRoot, files, headings, texts, onOpenLink } = useNote();
    const link = parseVaultUrl(href);
    const markdown = markdownLinkTarget(href, path);
    const local = markdown ? resolveLink(markdown, files, path) : undefined;
    if (link?.kind === 'link' || local || /\.(md|base)$/i.test(markdown ?? '')) {
      const target = link?.target ?? markdown!;
      if (link?.kind === 'link') {
        const resolved = resolveHeadingWikilink(target, getResolver(files), path);
        const found = resolved.file;
        if (found?.kind === 'image') return <span className="wikilink-file">{children}</span>;
        const missingHeading = Boolean(
          found &&
          found.kind === 'note' &&
          resolved.heading &&
          headings &&
          !findHeadingMatch(headings.get(found.path), resolved.heading),
        );
        let missingBlock = false;
        let duplicateBlock = false;
        if (found && found.kind === 'note' && resolved.fragmentKind === 'block' && resolved.blockId) {
          const targetText = found.path === path ? (texts?.get(path) ?? body) : texts?.get(found.path);
          if (targetText !== undefined) {
            const match = findBlockMatch(getCachedNoteBlocks(vaultRoot, found.path, targetText), resolved.blockId);
            if (match.status === 'missing') missingBlock = true;
            else if (match.status === 'duplicate') duplicateBlock = true;
          }
        }
        const hasAlias = node?.properties?.dataWikilinkAlias === '1';
        const label = hasAlias ? children : formatHeadingWikilinkLabel(resolved);
        const missingFragment = missingHeading || missingBlock || duplicateBlock;
        const className = !found ? 'wikilink is-missing' : missingFragment ? 'wikilink is-missing-heading' : 'wikilink';
        const title = duplicateBlock
          ? `Duplicate block ID ^${resolved.blockId} — opens note`
          : missingBlock
            ? `Block ^${resolved.blockId} not found yet — opens note`
            : missingHeading
              ? 'Heading not found yet — opens note'
              : undefined;
        return (
          <a
            href="#"
            className={className}
            data-wikilink={target}
            data-missing-heading={missingFragment ? 'true' : undefined}
            title={title}
            {...openClicks((newTab) => onOpenLink(target, path, newTab))}
          >
            {label}
          </a>
        );
      }
      if (local?.kind === 'image') return <span className="wikilink-file">{children}</span>;
      return <a href="#" className={local ? 'wikilink' : 'wikilink is-missing'} data-wikilink={target} {...openClicks((newTab) => onOpenLink(target, path, newTab))}>{children}</a>;
    }
    return <a href={href} className="external" title={href} onClick={(event) => event.preventDefault()}>{children}</a>;
  },
  img: function MarkdownImage({ src, alt, width, node }) {
    const { path, files, onOpenLink, onRecoverBase } = useNote();
    const bases = useBases();
    const embed = parseVaultUrl(typeof src === 'string' ? src : undefined);
    if (embed?.kind !== 'embed') {
      const target = markdownLinkTarget(typeof src === 'string' ? src : undefined, path);
      const local = target && resolveLink(target, files, path);
      return local && local.kind === 'image' ? <VaultImage path={local.path} alt={alt ?? local.path} lazy /> : <span className="embed-missing">{alt}</span>;
    }
    const file = resolveLink(embed.target, files, path);
    if (file?.kind === 'image') return <VaultImage path={file.path} alt={alt ?? embed.target} width={width ? Number(width) : undefined} thumbWidth={width ? Math.min(2048, Number(width) * 2) : undefined} lazy />;
    if (file?.kind === 'base') return <ErrorBoundary label="This base"><Suspense fallback={null}><BaseDocument key={file.path} embedded path={file.path} from={path} defaultView={typeof node?.properties.dataBaseView === 'string' ? node.properties.dataBaseView : undefined} onOpenLink={onOpenLink} onRecover={onRecoverBase ?? bases?.onRecover} /></Suspense></ErrorBoundary>;
    return <EmbedLink target={embed.target} found={Boolean(file)} onOpen={(newTab) => onOpenLink(embed.target, path, newTab)} />;
  },
};
export const NoteMarkdown = memo(function NoteMarkdown({ path, body, vaultRoot, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase, onRecoverBase }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const consumedJumpRef = useRef<number | undefined>(undefined);
  const ctx = useMemo(
    (): Props => ({ path, body, vaultRoot, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase, onRecoverBase }),
    [path, body, vaultRoot, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase, onRecoverBase],
  );
  const rendered = useMemo(
    () => <Markdown remarkPlugins={remarkPlugins} urlTransform={urlTransform} components={components}>{body}</Markdown>,
    [body],
  );
  useEffect(() => {
    if (!scrollToHeading || !containerRef.current) return;
    if (consumedJumpRef.current === scrollToHeading.token) return;
    let target: HTMLElement | undefined;
    if (scrollToHeading.blockId) {
      const wantedId = scrollToHeading.blockId.trim().toLowerCase();
      const candidates = [...containerRef.current.querySelectorAll<HTMLElement>('[data-block-id]')];
      const matches = candidates.filter((el) => (el.dataset.blockId ?? '').trim().toLowerCase() === wantedId);
      if (matches.length === 1) target = matches[0];
    } else if (scrollToHeading.heading) {
      const wantedText = scrollToHeading.heading.trim().toLowerCase();
      const wantedKey = headingLinkKey(scrollToHeading.heading);
      const elements = [...containerRef.current.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
      target =
        elements.find((el) => (el.textContent ?? '').trim().toLowerCase() === wantedText)
        ?? (wantedKey ? elements.find((el) => headingLinkKey(el.textContent ?? '') === wantedKey) : undefined);
    }
    if (!target) return;
    consumedJumpRef.current = scrollToHeading.token;
    target.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    target.classList.add('is-heading-target');
    const timer = setTimeout(() => target.classList.remove('is-heading-target'), 1600);
    return () => {
      clearTimeout(timer);
      target.classList.remove('is-heading-target');
    };
  }, [scrollToHeading, body]);
  return <Context.Provider value={ctx}><div ref={containerRef} className="note-body" data-from-path={path}>{rendered}</div></Context.Provider>;
});
function EmbedLink({ target, found, onOpen }: { target: string; found: boolean; onOpen: (newTab: boolean) => void }): ReactNode {
  return <a href="#" className={found ? 'wikilink' : 'wikilink is-missing'} data-wikilink={target} {...openClicks(onOpen)}>{target}</a>;
}
