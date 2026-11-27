/**
 * Geometry of the SahaAI mark ("The Helper's Roof") in a 64×64 box: a head, a roof and an arch.
 * Shared by the React logo (components/BrandLogo.jsx) and scripts/generate-brand-assets.mjs.
 */
export const LOGO_PATHS = {
  head: { cx: 32, cy: 11, r: 5.4 },
  roof: "M8.5 36.5 L32 23 L55.5 36.5",
  arch: "M24.5 54.5 V47.5 A7.5 7.5 0 0 1 39.5 47.5 V54.5",
  stroke: 5,
};

export const BRAND_COLORS = { yellow: "#F2C331", ink: "#121512", dark: "#111110" };
