export function MindmapPaint({ prefix }: { prefix: string }) {
  return (
    <defs>
      <linearGradient id={`${prefix}RootGrad`} x2="100%" y2="100%">
        <stop offset="0%" stopColor="var(--diagram-root-start)" />
        <stop offset="100%" stopColor="var(--diagram-root-end)" />
      </linearGradient>
      <linearGradient id={`${prefix}BranchGrad`} x2="100%" y2="100%">
        <stop offset="0%" stopColor="var(--diagram-card)" />
        <stop offset="100%" stopColor="var(--diagram-card-sub)" />
      </linearGradient>
      <filter id={`${prefix}NodeShadow`} x="-15%" y="-20%" width="130%" height="150%">
        <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="var(--diagram-shadow)" floodOpacity="0.13" />
      </filter>
      <filter id={`${prefix}RootShadow`} x="-20%" y="-25%" width="140%" height="160%">
        <feDropShadow dx="0" dy="6" stdDeviation="9" floodColor="var(--diagram-root-start)" floodOpacity="0.27" />
      </filter>
    </defs>
  );
}
