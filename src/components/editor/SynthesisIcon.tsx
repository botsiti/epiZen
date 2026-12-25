export function SynthesisIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.6 13.4c-.1-1.3-.8-2-1.5-2.9a5.2 5.2 0 1 1 7.8 0c-.7.9-1.4 1.6-1.5 2.9z" />
      <path d="M8.2 15.8h3.6M9 18h2" />
    </svg>
  );
}

export function SynthesisTrigger({ onClick, active = false }: { onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      className={active ? 'synthesis-trigger is-active' : 'synthesis-trigger'}
      aria-label="Synthesize (⇧⌘K)"
      aria-expanded={active}
      aria-pressed={active}
      title="Synthesize (⇧⌘K)"
      data-testid="open-inline-synthesis"
      onClick={onClick}
    >
      <SynthesisIcon size={18} />
    </button>
  );
}
