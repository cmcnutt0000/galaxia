/**
 * Edit validator — checks Astro file edits for common mistakes before they
 * break the preview server.
 *
 * The #1 failure mode: Claude adds a component to the template but forgets
 * the import in the frontmatter. This catches that and either warns or
 * auto-reverts.
 */

import { env } from "@/lib/env";

// HTML elements and built-in Astro things that don't need imports
const HTML_ELEMENTS = new Set([
  // Standard HTML (just the ones that start with uppercase when used as components)
  "Fragment",
  "slot",
  "Slot",
]);

// ---------------------------------------------------------------------------
// Astro file parser
// ---------------------------------------------------------------------------

/**
 * Parse an Astro file into frontmatter (JS) and template (HTML) sections.
 */
function parseAstroFile(content: string): {
  frontmatter: string;
  template: string;
} {
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) {
    return { frontmatter: "", template: content };
  }
  const frontmatter = fmMatch[1];
  const template = content.slice(fmMatch[0].length);
  return { frontmatter, template };
}

/**
 * Extract import identifiers from Astro frontmatter.
 * Handles:
 *   import Foo from "...";
 *   import { Foo, Bar } from "...";
 *   import { Foo as Baz } from "...";
 */
function extractImports(frontmatter: string): Set<string> {
  const imports = new Set<string>();

  // Default imports: import Foo from "..."
  const defaultPattern = /import\s+(\w+)\s+from\s+["']/g;
  let m;
  while ((m = defaultPattern.exec(frontmatter)) !== null) {
    imports.add(m[1]);
  }

  // Named imports: import { Foo, Bar as Baz } from "..."
  const namedPattern = /import\s*\{([^}]+)\}\s*from\s+["']/g;
  while ((m = namedPattern.exec(frontmatter)) !== null) {
    const names = m[1].split(",").map((n) => {
      const parts = n.trim().split(/\s+as\s+/);
      return parts[parts.length - 1].trim();
    });
    names.forEach((n) => {
      if (n) imports.add(n);
    });
  }

  return imports;
}

/**
 * Find PascalCase component usages in the Astro template.
 * Matches <ComponentName ... > and <ComponentName />
 * Filters out HTML elements and known non-component patterns.
 */
function extractComponentUsages(template: string): Set<string> {
  const usages = new Set<string>();

  // Match opening tags that start with uppercase: <Foo, <Foo.Bar
  const tagPattern = /<([A-Z]\w*)(?:\s|\/|>)/g;
  let m;
  while ((m = tagPattern.exec(template)) !== null) {
    const name = m[1];
    if (!HTML_ELEMENTS.has(name)) {
      usages.add(name);
    }
  }

  return usages;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Validate an Astro file for missing component imports.
 * Returns an array of warning strings (empty = no problems).
 */
export function validateAstroEdits(
  content: string,
  filePath: string
): string[] {
  const warnings: string[] = [];
  const { frontmatter, template } = parseAstroFile(content);
  const imports = extractImports(frontmatter);
  const usages = extractComponentUsages(template);

  for (const component of usages) {
    if (!imports.has(component)) {
      warnings.push(
        `Missing import: <${component}> is used in ${filePath} but not imported`
      );
    }
  }

  return warnings;
}

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

/**
 * Hit the preview dev server's root page and check for errors.
 * Returns { ok: true } if the page loads, or { ok: false, error: string }
 * if the server returns an error page or is unreachable.
 */
export async function healthCheckPreview(): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
}> {
  try {
    const res = await fetch(`${env.PREVIEW_SITE_URL}/`, {
      headers: { Accept: "text/html" },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const body = await res.text();
      // Astro dev server returns error pages with stack traces
      const errorMatch = body.match(
        /(?:ReferenceError|TypeError|SyntaxError|Error)[:\s]([^\n<]+)/
      );
      return {
        ok: false,
        status: res.status,
        error: errorMatch
          ? errorMatch[0].trim()
          : `HTTP ${res.status}`,
      };
    }

    // Even a 200 response might contain an Astro error overlay
    const body = await res.text();
    const errorMatch = body.match(
      /(?:ReferenceError|TypeError|SyntaxError)[:\s]([^\n<]+)/
    );
    if (errorMatch) {
      return {
        ok: false,
        status: 200,
        error: errorMatch[0].trim(),
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Preview server unreachable: ${(err as Error).message}`,
    };
  }
}
