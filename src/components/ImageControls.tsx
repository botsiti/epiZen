import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { attachImageControls, type ImageTarget } from './imageControlsDom';

export function ImageControls({ path, from, to, children }: ImageTarget & { children: ReactNode }) {
  const frame = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => attachImageControls(frame.current!, { path, from, to }), [path, from, to]);
  return <span className="note-image-controls" ref={frame}>{children}</span>;
}
