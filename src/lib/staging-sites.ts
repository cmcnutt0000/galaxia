/**
 * staging site map - the admin-configured description of the sub-areas within
 * the single repository the staging/preview server clones.
 *
 * staging stages one git repo, so a "site" here is a sub-area *inside* that
 * repo: an Astro content-collections root, a pages root, and the URL prefix the
 * area is served under. this lets the preview/review UI turn a changed file
 * path into the preview URL it should open, without hardcoding any particular
 * project's directory layout or collection names.
 *
 * this module is client-safe: pure types, constants, a parser, and a path
 * mapper. it must not import anything server-only (no db, no settings-store).
 * the server reads the raw JSON via `getSetting("STAGING_SITES")` and passes it
 * through `parseStagingSites`; the client fetches the parsed list from an API.
 */

export interface StagingSite {
  /** human label shown in selectors, e.g. "Site", "Main site", "PD site". */
  label: string;
  /** Astro content-collections root, with trailing slash, e.g. "src/content/". */
  contentDir: string;
  /** Astro pages root, with trailing slash, e.g. "src/pages/". */
  pagesDir: string;
  /** URL prefix this area is served under: "" for root, or e.g. "/secondary". */
  urlBase: string;
}

/** the single-site default: a repo rooted at src/content/ and src/pages/. */
export const DEFAULT_STAGING_SITES: StagingSite[] = [
  { label: "Site", contentDir: "src/content/", pagesDir: "src/pages/", urlBase: "" },
];

/**
 * parse the stored JSON site list. on empty, malformed, or a list with no valid
 * entries, fall back to the single-site default rather than throwing - a bad
 * setting must never take the staging UI down.
 */
export function parseStagingSites(raw: string | undefined | null): StagingSite[] {
  if (typeof raw !== "string" || raw.trim() === "") return DEFAULT_STAGING_SITES;

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return DEFAULT_STAGING_SITES;
  }
  if (!Array.isArray(data)) return DEFAULT_STAGING_SITES;

  const sites: StagingSite[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (
      typeof e.label === "string" &&
      typeof e.contentDir === "string" &&
      typeof e.pagesDir === "string" &&
      typeof e.urlBase === "string"
    ) {
      sites.push({
        label: e.label,
        contentDir: e.contentDir,
        pagesDir: e.pagesDir,
        urlBase: e.urlBase,
      });
    }
  }

  return sites.length > 0 ? sites : DEFAULT_STAGING_SITES;
}

/** join a site's urlBase to a rest-of-path, normalising slashes. */
function joinUrl(urlBase: string, rest: string): string {
  const base = urlBase.replace(/\/+$/, ""); // drop any trailing slash on the base
  if (rest === "") return base === "" ? "/" : `${base}/`;
  const cleanRest = rest.replace(/^\/+/, "");
  return `${base}/${cleanRest}/`;
}

/**
 * map a changed repo file path to the preview URL it should open, using generic
 * Astro conventions (no hardcoded collection names, no per-project special
 * cases). returns null when the path is not a previewable page/content file.
 *
 * rules, per matching site:
 *  - `<pagesDir>/<rest>.astro` → `<urlBase>/<rest>/`; a dynamic route (rest
 *    contains "[") is skipped (null); a whole or trailing `index` segment is
 *    stripped so the root page maps to `<urlBase>/` (or "/").
 *  - `<contentDir>/<rest>.md|.mdx` → `<urlBase>/<rest>/`.
 *
 * when several sites' dirs would match (overlapping roots), the longest
 * matching dir wins - the more specific site.
 */
export function urlForPath(path: string, sites: StagingSite[]): string | null {
  if (typeof path !== "string" || path === "") return null;

  if (path.endsWith(".astro")) {
    const site = sites
      .filter((s) => s.pagesDir !== "" && path.startsWith(s.pagesDir))
      .sort((a, b) => b.pagesDir.length - a.pagesDir.length)[0];
    if (!site) return null;
    let rest = path.slice(site.pagesDir.length, path.length - ".astro".length);
    if (rest.includes("[")) return null; // dynamic route - no single URL
    rest = rest.replace(/(?:^|\/)index$/, ""); // whole or trailing index → root
    return joinUrl(site.urlBase, rest);
  }

  const ext = path.endsWith(".mdx") ? ".mdx" : path.endsWith(".md") ? ".md" : null;
  if (ext) {
    const site = sites
      .filter((s) => s.contentDir !== "" && path.startsWith(s.contentDir))
      .sort((a, b) => b.contentDir.length - a.contentDir.length)[0];
    if (!site) return null;
    const rest = path.slice(site.contentDir.length, path.length - ext.length);
    return joinUrl(site.urlBase, rest);
  }

  return null;
}
