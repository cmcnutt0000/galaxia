/**
 * App logo. Renders the custom logo set in Admin → Appearance (an image URL or
 * data: URI) when present; otherwise a neutral orbital mark (a central body with
 * orbiting rings), inlined with `currentColor` so it inherits the surrounding
 * text colour and works on any surface or theme.
 */
"use client";

import { readOrgConfig } from "@/lib/org-config";

export default function Logo({ className = "" }: { className?: string }) {
  const { logo } = readOrgConfig();
  if (logo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logo} alt="" className={`${className} object-contain`} />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Logo"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    >
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="6" opacity="0.9" />
      <circle cx="12" cy="12" r="10" opacity="0.5" />
      <circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="6.3" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}
