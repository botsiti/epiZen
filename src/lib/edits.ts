import { isMap, isScalar, parseDocument } from 'yaml';
import { parseDay, planDone } from './day';
import { splitBom } from './frontmatter';
import { lineEnding, textIdentity } from './text';

// The two changes a periodic page makes besides ticking a box. Each returns the note's new text,
// with every line it didn't mean to change byte for byte as it was, or throws and changes nothing.

const KEY = /^[\w-]+$/;
const YAML_KEYWORD = /^(?:null|~|true|false|yes|no|on|off|\.inf|-\.inf|\+\.inf|\.nan)$/i;

function formatYamlPropertyValue(value: string): string {
  if (!value) return '';
  if (
    value !== value.trim() ||
    /^[-?:,[\]{}#&*!|>'"%@`]/.test(value) ||
    /[:#[\]{}"'\t]/.test(value) ||
    YAML_KEYWORD.test(value)
  ) {
    return JSON.stringify(value);
  }
  return value;
}

/**
 * Sets one property in the note's frontmatter via YAML AST round-trip: rewrites only that
 * property's scalar (preserving inline `# comments`, line endings, and leading UTF-8 BOM), or
 * adds the line at the end of the block when absent. Rejects duplicate keys and structured or
 * multiline values (including blank-line-separated block lists). `''` empties the value.
 */
export function setProperty(text: string, key: string, value: string): string {
  if (!KEY.test(key)) throw new Error(`“${key}” isn't a property name Epizen writes.`);
  if (/[\r\n]/.test(value)) throw new Error('A property value is one line.');
  const { bom, body } = splitBom(text);
  const open = /^---(\r?\n)/.exec(body);
  if (!open) throw new Error('This note has no properties.');
  const eol = open[1]!;
  const offset = open[0].length;
  const closeMatch = /^---[ \t]*(?:\r?\n|$)/m.exec(body.slice(offset));
  if (!closeMatch) throw new Error("This note's properties never close.");
  const closePos = offset + closeMatch.index;
  const yamlRaw = body.slice(offset, closePos);
  const formatted = formatYamlPropertyValue(value);

  if (!yamlRaw.trim()) {
    const line = `${key}:${formatted ? ` ${formatted}` : ''}${eol}`;
    return bom + body.slice(0, closePos) + line + body.slice(closePos);
  }

  const doc = parseDocument(yamlRaw);
  if (doc.errors.some((err) => err.code === 'DUPLICATE_KEY')) {
    throw new Error(`“${key}” has duplicate definitions, so Epizen leaves it to the editor.`);
  }
  if (doc.errors.length || !isMap(doc.contents)) {
    throw new Error("This note's properties cannot be read safely, so Epizen leaves it to the editor.");
  }

  const matches = doc.contents.items.filter(
    (item) => isScalar(item.key) && String(item.key.value) === key,
  );
  if (matches.length > 1) {
    throw new Error(`“${key}” has duplicate definitions, so Epizen leaves it to the editor.`);
  }

  const pair = matches[0];
  if (!pair) {
    const closeLine = body.slice(closePos).split('\n', 1)[0] ?? '';
    const lineEol = closeLine.endsWith('\r') ? '\r\n' : eol;
    const prefix = yamlRaw.endsWith('\n') ? '' : lineEol;
    const line = `${prefix}${key}:${formatted ? ` ${formatted}` : ''}${lineEol}`;
    return bom + body.slice(0, closePos) + line + body.slice(closePos);
  }

  const keyRange = isScalar(pair.key) ? pair.key.range : undefined;
  if (!keyRange) throw new Error(`“${key}” isn't a plain value, so Epizen leaves it to the editor.`);
  const colonPos = yamlRaw.indexOf(':', keyRange[1]);
  if (colonPos < 0) throw new Error(`“${key}” isn't a plain value, so Epizen leaves it to the editor.`);

  let valueEnd = colonPos + 1;
  if (pair.value !== null && pair.value !== undefined) {
    if ('anchor' in pair.value && pair.value.anchor) {
      throw new Error(`“${key}” isn't a plain value, so Epizen leaves it to the editor.`);
    }
    const range = 'range' in pair.value ? pair.value.range : undefined;
    if (!isScalar(pair.value)) {
      const spansLines = range
        ? yamlRaw.slice(keyRange[0], range[1]).includes('\n')
        : true;
      if (spansLines) {
        throw new Error(`“${key}” holds more than one line, so Epizen leaves it to the editor.`);
      }
      throw new Error(`“${key}” isn't a plain value, so Epizen leaves it to the editor.`);
    }
    if (
      pair.value.type === 'BLOCK_LITERAL' ||
      pair.value.type === 'BLOCK_FOLDED' ||
      (range && yamlRaw.slice(range[0], range[1]).includes('\n'))
    ) {
      throw new Error(`“${key}” holds more than one line, so Epizen leaves it to the editor.`);
    }
    if (range) valueEnd = range[1];
  }

  const prevNl = yamlRaw.lastIndexOf('\n', keyRange[0]);
  const lineStart = prevNl < 0 ? 0 : prevNl + 1;
  const nextNl = yamlRaw.indexOf('\n', colonPos);
  const rawLineEnd = nextNl < 0 ? yamlRaw.length : nextNl;
  const lineEndNoCr = rawLineEnd > lineStart && yamlRaw[rawLineEnd - 1] === '\r' ? rawLineEnd - 1 : rawLineEnd;
  const afterVal = yamlRaw.slice(Math.min(valueEnd, lineEndNoCr), lineEndNoCr);
  const commentAt = afterVal.indexOf('#');
  const commentSuffix = commentAt >= 0 ? afterVal.slice(0) : '';
  const rewritten = `${key}:${formatted ? ` ${formatted}` : ''}${commentSuffix}`;
  return bom + body.slice(0, offset + lineStart) + rewritten + body.slice(offset + lineEndNoCr);
}

const TASK = /^[ \t]*[-*+][ \t]+\[[ xX]\]/;
const EMPTY_TASK = /^[ \t]*[-*+][ \t]+\[ \][ \t]*\r?$/;

/**
 * Adds `- [ ] #daily/<category> — <words>` to the note's Tasks section, after its last task and
 * the time listed under it. The template's empty `- [ ] ` is filled in rather than left above it.
 * With `minutes` (0 too, for a task the timer or the calendar is about to log time on) the line
 * ends in `[minutes::N]`. Optional `subtasks` are written immediately below as indented checklist items.
 */
export function addTask(text: string, categoryName: string, words: string, minutes?: number, subtasks?: readonly string[]): string {
  const category = textIdentity(categoryName);
  const label = words.trim();
  if (!/^[\p{L}\p{M}\p{N}_-]+$/u.test(category)) throw new Error('A category is one word, like code or sport.');
  if (!label) throw new Error('Say what the task is.');
  if (/[\r\n]/.test(label)) throw new Error('A task is one line.');
  const cleanedSteps: string[] = [];
  for (const rawStep of subtasks ?? []) {
    if (/[\r\n]/.test(rawStep)) throw new Error('A subtask is one line.');
    const trimmed = rawStep.trim();
    if (trimmed) cleanedSteps.push(trimmed);
  }
  const eol = lineEnding(text);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't add to it.");
  const lines = text.split(eol);
  const heading = lines.findIndex((line) => /^#{1,6}[ \t]+Tasks[ \t]*$/i.test(line));
  if (heading < 0) throw new Error('This note has no Tasks heading to add to.');

  // The section's last task, and the lines indented under it.
  let last = heading;
  for (let i = heading + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^#{1,6}[ \t]/.test(line)) break;
    if (TASK.test(line) || (last > heading && /^[ \t]+\S/.test(line))) last = i;
    else if (line.trim()) break;
  }
  const task = `- [ ] #daily/${category} — ${label}${minutes !== undefined && minutes >= 0 ? ` [minutes::${Math.round(minutes)}]` : ''}`;
  const stepLines = cleanedSteps.map((step) => `    - [ ] ${step}`);
  if (last > heading && EMPTY_TASK.test(lines[last] ?? '')) {
    lines.splice(last, 1, task, ...stepLines);
  } else {
    lines.splice(last + 1, 0, task, ...stepLines);
  }
  return lines.join(eol);
}

/**
 * Writes the day's plan done (the share of its tasks ticked) into its `done` property, as the
 * vault keeps it, after a change to its tasks. A note without properties, or whose `done` isn't a
 * plain value, is left as it is: the page shows the share either way.
 */
export function syncPlanDone(text: string): string {
  try {
    return setProperty(text, 'done', String(planDone(parseDay(text).tasks)));
  } catch {
    return text;
  }
}

const TLDR = /^>\s*\[!tldr\]/i;

/** Reads the day's `[!tldr]` summary directly without full YAML/task parsing. */
export function readTldrSummary(text: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => TLDR.test(line));
  if (start < 0) return '';
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').replace(/\r$/, '');
    if (!line.startsWith('>')) break;
    body.push(line.replace(/^>\s?/, ''));
  }
  const value = body.join('\n').trim();
  return value && value.toLowerCase() !== 'today' ? value : '';
}

/**
 * Sets the day's summary: the text of its `[!tldr]` callout, each line quoted, under the callout's
 * own title line. A note without the callout gets one after its properties. `''` empties it.
 */
export function setSummary(text: string, summary: string): string {
  const { bom, body: content } = splitBom(text);
  const eol = lineEnding(content);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");
  const lines = content.split(eol);
  const body = summary
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line, i, all) => line || (i > 0 && i < all.length - 1))
    .map((line) => (line ? `> ${line}` : '>'));
  const quoted = body.length ? body : ['> '];
  const at = lines.findIndex((line) => TLDR.test(line));
  if (at >= 0) {
    let end = at + 1;
    while (end < lines.length && (lines[end] ?? '').startsWith('>')) end += 1;
    lines.splice(at + 1, end - at - 1, ...quoted);
    return bom + lines.join(eol);
  }
  // After the properties, or at the very top.
  let top = 0;
  if ((lines[0] ?? '') === '---') {
    const close = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
    if (close > 0) top = close + 1;
  }
  lines.splice(top, 0, ...(top ? [''] : []), '> [!tldr]+ **Summary of the day:**', ...quoted, ...(top ? [] : ['']));
  return bom + lines.join(eol);
}
