/** Pieces of the Sidi Bou Said scene, shared by the sign-in page and Home. Decorative: always aria-hidden. */

/** A branch of bougainvillea: leaves and magenta bracts. */
export function Bougainvillea({ className }: { className?: string }) {
  const flowers = [
    [30, 34, 11, "fill-bloom-500"],
    [50, 22, 9, "fill-bloom-400"],
    [18, 54, 8, "fill-bloom-400"],
    [66, 36, 10, "fill-bloom-500"],
    [44, 48, 8, "fill-bloom-300"],
    [84, 22, 7, "fill-bloom-400"],
    [98, 40, 6, "fill-bloom-300"],
  ] as const;
  return (
    <svg viewBox="0 0 120 80" aria-hidden focusable="false" className={className}>
      <path
        d="M4 70C30 56 58 30 116 18"
        className="fill-none stroke-leaf-700"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M58 30c6-10 18-12 22-10-4 8-14 12-22 10Z" className="fill-leaf-500" />
      <path d="M26 52c-2-10 6-18 12-18 0 8-6 16-12 18Z" className="fill-leaf-600" />
      <path d="M96 22c4-8 14-8 18-6-4 6-12 8-18 6Z" className="fill-leaf-500" />
      {flowers.map(([cx, cy, r, tone]) => (
        <g key={`${String(cx)}-${String(cy)}`} className={tone}>
          <circle cx={cx - r * 0.45} cy={cy - r * 0.2} r={r * 0.62} />
          <circle cx={cx + r * 0.45} cy={cy - r * 0.2} r={r * 0.62} />
          <circle cx={cx} cy={cy + r * 0.42} r={r * 0.62} />
          <circle cx={cx} cy={cy} r={r * 0.16} className="fill-petal" />
        </g>
      ))}
    </svg>
  );
}
