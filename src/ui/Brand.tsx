export function BrandMark({ size = 22 }: { size?: number }) {
  // Three falling levels: water reaching the high ground last.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="5" width="18" height="3" rx="1.5" fill="#6fa3c1" />
      <rect x="7" y="11" width="14" height="3" rx="1.5" fill="#92bbd3" />
      <rect x="11" y="17" width="10" height="3" rx="1.5" fill="#c2d8e6" />
    </svg>
  );
}
