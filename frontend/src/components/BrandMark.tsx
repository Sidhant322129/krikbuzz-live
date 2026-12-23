interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Original Krikbuzz Live SVG brand mark from Krikbuzz-Motion.html:
 * Emerald cricket ball with dashed lime seam and crisp geometric K glyph.
 */
export function BrandMark({ size = 34, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="20" cy="20" r="19" fill="#00844C" />
      <path
        d="M6 8Q10 28 32 34M9 6Q13 25 34 31"
        fill="none"
        stroke="#C5FF84"
        strokeWidth="2"
        strokeDasharray="2 2"
      />
      <path d="M17 7l1 12 11-12h-5l-3 4-.3-4M22 16l7 7h-6l-4-4" fill="#FFFFFF" />
    </svg>
  );
}
