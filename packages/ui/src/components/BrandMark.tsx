/** Soarli wordmark: heart instead of the dot on the i. */
export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <span className={`jw-wordmark ${className}`.trim()} aria-label="Soarli">
      Soarl
      <span className="jw-wordmark-i">
        ı
        <span className="jw-wordmark-heart" aria-hidden="true">
          ♥
        </span>
      </span>
    </span>
  );
}
