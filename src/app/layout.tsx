import type { Metadata } from "next";
import { Suspense } from "react";
import { Figtree, Literata } from "next/font/google";
import { Geist_Mono } from "next/font/google";
import {
  Space_Grotesk,
  Archivo,
  Bricolage_Grotesque,
  DM_Sans,
  Fraunces,
  IBM_Plex_Sans,
  Instrument_Sans,
  Inter,
  Lora,
  Manrope,
  Outfit,
  Playfair_Display,
  Plus_Jakarta_Sans,
  Sora,
  Work_Sans,
} from "next/font/google";
import PostHogProvider from "@/components/PostHogProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getSetting } from "@/lib/settings-store";
import { ORG_DEFAULTS, type OrgConfig } from "@/lib/org-config";
import "./globals.css";

/** Resolve the org identity/appearance from settings (server-side). */
async function loadOrgConfig(): Promise<OrgConfig> {
  const [name, tagline, accent, headingFont, logo] = await Promise.all([
    getSetting("ORG_NAME").catch(() => null),
    getSetting("ORG_TAGLINE").catch(() => null),
    getSetting("ORG_ACCENT").catch(() => null),
    getSetting("ORG_HEADING_FONT").catch(() => null),
    getSetting("ORG_LOGO").catch(() => null),
  ]);
  return {
    name: name || ORG_DEFAULTS.name,
    tagline: tagline || ORG_DEFAULTS.tagline,
    accent: accent || ORG_DEFAULTS.accent,
    headingFont: headingFont || ORG_DEFAULTS.headingFont,
    logo: logo || ORG_DEFAULTS.logo,
  };
}

const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
});

const literata = Literata({
  variable: "--font-literata",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Heading fonts - all OFL, loaded via next/font (self-hosted, no external CDN).
// Space Grotesk is the default (preloaded); the others are offered in Admin →
// Appearance with preload off, so unused choices only cost a @font-face rule
// and are fetched when actually selected. Keep in sync with HEADING_FONTS in
// lib/org-config.ts.
const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], preload: false });
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], preload: false });
const dmSans = DM_Sans({ variable: "--font-dm-sans", subsets: ["latin"], preload: false });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], preload: false });
const ibmPlex = IBM_Plex_Sans({
  variable: "--font-ibm-plex",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  preload: false,
});
const instrument = Instrument_Sans({ variable: "--font-instrument", subsets: ["latin"], preload: false });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], preload: false });
const lora = Lora({ variable: "--font-lora", subsets: ["latin"], preload: false });
const manrope = Manrope({ variable: "--font-manrope", subsets: ["latin"], preload: false });
const outfit = Outfit({ variable: "--font-outfit", subsets: ["latin"], preload: false });
const playfair = Playfair_Display({ variable: "--font-playfair", subsets: ["latin"], preload: false });
const plusJakarta = Plus_Jakarta_Sans({ variable: "--font-plus-jakarta", subsets: ["latin"], preload: false });
const sora = Sora({ variable: "--font-sora", subsets: ["latin"], preload: false });
const workSans = Work_Sans({ variable: "--font-work-sans", subsets: ["latin"], preload: false });

/** Map the configured heading-font name to its loaded CSS variable. */
const HEADING_FONT_VARS: Record<string, string> = {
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

export async function generateMetadata(): Promise<Metadata> {
  const org = await loadOrgConfig();
  return {
    title: org.name,
    description: `${org.name} - ${org.tagline}`,
  };
}

/**
 * Inline script to apply the theme class before first paint, preventing a
 * flash of wrong theme.
 *
 * This must always set a class. The stylesheet no longer carries a
 * prefers-color-scheme fallback - Tailwind's `dark:` variant is class-only, so
 * a media-query fallback would flip the CSS variables to dark while leaving
 * every `dark:` utility on its light value.
 */
const themeScript = `
(function() {
  var t = 'light';
  try {
    var s = localStorage.getItem('galaxia-theme');
    if (s === 'dark' || s === 'light') t = s;
    else if (s === 'system') t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch(e) {}
  document.documentElement.classList.add(t);
  document.documentElement.style.colorScheme = t;
})();
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Expose the Admin-configured collaboration server URL to the client before
  // hydration, so the Yjs hooks can read it at runtime (falls back to the
  // NEXT_PUBLIC_YJS_WS_URL build-time env var when unset).
  const yjsUrl =
    (await getSetting("YJS_WS_URL").catch(() => null)) ||
    process.env.NEXT_PUBLIC_YJS_WS_URL ||
    "";
  const yjsScript = `window.__GALAXIA_YJS_URL=${JSON.stringify(yjsUrl)};`;

  // Expose the org identity/appearance to client components before hydration.
  const org = await loadOrgConfig();
  const orgScript = `window.__GALAXIA_ORG=${JSON.stringify(org)};`;

  // Resolve the heading font + optional accent color from the org config.
  const headingFontVar = HEADING_FONT_VARS[org.headingFont] ?? HEADING_FONT_VARS[""];
  const rootStyle: React.CSSProperties = { ["--font-heading" as string]: headingFontVar };
  if (org.accent) (rootStyle as Record<string, string>)["--accent"] = org.accent;

  const fontVars = [
    figtree.variable,
    literata.variable,
    geistMono.variable,
    spaceGrotesk.variable,
    archivo.variable,
    bricolage.variable,
    dmSans.variable,
    fraunces.variable,
    ibmPlex.variable,
    instrument.variable,
    inter.variable,
    lora.variable,
    manrope.variable,
    outfit.variable,
    playfair.variable,
    plusJakarta.variable,
    sora.variable,
    workSans.variable,
  ].join(" ");

  return (
    <html lang="en" suppressHydrationWarning style={rootStyle}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: orgScript }} />
        <script dangerouslySetInnerHTML={{ __html: yjsScript }} />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className={`${fontVars} antialiased`}>
        <Suspense fallback={null}>
          <TooltipProvider delayDuration={300}>
            <PostHogProvider>{children}</PostHogProvider>
          </TooltipProvider>
        </Suspense>
      </body>
    </html>
  );
}
