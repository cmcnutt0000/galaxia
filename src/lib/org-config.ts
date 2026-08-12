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
  /** Accent/primary colour as a hex string, or "" to keep the built-in teal. */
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

/** OFL heading fonts offered in Admin. Empty value = the app default. */
export const HEADING_FONTS = [
  { value: "", label: "Default (Space Grotesk)" },
  { value: "Bricolage Grotesque", label: "Bricolage Grotesque" },
  { value: "Sora", label: "Sora" },
  { value: "Instrument Sans", label: "Instrument Sans" },
];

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
