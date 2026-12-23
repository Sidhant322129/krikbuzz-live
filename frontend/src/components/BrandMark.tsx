interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Original Krikbuzz Live SVG brand mark:
 * Combines a crisp K-shaped geometric monogram, cricket ball seam arc,
 * and a live broadcast signal node.
 */
export function BrandMark({ size = 32, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="128" height="128" rx="30" fill="#080D16" />
      <rect x="3" y="3" width="122" height="122" rx="27" stroke="#26364A" strokeWidth="3" />
      <circle cx="64" cy="64" r="38" fill="#101925" stroke="#24D69A" strokeWidth="4" />
      <path d="M46 40V88" stroke="#F5F7FA" strokeWidth="8" strokeLinecap="round" />
      <path
        d="M79 42L52 64L81 86"
        stroke="#24D69A"
        strokeWidth="8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M35 50C44 58 46 70 37 82"
        stroke="#FB5B68"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeDasharray="3.5 4.5"
      />
      <circle cx="91" cy="37" r="6.5" fill="#24D69A" />
      <circle cx="91" cy="37" r="11.5" stroke="#24D69A" strokeWidth="2.2" strokeOpacity="0.45" />
    </svg>
  );
}
