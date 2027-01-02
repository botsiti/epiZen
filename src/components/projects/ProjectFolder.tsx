import { useId } from 'react';

/** A scaled drawing, including the engraving, so the folder takes its ink
 * from the current theme and stays sharp at Retina resolution. */
export function ProjectFolder({ archive }: { archive: boolean }) {
  const id = 'folio-' + useId().replace(/[^a-z0-9]/gi, '');
  const paint = (name: string) => 'url(#' + id + name + ')';
  const face = 'M107 124Q106 112 119 112H325Q338 112 335 125L317 211Q315 222 303 222H137Q125 222 123 210Z';
  return <svg viewBox="0 0 448 264" fill="none" className={'biz-folio' + (archive ? ' is-archive' : '')} aria-hidden="true">
    <defs>
      <linearGradient id={id + 'back'} x1="0" x2="0.3" y1="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".76"/><stop offset="1" stopColor="currentColor" stopOpacity=".12"/>
      </linearGradient>
      <linearGradient id={id + 'face'} x1=".2" x2=".8" y1="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".46"/><stop offset="1" stopColor="currentColor" stopOpacity=".07"/>
      </linearGradient>
      <linearGradient id={id + 'rim'} x1="0" x2=".7" y1="0" y2="1">
        <stop stopColor="var(--text)" stopOpacity=".8"/><stop offset=".46" stopColor="currentColor" stopOpacity=".55"/>
        <stop offset="1" stopColor="currentColor" stopOpacity=".18"/>
      </linearGradient>
      <linearGradient id={id + 'paper'} x1=".3" x2=".5" y1="0" y2="1">
        <stop stopColor="var(--text)" stopOpacity=".96"/><stop offset=".85" stopColor="currentColor" stopOpacity=".58"/>
      </linearGradient>
      <radialGradient id={id + 'shadow'}>
        <stop stopColor="var(--on-accent)" stopOpacity=".48"/><stop offset="1" stopColor="var(--on-accent)" stopOpacity="0"/>
      </radialGradient>
      <clipPath id={id + 'clip'}><path d={face}/></clipPath>
    </defs>
    <ellipse cx="224" cy="227" rx="157" ry="15" fill={paint('shadow')}/>
    <g transform="rotate(-5 222 132)">
      <path d="M119 206 103 83Q102 70 114 70H168C180 70 181 86 192 86H312Q323 86 323 99L312 206Z" fill={paint('back')} stroke={paint('rim')} strokeWidth="1.5"/>
      <g transform="rotate(-12 196 109)">
        <rect x="139" y="46" width="130" height="140" rx="9" fill="var(--palette-surface)" stroke={paint('rim')}/>
        <rect x="139" y="46" width="130" height="140" rx="9" fill={paint('face')}/>
        <path d="M155 66H203M155 76H244M155 85H222" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".8"/>
      </g>
      <g transform="rotate(13 243 124)">
        <rect x="177" y="34" width="131" height="150" rx="9" fill="var(--palette-bg)"/>
        <rect x="177" y="34" width="131" height="150" rx="9" fill={paint('paper')} stroke="var(--text)" strokeOpacity=".7"/>
        <g stroke="var(--on-accent)" strokeLinecap="round" opacity=".65">
          <path d="M193 53h42" strokeWidth="4"/>
          <path d="M193 66h89M193 74h74M193 82h84" strokeWidth="2"/>
          <circle cx="197" cy="100" r="4"/><path d="M207 100h47" strokeWidth="2"/>
        </g>
      </g>
      <path d={face} fill="var(--palette-surface)"/>
      <path d={face} fill={paint('face')}/>
      <g clipPath={paint('clip')} stroke="currentColor" strokeWidth="1">
        {Array.from({ length: 28 }, (_, i) =>
          <path key={i} opacity={.12 + i * .023} d={`M90 ${124 + i * 4} C180 ${238 - i * 3}, 210 ${62 + i * 8}, 358 ${172 - i * 1.65}`}/>)}
      </g>
      <path d={face} stroke={paint('rim')} strokeWidth="1.6"/>
      <path d="M119 114H323" stroke="var(--text)" strokeOpacity=".24" strokeWidth="1.5" strokeLinecap="round"/>
      <rect x="203" y="125" width="36" height="5" rx="2.5" fill="var(--palette-bg)" fillOpacity=".62" stroke={paint('rim')}/>
    </g>
  </svg>;
}
