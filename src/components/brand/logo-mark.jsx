"use client";

import { useId } from "react";
import { SPHERE_LEFT, SPHERE_LEFT_STOPS, SPHERE_RIGHT, SPHERE_RIGHT_STOPS } from "@/components/brand/signature-paths";

const stops = (colors) =>
  colors.map((c, i) => <stop key={c + i} offset={i / (colors.length - 1)} stopColor={c} />);

/** A per-instance id safe inside url(#…): two logos on one page (the sidebar and its phone menu) must not share gradients. */
export function useLogoId() {
  return `logo${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/**
 * The Signature sphere, as in the Signature Marketing logo (signature-logo.jsx):
 * its two blues, white rims and soft shadow (Dec 2026: this was an older
 * blue-and-purple sphere, unlike the logo in the sidebar). Drawn in a 64 x 64
 * box (centre 32, 32), for the wordmark on the sign-in and public pages.
 */
export function SphereGlyph({ id }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-L`} x1="0.15" y1="0" x2="0.55" y2="1">{stops(SPHERE_LEFT_STOPS)}</linearGradient>
        <linearGradient id={`${id}-R`} x1="0.3" y1="0" x2="0.7" y2="1">{stops(SPHERE_RIGHT_STOPS)}</linearGradient>
        <filter id={`${id}-shadow`} x="-10%" y="-10%" width="125%" height="125%">
          <feDropShadow dx="0.5" dy="0.7" stdDeviation="0.6" floodColor="#000" floodOpacity="0.35" />
        </filter>
      </defs>
      {/* The logo's sphere sits in 1…105 x 0…104 (at 1/8 scale); here 2…62. */}
      <g filter={`url(#${id}-shadow)`} transform="translate(2 2) scale(0.5769) translate(-1 0)">
        <g transform="scale(0.125)">
          <path d={SPHERE_LEFT} fill={`url(#${id}-L)`} stroke="#fff" strokeOpacity="0.45" strokeWidth="5" />
          <path d={SPHERE_RIGHT} fill={`url(#${id}-R)`} stroke="#fff" strokeOpacity="0.25" strokeWidth="5" />
        </g>
      </g>
    </>
  );
}
