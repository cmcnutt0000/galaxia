/**
 * Organization identity + appearance.
 *
 * Client-safe: defaults + a window reader, no server imports. The values are
 * stored in `app_settings` (keys below) and edited in Admin → Appearance. The
 * root layout reads them server-side and injects the resolved config as
 * `window.__GALAXIA_ORG` before hydration, so client components render the right
 * name/appearance on first paint (see app/layout.tsx). Server components read
 * the settings directly via `getSetting`.
 */

export interface OrgConfig {
  /** Product/organization name shown in the header, login, and page title. */
  name: string;
  /** Short subtitle under the name (login page, page description). */
  tagline: string;
  /** Accent/primary color as a hex string, or "" to keep the built-in teal. */
  accent: string;
  /** Heading font family name (one of HEADING_FONTS), or "" for the default. */
  headingFont: string;
  /** Custom logo as an image URL or data: URI, or "" for the built-in mark. */
  logo: string;
}

export const ORG_DEFAULTS: OrgConfig = {
  name: "Galaxia",
  tagline: "Team operations, in one place",
  accent: "",
  headingFont: "",
  logo: "",
};

/**
 * OFL heading fonts offered in Admin, all loaded via next/font (self-hosted,
 * no external CDN). Empty value = the app default. Keep this list in sync with
 * the imports + HEADING_FONT_VARS map in app/layout.tsx.
 */
export const HEADING_FONTS = [
  { value: "", label: "Default (Space Grotesk)" },
  { value: "Archivo", label: "Archivo" },
  { value: "Bricolage Grotesque", label: "Bricolage Grotesque" },
  { value: "DM Sans", label: "DM Sans" },
  { value: "Fraunces", label: "Fraunces (serif)" },
  { value: "IBM Plex Sans", label: "IBM Plex Sans" },
  { value: "Instrument Sans", label: "Instrument Sans" },
  { value: "Inter", label: "Inter" },
  { value: "Lora", label: "Lora (serif)" },
  { value: "Manrope", label: "Manrope" },
  { value: "Outfit", label: "Outfit" },
  { value: "Playfair Display", label: "Playfair Display (serif)" },
  { value: "Plus Jakarta Sans", label: "Plus Jakarta Sans" },
  { value: "Sora", label: "Sora" },
  { value: "Work Sans", label: "Work Sans" },
];

/**
 * Font name → the CSS variable its next/font loader registers in app/layout.tsx.
 * Client-safe so the Admin font picker can render each choice in its own face.
 * The variables exist on <body> on every page; fonts load on first use.
 */
export const HEADING_FONT_CSS_VARS: Record<string, string> = {
  "": "var(--font-space-grotesk)",
  Archivo: "var(--font-archivo)",
  "Bricolage Grotesque": "var(--font-bricolage)",
  "DM Sans": "var(--font-dm-sans)",
  Fraunces: "var(--font-fraunces)",
  "IBM Plex Sans": "var(--font-ibm-plex)",
  "Instrument Sans": "var(--font-instrument)",
  Inter: "var(--font-inter)",
  Lora: "var(--font-lora)",
  Manrope: "var(--font-manrope)",
  Outfit: "var(--font-outfit)",
  "Playfair Display": "var(--font-playfair)",
  "Plus Jakarta Sans": "var(--font-plus-jakarta)",
  Sora: "var(--font-sora)",
  "Work Sans": "var(--font-work-sans)",
};

/** Read the injected org config on the client (falls back to defaults). */
export function readOrgConfig(): OrgConfig {
  if (typeof window !== "undefined") {
    const o = (window as unknown as { __GALAXIA_ORG?: Partial<OrgConfig> }).__GALAXIA_ORG;
    if (o) {
      return {
        name: o.name || ORG_DEFAULTS.name,
        tagline: o.tagline || ORG_DEFAULTS.tagline,
        accent: o.accent || ORG_DEFAULTS.accent,
        headingFont: o.headingFont || ORG_DEFAULTS.headingFont,
        logo: o.logo || ORG_DEFAULTS.logo,
      };
    }
  }
  return ORG_DEFAULTS;
}
