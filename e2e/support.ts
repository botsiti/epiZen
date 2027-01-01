import { $, $$, browser, expect } from '@wdio/globals';
import { join } from 'node:path';
import { EVIDENCE } from './paths';
import { assertTestDesktop } from './desktop';

/** WKWebView's WebDriver option click can return without changing a native select.
 * For custom Select comboboxes, click the trigger and click the matching option; for native
 * selects, keep the input/change path used by Calendar, Habits and Bases journeys. */
export async function selectOption(selector: string, value: string) {
  const trigger = $(selector);
  await trigger.waitForEnabled();
  const isCustom = await browser.execute((css) => {
    const el = document.querySelector(css);
    return el?.getAttribute('role') === 'combobox';
  }, selector);
  if (isCustom) {
    await trigger.click();
    const listboxId = await trigger.getAttribute('aria-controls');
    const optionSelector = listboxId
      ? `[id="${listboxId}"] [role="option"][data-value="${value.replace(/"/g, '\\"')}"]`
      : `[role="listbox"] [role="option"][data-value="${value.replace(/"/g, '\\"')}"]`;
    const option = $(optionSelector);
    await option.waitForDisplayed();
    await option.click();
    await expect(trigger).toHaveAttribute('data-value', value);
    return;
  }
  await browser.execute((css, next) => {
    const element = document.querySelector<HTMLSelectElement>(css);
    if (!element || ![...element.options].some((option) => option.value === next)) throw new Error(`Missing option ${next} in ${css}`);
    element.value = next;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, value);
  await expect(trigger).toHaveValue(value);
}

/**
 * Same size on every machine, and no transitions or animations: macOS pauses them in a window
 * that isn't in front, so a screenshot could catch a chevron, a count or a card halfway.
 * `data-motion="off"` tells the periodic pages to show every move's end state at once.
 */
export async function prepareWindow() {
  assertTestDesktop();
  // A dedicated session can use its default display, including a hosted virtual
  // display. Honor an explicit monitor selection before showing any window.
  await browser.execute(async (displayName) => {
    const tauri = (window as unknown as { __TAURI__: {
      dpi: { PhysicalPosition: new (x: number, y: number) => unknown };
      window: {
        availableMonitors: () => Promise<{ name: string | null; position: { x: number; y: number }; scaleFactor: number }[]>;
        getCurrentWindow: () => { setPosition: (position: unknown) => Promise<void>; show: () => Promise<void> };
      };
    } }).__TAURI__;
    const current = tauri.window.getCurrentWindow();
    if (displayName) {
      const monitors = await tauri.window.availableMonitors();
      const target = monitors.find((monitor) => displayName === 'builtin' ? /built.?in|color lcd|retina/i.test(monitor.name ?? '') : monitor.name === displayName);
      if (!target) throw new Error(`Test display unavailable: ${displayName}`);
      await current.setPosition(new tauri.dpi.PhysicalPosition(target.position.x + Math.round(32 * target.scaleFactor), target.position.y + Math.round(48 * target.scaleFactor)));
    }
    await current.show();
  }, process.env.EPIZEN_TEST_DISPLAY ?? '');
  await browser.setWindowSize(1280, 820);
  // Keep WebKit painting without taking keyboard focus. Fully occluded macOS windows suspend
  // requestAnimationFrame, including graph layout and the driver's own animation waits.
  await browser.execute(async () => {
    const tauri = (window as unknown as { __TAURI__: { window: { getCurrentWindow: () => { setAlwaysOnTop: (value: boolean) => Promise<void> } } } }).__TAURI__;
    await tauri.window.getCurrentWindow().setAlwaysOnTop(true);
  });
  await browser.execute(() => {
    document.documentElement.dataset.motion = 'off';
    if (!document.getElementById('epizen-e2e-motion-off')) {
      const style = document.createElement('style');
      style.id = 'epizen-e2e-motion-off';
      style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
      document.head.append(style);
    }
  });
}

/**
 * Reloads the current app window and waits for the new document and Tauri bridge to finish
 * initializing before reapplying motion-off styles. Calling async Tauri window IPCs right
 * after `browser.refresh()` races WKWebView teardown and hangs until the 30s script timeout.
 */
export async function reloadWindow() {
  const token = `epizen-reload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await browser.execute((value) => {
    (window as unknown as { __epizenReloadToken?: string }).__epizenReloadToken = value;
  }, token);
  await browser.refresh();
  await browser.pause(150);
  await browser.setTimeout({ script: 5000 });
  try {
    await browser.waitUntil(
      async () => {
        try {
          return await browser.execute((previous) => {
            const win = window as unknown as { __epizenReloadToken?: string; __TAURI__?: unknown };
            return document.readyState === 'complete' && win.__epizenReloadToken !== previous && Boolean(win.__TAURI__);
          }, token);
        } catch {
          return false;
        }
      },
      { timeout: 15_000, interval: 100, timeoutMsg: 'Reloaded window did not become ready in time' },
    );
  } finally {
    await browser.setTimeout({ script: 30_000 });
  }
  await browser.execute(() => {
    document.documentElement.dataset.motion = 'off';
    if (!document.getElementById('epizen-e2e-motion-off')) {
      const style = document.createElement('style');
      style.id = 'epizen-e2e-motion-off';
      style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
      document.head.append(style);
    }
  });
}

/** Waits until the page has drawn its next frame, for a canvas that redraws on the next one. */
export async function nextFrame() {
  await browser.execute(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Synchronous scrolling: no WebDriver animation-frame wait in a non-focused desktop window. */
export async function scrollIntoView(selector: string) {
  await browser.execute((css) => {
    const element = document.querySelector(css);
    if (!element) throw new Error(`nothing matches ${css}`);
    element.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, selector);
}

/** Saves what the window shows to evidence/<name>.png. */
export async function screenshot(name: string) {
  await browser.saveScreenshot(join(EVIDENCE, `${name}.png`));
}

// Large expanded trees mount only the rows near the viewport. Scroll the real
// explorer in overlapping pages so navigation still goes through the sidebar.
export async function revealTreeRow(selector: string) {
  await $('.sidebar-explorer .tree').waitForExist();
  await browser.execute(async (css) => {
    const pane = document.querySelector<HTMLElement>('.sidebar-explorer')!;
    const painted = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    if (!pane.querySelector(css)) {
      pane.scrollTop = 0;
      await painted();
      while (!pane.querySelector(css)) {
        const top = pane.scrollTop;
        pane.scrollTop += Math.max(120, pane.clientHeight * 0.8);
        await painted();
        if (pane.scrollTop <= top) break;
      }
    }
    const row = pane.querySelector(css);
    if (!row) throw new Error(`Missing sidebar row after scrolling: ${css}`);
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    await painted();
  }, selector);
  await $(selector).waitForDisplayed();
}

/** Opens each folder in the sidebar unless it is open already. */
export async function openFolders(...paths: string[]) {
  for (const path of paths) {
    const selector = `[data-testid="tree-folder"][data-path="${path}"]`;
    await revealTreeRow(selector);
    const folder = $(selector);
    if ((await folder.getAttribute('data-open')) !== 'true') await folder.click();
  }
}

/** Opens a note from the sidebar and waits for it: its text, or the page of a daily, weekly or monthly note, or a rated note's media page. */
export async function openNote(path: string) {
  const selector = `[data-testid="tree-note"][data-path="${path}"]`;
  await revealTreeRow(selector);
  await $(selector).click();
  await waitForNote(path);
}

/** Waits until the main pane shows a note: its text, its periodic page or its media page. */
export async function waitForNote(path: string) {
  const editor = $(`[data-testid="note-editor"][data-path="${path}"]`);
  await browser.waitUntil(async () => await editor.isDisplayed() || await $(`[data-path="${path}"]:is([data-testid="note"],[data-testid="periodic"],[data-testid="media-page"])`).isDisplayed());
  // These journeys inspect the rendered reading view after opening a file.
  if (await editor.isDisplayed()) await editor.$('[data-testid="edit-done"]').click();
  await $(`[data-testid="note"][data-path="${path}"], [data-testid="periodic"][data-path="${path}"], [data-testid="media-page"][data-path="${path}"]`).waitForDisplayed();
}

/**
 * The sidebar folders a note sits in, outermost first, for `openFolders`. Open them just before
 * clicking the note: a folder open only because the selected note is in it closes when another is.
 */
export const foldersOf = (path: string) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** Navigate from the year actually shown. The display can follow today or a restored tab. */
export async function showReviewYear(year: number, view: 'summary' | 'review' = 'summary') {
  const title = $(view === 'summary' ? '.summaries-toolbar h2' : '.year-heading h1');
  await title.waitForDisplayed();
  const shown = Number(await title.getText());
  if (!Number.isInteger(shown) || shown < 1000 || shown > 9999) throw new Error('Missing review year');
  const step = shown < year ? 1 : -1;
  for (let cursor = shown; cursor !== year; cursor += step) {
    await $(`[aria-label="${step < 0 ? 'Previous' : 'Next'} ${view} year"]`).click();
    await expect(title).toHaveText(String(cursor + step));
  }
}

/** Shows a tab of the open daily, weekly or monthly page, such as "Note". */
export async function showTab(name: string) {
  await $(`[data-testid="tab"][data-tab="${name}"]`).click();
  await expect($(`[data-testid="tab"][data-tab="${name}"]`)).toHaveAttribute('aria-selected', 'true');
}

/**
 * Types into the note editor. This driver's key presses don't reach a contenteditable, so it
 * sends what macOS sends when a person types: an `insertText` edit at the cursor.
 */
export async function typeInEditor(text: string) {
  await $('[data-testid="editor"] .cm-content').click();
  await browser.execute((value) => {
    document.querySelector<HTMLElement>('[data-testid="editor"] .cm-content')?.focus();
    document.execCommand('insertText', false, value);
  }, text);
}

/** WebKit's document-level selectAll can select the page around a live preview
 * or skip decorated Markdown. Let CodeMirror handle the real Mac shortcut. */
export async function replaceEditorText(text: string, selector = '[data-testid="editor"] .cm-content') {
  await $(selector).waitForDisplayed();
  await browser.execute((target) => {
    const field = document.querySelector<HTMLElement>(target);
    if (!field) throw new Error('Editor unavailable');
    field.focus();
    const selectAll = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', metaKey: true, bubbles: true, cancelable: true });
    if (field.dispatchEvent(selectAll)) throw new Error('Editor did not handle Command-A');
  }, selector);
  await browser.execute((target, value) => {
    const field = document.querySelector(target), selection = document.getSelection();
    if (!field || !selection || selection.isCollapsed || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) {
      throw new Error('Expected the editor to own the selection');
    }
    if (!document.execCommand('insertText', false, value)) throw new Error('Editor rejected the replacement');
  }, selector, text);
}

/** Steps the sidebar calendar to a month, such as "August 2026". */
export async function showMonth(label: string) {
  // The folder tree can leave the sidebar scrolled below the calendar even when the month already matches.
  await browser.execute(() => document.querySelector('[data-testid="calendar"]')?.scrollIntoView({ block: 'start' }));
  const title = $('[data-testid="calendar-month"]');
  const [name, year] = label.split(' ');
  for (let i = 0; i < 120 && (await title.getText()) !== label; i += 1) {
    const [shownName, shownYear] = (await title.getText()).split(' ');
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const shown = Number(shownYear) * 12 + months.indexOf(shownName ?? '');
    const wanted = Number(year) * 12 + months.indexOf(name ?? '');
    await $(`[data-testid="calendar-${wanted < shown ? 'prev' : 'next'}"]`).click();
  }
  await expect(title).toHaveText(label);
}

export async function followLink(target: string) {
  await $(`[data-testid="note"] a[data-wikilink="${target}"], [data-testid="media-text"] a[data-wikilink="${target}"]`).click();
}

/** The tabs across the top of the main pane, left to right. */
export const workspaceTabs = () => $$('[data-testid="workspace-tab"]');
export const frontTab = () => $('[data-testid="workspace-tab"][data-active="true"]');
export async function tabTitles(): Promise<string[]> {
  return browser.execute(() => [...document.querySelectorAll('[data-testid="workspace-tab"]')].map((tab) => tab.getAttribute('data-title') ?? ''));
}

/**
 * Clicks with ⌘ held, with the middle button, or with the right one. This driver can't hold a key
 * through a click, so the page gets the event macOS would send it, as the right-click steps do.
 */
export async function clickAs(selector: string, how: 'meta' | 'middle' | 'right') {
  if (selector.startsWith('[data-testid="tree-note"]')) await revealTreeRow(selector);
  await browser.execute(
    (css, kind) => {
      const element = document.querySelector(css);
      if (!element) throw new Error(`nothing matches ${css}`);
      const box = element.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, clientX: box.left + Math.min(12, box.width / 2), clientY: box.top + box.height / 2 };
      if (kind === 'meta') element.dispatchEvent(new MouseEvent('click', { ...at, button: 0, metaKey: true }));
      else if (kind === 'middle') element.dispatchEvent(new MouseEvent('auxclick', { ...at, button: 1 }));
      else element.dispatchEvent(new MouseEvent('contextmenu', { ...at, button: 2 }));
    },
    selector,
    how,
  );
}

/**
 * The embedded driver's ElementClick (platform/executor.rs) calls el.focus() after el.click(),
 * undoing an onClick handler that moves focus to a text field. Match a real pointer click's
 * order for these controls: focus the button first, then let its click handler choose focus.
 */
export async function clickInPage(selector: string) {
  await browser.execute((css) => {
    const element = document.querySelector<HTMLElement>(css);
    if (!element) throw new Error(`nothing matches ${css}`);
    element.focus();
    element.click();
  }, selector);
}

/** Presses a workspace key, with Command by default or Control when requested. */
export async function pressCommand(key: string, options: { alt?: boolean; shift?: boolean; control?: boolean; target?: string } = {}) {
  await browser.execute(
    (letter, modifiers) => {
      const code = /^\d$/.test(letter) ? `Digit${letter}` : letter === ',' ? 'Comma' : `Key${letter.toUpperCase()}`;
      const element = modifiers.target ? document.querySelector(modifiers.target) : document.body;
      if (!element) throw new Error(`Missing shortcut target: ${modifiers.target}`);
      element.dispatchEvent(new KeyboardEvent('keydown', { key: modifiers.alt ? '∫' : letter, code, metaKey: !modifiers.control, ctrlKey: Boolean(modifiers.control), altKey: Boolean(modifiers.alt), shiftKey: Boolean(modifiers.shift), bubbles: true, cancelable: true }));
    },
    key,
    options,
  );
}

/**
 * A point over a dot of a graph's canvas whose note `accept`s, found the way a person finds one:
 * moving the pointer across until it turns into a hand, then pointing at each such dot in turn.
 */
export async function pointAtNode(selector: string, accept: (path: string) => boolean): Promise<{ x: number; y: number; path: string }> {
  const spots = await browser.execute((css) => {
    const canvas = document.querySelector<HTMLCanvasElement>(`${css} canvas`);
    if (!canvas) throw new Error(`no canvas in ${css}`);
    const box = canvas.getBoundingClientRect();
    const found: { x: number; y: number }[] = [];
    for (let y = box.top + 2; y < box.bottom; y += 4) {
      for (let x = box.left + 2; x < box.right; x += 4) {
        if (document.elementFromPoint(x, y) !== canvas) continue;
        canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', bubbles: true, clientX: x, clientY: y }));
        if (canvas.style.cursor === 'pointer' && !found.some((p) => Math.hypot(p.x - x, p.y - y) < 16)) found.push({ x, y });
      }
    }
    return found;
  }, selector);
  for (const spot of spots) {
    await browser.execute(
      (css, x, y) => document.querySelector(`${css} canvas`)?.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', bubbles: true, clientX: x, clientY: y })),
      selector,
      spot.x,
      spot.y,
    );
    await nextFrame();
    const path = (await $(selector).getAttribute('data-focus')) ?? '';
    if (path && accept(path)) return { ...spot, path };
  }
  throw new Error(`no dot in ${selector} for such a note, of ${spots.length} found`);
}

/** Clicks a graph's canvas at a point: a press there and a release, with ⌘ held when asked. */
export async function clickCanvas(selector: string, at: { x: number; y: number }, options: { meta?: boolean } = {}) {
  await browser.execute(
    (css, x, y, meta) => {
      const canvas = document.querySelector(`${css} canvas`);
      if (!canvas) throw new Error(`no canvas in ${css}`);
      const event = { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, metaKey: meta };
      canvas.dispatchEvent(new PointerEvent('pointerdown', { ...event, buttons: 1 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', event));
    },
    selector,
    at.x,
    at.y,
    Boolean(options.meta),
  );
}

/** Unpins and closes every tab but the one in front, and unpins that one too, as a person would. */
export async function closeOtherTabs() {
  for (let i = 0; i < 50; i += 1) {
    const other = await browser.execute(() => {
      const tab = [...document.querySelectorAll('[data-testid="workspace-tab"]')].find((t) => t.getAttribute('data-active') !== 'true');
      return tab ? { id: tab.getAttribute('data-tab-id') ?? '', pinned: tab.getAttribute('data-pinned') === 'true' } : null;
    });
    if (!other) break;
    const selector = `[data-testid="workspace-tab"][data-tab-id="${other.id}"]`;
    if (other.pinned) await $(`${selector} [data-testid="tab-pin"]`).click();
    await clickAs(selector, 'middle');
    await $(selector).waitForExist({ reverse: true });
  }
  if ((await frontTab().getAttribute('data-pinned')) === 'true') await frontTab().$('[data-testid="tab-pin"]').click();
  expect(await workspaceTabs().length).toBe(1);
}

/** Pins a tab by its title, from its menu. */
export async function pinTab(title: string) {
  const tab = `[data-testid="workspace-tab"][data-title="${title}"]`;
  await clickAs(tab, 'right');
  await expect($('[data-testid="tab-menu-pin"]')).toHaveText('Pin');
  await $('[data-testid="tab-menu-pin"]').click();
  await expect($(tab)).toHaveAttribute('data-pinned', 'true');
}

/** Opens or closes the right sidebar with its switch, unless it is that way already. */
export async function setRightSidebar(open: boolean) {
  const toggle = $('[data-testid="right-sidebar-toggle"]');
  if ((await toggle.getAttribute('aria-pressed')) !== String(open)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(open));
  if (open) await $('[data-testid="right-sidebar"]').waitForDisplayed();
  else await $('[data-testid="right-sidebar"]').waitForExist({ reverse: true });
}

/** Unfolds a panel of the right sidebar unless it is open already. */
export async function openPanel(panel: string) {
  const toggle = $(`[data-testid="panel-toggle"][data-panel="${panel}"]`);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Opens a menu of the library's toolbar (Covers or List, Sort, Filter, Properties) unless it is open. */
export async function openTool(name: string) {
  const button = $(`[data-testid="${name}"]`);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await $(`[data-testid="${name}-menu"]`).waitForDisplayed();
}

/** Closes a menu of the library's toolbar, as a second click on its word does. */
export async function closeTool(name: string) {
  const button = $(`[data-testid="${name}"]`);
  if ((await button.getAttribute('aria-expanded')) === 'true') await button.click();
  await $(`[data-testid="${name}-menu"]`).waitForExist({ reverse: true });
}

/** Turns a quick library filter on or off, leaving its menu open. */
export async function filterBy(selector: string) {
  await openTool('library-filter');
  await $(selector).click();
}

/** Adds one of the library's filters from "+ Filter" (kinds, genres, rating, released, cover); its pill opens to be set. */
export async function addFilter(name: string) {
  await openTool('filter-add');
  await $(`[data-testid="filter-add-item"][data-filter="${name}"]`).click();
  await $(`[data-testid="filter-${name}-menu"]`).waitForDisplayed();
}

/** Picks a choice in a filter's pill (opening it unless it is open), as a kind, a genre or a rating. */
export async function pickFilter(name: string, selector: string) {
  await openTool(`filter-${name}`);
  await $(selector).click();
}

/** Takes a filter away with its pill's ×. */
export async function removeFilter(name: string) {
  await $(`[data-testid="filter-remove"][data-filter="${name}"]`).click();
  await $(`[data-testid="filter-pill"][data-filter="${name}"]`).waitForExist({ reverse: true });
}

/** Shows the library as covers or as a list, from Covers or List, unless it is shown so already. */
export async function showLibraryAs(layout: 'covers' | 'list') {
  const library = $('[data-testid="library"]');
  if ((await library.getAttribute('data-layout')) === layout) return;
  await openTool('library-view-menu');
  await $(`[data-testid="library-view"][data-view="${layout}"]`).click();
  await expect(library).toHaveAttribute('data-layout', layout);
}
