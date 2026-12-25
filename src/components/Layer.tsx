import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const PortalHostContext = createContext<HTMLElement | null>(null);

/**
 * Provides a modal-owned portal host for popovers rendered inside a dialog that constrains
 * focus or stacking (such as StudyNoteSheet).
 */
export function PortalHostProvider({
  host,
  children,
}: {
  host: HTMLElement | null;
  children: ReactNode;
}) {
  return <PortalHostContext.Provider value={host}>{children}</PortalHostContext.Provider>;
}

/**
 * Draws a menu or a dialog over the window, in the document's body (or an enclosing modal portal
 * host / explicit container). Inside a page, `position: fixed` would measure from the page's frame
 * (its `container-type` makes it the containing block), and a menu meant for the pointer would open
 * somewhere else, or off screen. Give the layer's root `periodic-layer` for the pages' tokens.
 */
export function Layer({
  children,
  container,
}: {
  children: ReactNode;
  container?: HTMLElement | null;
}) {
  const modalHost = useContext(PortalHostContext);
  return createPortal(children, container ?? modalHost ?? document.body);
}
