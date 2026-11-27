/**
 * SahaAI brand — "The Helper's Roof": a person (head + arch) sheltered under a roof.
 * The mark draws in currentColor, so it's black on the yellow tile and yellow on dark tiles.
 * Geometry lives in lib/brand.js (also used by scripts/generate-brand-assets.mjs).
 */
import { LOGO_PATHS } from "../lib/brand";

export { LOGO_PATHS };

export function LogoMark({ size = "1em", title, ...rest }) {
  const { head, roof, arch, stroke } = LOGO_PATHS;
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      {...rest}
    >
      {title && <title>{title}</title>}
      <circle cx={head.cx} cy={head.cy} r={head.r} fill="currentColor" />
      <path d={roof} stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
      <path d={arch} stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The yellow tile with the mark (used in place of the old "S" badge). */
export function BrandTile({ className = "" }) {
  return (
    <span className={`brand-mark ${className}`.trim()}>
      <LogoMark size="80%" />
    </span>
  );
}

/** "SahaAI" with the heavier "Saha" and lighter "AI", as in the logo lockup. */
export function Wordmark() {
  return (
    <span className="brand-word">
      Saha<span className="brand-word-ai">AI</span>
    </span>
  );
}
