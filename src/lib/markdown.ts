import type { Blockquote, Image, Link, Paragraph, PhrasingContent, Root, Text } from 'mdast';
// Brings in the `data.hName` / `data.hProperties` fields that remark-rehype reads.
import type {} from 'mdast-util-to-hast';
import { defaultUrlTransform } from 'react-markdown';
import { SKIP, visit } from 'unist-util-visit';
import { findWikilinks, type WikilinkMatch } from './links';
import { imageSize } from './imageEmbeds';

const LINK = 'wikilink:';
const EMBED = 'embed:';

export type VaultUrl = { kind: 'link' | 'embed'; target: string };

/**
 * Reads back the URLs that `remarkWikilinks` puts on link and image nodes. A note can also
 * spell one out by hand (`[x](wikilink:%E0)`); one that doesn't decode is not ours.
 */
export function parseVaultUrl(url: string | undefined): VaultUrl | undefined {
  const kind = url?.startsWith(LINK) ? 'link' : url?.startsWith(EMBED) ? 'embed' : undefined;
  if (!url || !kind) return undefined;
  try {
    return { kind, target: decodeURIComponent(url.slice(kind === 'link' ? LINK.length : EMBED.length)) };
  } catch {
    return undefined;
  }
}

/** react-markdown strips unknown URL schemes. Keep ours and sanitize the rest as usual. */
export function urlTransform(url: string): string {
  return parseVaultUrl(url) ? url : defaultUrlTransform(url);
}

/** Turns `[[links]]` and `![[embeds]]` in text into link and image nodes. Code stays as written. */
export function remarkWikilinks() {
  return (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent) => {
      if (!parent || index === undefined || parent.type === 'link') return;
      const links = findWikilinks(node.value);
      if (!links.length) return;

      const parts: PhrasingContent[] = [];
      let last = 0;
      for (const link of links) {
        if (link.index > last) parts.push({ type: 'text', value: node.value.slice(last, link.index) });
        parts.push(link.embed ? embedNode(link, node.position?.start.offset) : linkNode(link));
        last = link.index + link.length;
      }
      if (last < node.value.length) parts.push({ type: 'text', value: node.value.slice(last) });

      (parent.children as PhrasingContent[]).splice(index, 1, ...parts);
      return [SKIP, index + parts.length];
    });
  };
}

function linkNode(link: WikilinkMatch): Link {
  const destination = link.rawDestination ?? (link.heading ? `${link.target}#${link.heading}` : link.target);
  const label = link.alias ?? (link.heading ? [link.target, link.heading].filter(Boolean).join(' › ') : link.target);
  return {
    type: 'link',
    url: LINK + encodeURIComponent(destination),
    children: [{ type: 'text', value: label }],
    ...(link.alias ? { data: { hProperties: { dataWikilinkAlias: '1' } } } : {}),
  };
}

function embedNode(link: WikilinkMatch, offset?: number): Image {
  // Obsidian sizes embeds with `![[cover.svg|240]]` or `|240x240`.
  const { width, alt } = imageSize(link.alias);
  return {
    type: 'image',
    url: EMBED + encodeURIComponent(link.target),
    alt: alt || link.target,
    data: { hProperties: {
      ...(width ? { width } : {}),
      ...(offset === undefined ? {} : { dataEmbedOffset: offset + link.index, dataEmbedLength: link.length }),
      ...(/\.base$/i.test(link.target) && link.heading ? { dataBaseView: link.heading } : {}),
    } },
  };
}

const CALLOUT = /^\[!([\w-]+)\]([+-]?)[ \t]*/;

export interface CalloutMarker {
  /** Normalized lowercase callout type, e.g. `note`, `warning`, `tldr`. */
  type: string;
  /** Optional Obsidian fold indicator (`+` expanded, `-` collapsed, `''` none). */
  fold: '+' | '-' | '';
  /** UTF-16 length of the matched `[!type][+-]?[ \t]*` prefix. */
  matchLength: number;
}

/** Shared Obsidian callout prefix decoder used by both Reading mode and Live Preview. */
export function parseCalloutMarker(text: string): CalloutMarker | undefined {
  const match = CALLOUT.exec(text);
  if (!match) return undefined;
  const type = (match[1] ?? 'note').toLowerCase();
  const fold: CalloutMarker['fold'] = match[2] === '+' || match[2] === '-' ? match[2] : '';
  return { type, fold, matchLength: match[0].length };
}

