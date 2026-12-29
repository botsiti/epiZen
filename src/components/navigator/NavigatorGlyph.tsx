// One optical size for the sidebar, with open and selected states supplied by the row.
const shapes = {
  classic: <>
    <path d="M7.5 5h10m-10 5h10m-10 5h10" />
    <path d="M3 5h.2M3 10h.2M3 15h.2" strokeWidth="2.4" />
  </>,
  single: <>
    <rect x="2" y="3" width="16" height="14" rx="3" />
    <path d="M5.5 8h9m-9 4h6" />
  </>,
  dual: <>
    <path d="M7.5 3v14H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z" fill="currentColor" fillOpacity=".25" stroke="none" />
    <rect x="2" y="3" width="16" height="14" rx="3" />
    <path d="M7.5 3v14" />
  </>,
  notes: <>
    <rect x="2.25" y="5.25" width="15.5" height="12.25" rx="2.75" />
    <path d="M5 2.5h10M6 9.5h8M6 13h5" />
  </>,
  recent: <>
    <circle cx="10" cy="10" r="7.5" />
    <path d="M10 5.5V10l3 2" />
  </>,
  folder: <>
    <path className="nav-folder-fill" fill="currentColor"
      d="M1.5 6A2.5 2.5 0 0 1 4 3.5h3c1.6 0 2.3 2 3.8 2H16A2.5 2.5 0 0 1 18.5 8v6a2.5 2.5 0 0 1-2.5 2.5H4A2.5 2.5 0 0 1 1.5 14Z" />
    <path d="M2 7.75h16" />
  </>,
  tag: <path d="m8 2.75-2.5 14.5m9-14.5L12 17.25M3.5 7.25h14m-15 5.5h14" />,
  star: <path d="m10 2 2.42 5.02 5.58.83-4 3.94.95 5.56L10 14.72l-4.95 2.63L6 11.79 2 7.85l5.58-.83Z" />,
  compose: <>
    <path d="M9.5 4H5A2.5 2.5 0 0 0 2.5 6.5V15A2.5 2.5 0 0 0 5 17.5h8.5A2.5 2.5 0 0 0 16 15v-4.5" />
    <path d="m7.1 12.9.8-3 7.7-7.7a1.54 1.54 0 0 1 2.2 2.2l-7.7 7.7Z" />
  </>,
  search: <>
    <circle cx="8.5" cy="8.5" r="6" />
    <path d="m13 13 4.5 4.5" strokeWidth="2" />
  </>,
  searchFiles: <>
    <path d="M9.5 17.5H4.75a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2V7M6 6h5M6 9.5h1.5" />
    <circle cx="13" cy="12.75" r="3.5" />
    <path d="m15.6 15.35 2.65 2.65" strokeWidth="1.8" />
  </>,
  sort: <path d="M2.5 5h10m-10 5h7m-7 5h4m8-10v10.5m-3.25-3.25 3.25 3.25 3.25-3.25" />,
  back: <path d="m12.5 4-6 6 6 6" strokeWidth="2" />,
  forward: <path d="m7.5 4 6 6-6 6" strokeWidth="2" />,
  check: <path d="m3.75 10 4 4.25L16.25 5" strokeWidth="2" />,
  close: <path d="m5 5 10 10M5 15 15 5" strokeWidth="2" />,
};

export function NavigatorGlyph({ name, size = 17, filled }: { name: keyof typeof shapes; size?: number; filled?: boolean }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 20 20"
      fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
      {shapes[name]}
    </svg>
  );
}
