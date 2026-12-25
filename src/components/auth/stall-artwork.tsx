/**
 * Flat market-stall artwork for the auth header band: striped awning,
 * stock boxes with yellow price tags on the table line. Kitchen table
 * palette only, no gradients. Decorative — hidden from assistive tech.
 */
export function StallArtwork({ className }: { className?: string }) {
  const stripes = Array.from({ length: 8 }, (_, i) => i);
  const boxes = Array.from({ length: 7 }, (_, i) => i);
  const tags = [0, 2, 4, 6];
  return (
    <svg viewBox="0 0 260 104" className={className} aria-hidden="true" focusable="false">
      <rect x="10" y="34" width="240" height="6" className="fill-brand-yellow" />
      {stripes.map((i) => (
        <rect key={i} x={18 + i * 28} y="40" width="28" height="16" className={i % 2 ? "fill-brand-yellow" : "fill-background"} />
      ))}
      <rect x="24" y="56" width="5" height="40" className="fill-background" />
      <rect x="231" y="56" width="5" height="40" className="fill-background" />
      <rect x="16" y="78" width="228" height="5" className="fill-primary" />
      {boxes.map((i) => (
        <rect key={i} x={34 + i * 28} y="64" width="20" height="14" rx="2" className="fill-brand-pale" />
      ))}
      {tags.map((i) => (
        <rect key={i} x={39 + i * 28} y="59" width="10" height="5" rx="1" className="fill-brand-yellow" />
      ))}
    </svg>
  );
}