/** Obsidian callouts: a blockquote whose first line is `[!type] Title`. */
export function remarkCallouts() {
  return (tree: Root) => {
    visit(tree, 'blockquote', (node: Blockquote) => {
      const first = node.children[0];
      if (first?.type !== 'paragraph') return;
      const head = first.children[0];
      if (head?.type !== 'text') return;
      const parsed = parseCalloutMarker(head.value);
      if (!parsed) return;

      const { type, matchLength } = parsed;
      head.value = head.value.slice(matchLength);
      const { title, rest } = splitFirstLine(first.children);
      const titleNode: Paragraph = {
        type: 'paragraph',
        children: hasText(title) ? title : [{ type: 'text', value: type[0]?.toUpperCase() + type.slice(1) }],
        data: { hName: 'div', hProperties: { className: ['callout-title'] } },
      };
      const restNodes: Paragraph[] = hasText(rest) ? [{ type: 'paragraph', children: rest }] : [];
      node.children.splice(0, 1, titleNode, ...restNodes);
      node.data = { hName: 'div', hProperties: { className: ['callout'], dataCallout: type } };
    });
  };
}

function splitFirstLine(children: PhrasingContent[]): { title: PhrasingContent[]; rest: PhrasingContent[] } {
  const title: PhrasingContent[] = [];
  for (const [i, child] of children.entries()) {
    if (child.type === 'break') return { title, rest: children.slice(i + 1) };
    if (child.type === 'text' && child.value.includes('\n')) {
      const at = child.value.indexOf('\n');
      title.push({ type: 'text', value: child.value.slice(0, at) });
      return { title, rest: [{ type: 'text', value: child.value.slice(at + 1) }, ...children.slice(i + 1)] };
    }
    title.push(child);
  }
  return { title, rest: [] };
}

const hasText = (nodes: PhrasingContent[]) => nodes.some((node) => node.type !== 'text' || node.value.trim());

const STANDALONE_BLOCK_ID = /^[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
const TERMINAL_BLOCK_ID = /([ \t]+)\^([A-Za-z0-9-]+)[ \t]*$/;

function setNodeBlockId(node: { data?: Record<string, unknown> }, id: string): void {
  const data = (node.data ??= {});
  const hProps = ((data.hProperties as Record<string, unknown> | undefined) ??= {});
  hProps.dataBlockId = id;
}

/**
 * Strips Obsidian `^block-id` markers from rendered headings, paragraphs, list items, tables,
 * and blockquotes/callouts, attaching `data-block-id` on the target element for smooth jumps.
 */
export function remarkBlockIds() {
  return (tree: Root) => {
    const attach = (children: Root['children']) => {
      for (let i = 0; i < children.length; i += 1) {
        const node = children[i]!;
        if (
          node.type === 'paragraph' &&
          node.children.length === 1 &&
          node.children[0]?.type === 'text'
        ) {
          const standalone = STANDALONE_BLOCK_ID.exec(node.children[0].value);
          if (standalone) {
            const prev = children[i - 1];
            if (prev) setNodeBlockId(prev as { data?: Record<string, unknown> }, standalone[1]!);
            children.splice(i, 1);
            i -= 1;
            continue;
          }
        }
        if (node.type === 'heading' || node.type === 'paragraph') {
          const last = node.children[node.children.length - 1];
          if (last?.type === 'text') {
            const m = TERMINAL_BLOCK_ID.exec(last.value);
            if (m) {
              last.value = last.value.slice(0, m.index);
              setNodeBlockId(node as { data?: Record<string, unknown> }, m[2]!);
            }
          }
        }
        if (node.type === 'list') {
          for (const item of node.children) {
            attach(item.children);
            const firstPara = item.children[0];
            const id = (firstPara?.data as { hProperties?: { dataBlockId?: string } } | undefined)?.hProperties?.dataBlockId;
            if (id) setNodeBlockId(item as { data?: Record<string, unknown> }, id);
          }
        }
        if (node.type === 'blockquote') {
          attach(node.children);
        }
      }
    };
    attach(tree.children);
  };
}
