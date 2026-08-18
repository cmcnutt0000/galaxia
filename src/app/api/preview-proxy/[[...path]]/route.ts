/**
 * Preview proxy — fetches pages from the Astro dev server on the droplet
 * and returns them. This solves the mixed content (HTTPS Galaxia → HTTP preview).
 *
 * Astro 5.x + Vite inline CSS as <style data-vite-dev-id="..."> tags in HTML,
 * so the CSS is already present. External CDN links (Google Fonts, Fontshare,
 * Phosphor Icons) are left as-is for the browser to load directly.
 *
 * For HTML pages, we:
 *   1. Inline any LOCAL <link rel="stylesheet"> (skip external CDN links)
 *   2. Inline Vite CSS module scripts that load CSS via JS
 *   3. Remove Vite HMR/dev-toolbar scripts (they need WebSocket)
 *   4. Remove remaining /@fs/ and /@vite/ module scripts
 *   5. Rewrite root-relative asset URLs to go through this proxy
 *
 * GET /api/preview-proxy/           → fetches http://PREVIEW_SITE_URL/
 * GET /api/preview-proxy/podcast/   → fetches http://PREVIEW_SITE_URL/podcast/
 * GET /api/preview-proxy/_astro/... → fetches static assets
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { isTrustedDevOrigin } from "@/lib/origins";

const PROXY_BASE = "/api/preview-proxy";

const ALLOWED_ORIGINS = [process.env.NEXTAUTH_URL].filter(Boolean) as string[];

function getAllowedOrigin(request: Request): string {
  const origin = request.headers.get("origin") || "";
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  // Allow this app's own Vercel preview deployments.
  if (origin.endsWith(".vercel.app")) return origin;
  // In dev the app may run on any localhost port (3000, 3002, …).
  if (isTrustedDevOrigin(origin)) return origin;
  return ALLOWED_ORIGINS[0] || origin;
}

/**
 * Fetch a Vite CSS module from the dev server and extract the raw CSS string.
 * Vite CSS modules look like:
 *   const __vite__css = "...actual css..."
 *   __vite__updateStyle(__vite__id, __vite__css)
 */
async function fetchViteCSSModule(moduleUrl: string): Promise<string | null> {
  try {
    const res = await fetch(moduleUrl, {
      headers: { Accept: "*/*" },
    });
    if (!res.ok) return null;

    const js = await res.text();

    // Extract CSS from: const __vite__css = "..."
    // The CSS is a JS string with escaped characters
    const match = js.match(/const __vite__css\s*=\s*"((?:[^"\\]|\\[\s\S])*)"/);

    if (!match) return null;

    // Unescape the JS string
    const css = match[1]
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");

    return css;
  } catch {
    return null;
  }
}

/**
 * Fetch a raw CSS file from the dev server (for <link rel="stylesheet"> tags).
 */
async function fetchCSSFile(cssUrl: string): Promise<string | null> {
  try {
    const res = await fetch(cssUrl, {
      headers: { Accept: "text/css,*/*" },
    });
    if (!res.ok) return null;
    return res.text();
  } catch {
    return null;
  }
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path?: string[] }> }
) {
  const session = await auth();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { path } = await params;
  const pathStr = path ? path.join("/") : "";

  // Preserve query string (Astro dev server uses ?v= for cache busting)
  const url = new URL(req.url);
  const isDebug = url.searchParams.has("_debug");
  // Strip debug param before forwarding to dev server
  url.searchParams.delete("_debug");
  const query = url.search || "";
  const targetUrl = `${env.PREVIEW_SITE_URL}/${pathStr}${query}`;

  try {
    const upstreamRes = await fetch(targetUrl, {
      headers: {
        Accept: req.headers.get("accept") || "*/*",
        "User-Agent": req.headers.get("user-agent") || "OperationsHUB-Preview-Proxy",
      },
    });

    const contentType =
      upstreamRes.headers.get("content-type") || "application/octet-stream";
    const body = await upstreamRes.arrayBuffer();

    // --- HTML: inline Vite CSS modules + rewrite URLs ---
    if (contentType.includes("text/html")) {
      let html = new TextDecoder().decode(body);

      // 1. Inline <link rel="stylesheet"> tags (Astro/Vite may use these)
      const linkPattern =
        /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/g;
      const linkTags: Array<{ fullTag: string; href: string }> = [];
      let match;
      while ((match = linkPattern.exec(html)) !== null) {
        linkTags.push({ fullTag: match[0], href: match[1] });
      }
      // Also match href before rel
      const linkPattern2 =
        /<link\s+[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/g;
      while ((match = linkPattern2.exec(html)) !== null) {
        if (!linkTags.some((t) => t.fullTag === match![0])) {
          linkTags.push({ fullTag: match[0], href: match[1] });
        }
      }

      // Only inline LOCAL stylesheet links (from the dev server).
      // External CDN links (Google Fonts, Fontshare, unpkg, etc.) must be
      // left as-is — the browser loads them directly over HTTPS.
      const localLinks = linkTags.filter(({ href }) => !href.startsWith("http"));

      const linkResults = await Promise.all(
        localLinks.map(async ({ fullTag, href }) => {
          const fullUrl = `${env.PREVIEW_SITE_URL}${href}`;
          const css = await fetchCSSFile(fullUrl);
          return { fullTag, css };
        })
      );

      for (const { fullTag, css } of linkResults) {
        if (css) {
          html = html.replace(fullTag, `<style>${css}</style>`);
        }
        // Keep the link tag if fetch failed — browser might still load it via proxy
      }

      // 2. Inline Vite CSS module script tags (all patterns)
      //    Broad match: any <script type="module" src="..."> containing css/style keywords
      const cssModulePattern =
        /<script\s+type="module"\s+src="((?:\/@fs\/|\/src\/|\/node_modules\/)[^"]*(?:lang\.css|type=style|\.css)[^"]*)"\s*><\/script>/g;
      const cssModules: Array<{ fullTag: string; srcUrl: string }> = [];
      while ((match = cssModulePattern.exec(html)) !== null) {
        cssModules.push({ fullTag: match[0], srcUrl: match[1] });
      }

      const cssResults = await Promise.all(
        cssModules.map(async ({ fullTag, srcUrl }) => {
          const fullUrl = `${env.PREVIEW_SITE_URL}${srcUrl}`;
          const css = await fetchViteCSSModule(fullUrl);
          return { fullTag, css };
        })
      );

      for (const { fullTag, css } of cssResults) {
        if (css) {
          html = html.replace(fullTag, `<style>${css}</style>`);
        } else {
          html = html.replace(fullTag, "");
        }
      }

      // 3. Remove Vite HMR client and dev toolbar scripts (they need WebSocket)
      html = html.replace(
        /<script\s+type="module"\s+src="\/@vite\/client"\s*><\/script>/g,
        ""
      );
      html = html.replace(
        /<script\s+type="module"\s+src="[^"]*dev-toolbar[^"]*"\s*><\/script>/g,
        ""
      );
      html = html.replace(
        /<script>window\.__astro_dev_toolbar__\s*=\s*\{[^}]*\}<\/script>/g,
        ""
      );

      // 4. Remove any remaining /@fs/ or /@vite/ script tags we didn't handle
      html = html.replace(
        /<script\s+type="module"\s+src="(?:\/@fs\/|\/@vite\/)[^"]*"\s*><\/script>/g,
        ""
      );

      // 4b. Inject replacement scripts for Astro client-side behavior.
      //     Vite module scripts (IntersectionObserver for animations, NavDrawer
      //     init, etc.) are stripped above since they need the Vite client.
      //     Inject minimal replacements so the page is usable.
      const clientFixScript = `<script>
        // Reveal scroll-animated elements (their IntersectionObserver script was stripped)
        document.querySelectorAll('.animate-fade-in,.animate-slide-up,.animate-slide-down,.animate-slide-left,.animate-slide-right,.animate-scale-in')
          .forEach(function(el){ el.classList.add('is-visible'); });

        // NavDrawer: open on corner/mobile menu click, close on backdrop/close/Escape.
        // Matches the bindings in packages/components/src/NavDrawer.astro.
        (function(){
          var backdrop = document.getElementById('navDrawerBackdrop');
          var panel = document.getElementById('navDrawerPanel');
          if(!backdrop || !panel) return;
          function open(){ backdrop.classList.add('open'); panel.classList.add('open'); document.body.style.overflow='hidden'; }
          function close(){ backdrop.classList.remove('open'); panel.classList.remove('open'); panel.classList.remove('searching'); document.body.style.overflow=''; }
          var corner = document.getElementById('cornerMenuBtn');
          var mobile = document.getElementById('mobileMenuBtn');
          var closeBtn = document.getElementById('navDrawerClose');
          if(corner) corner.addEventListener('click', open);
          if(mobile) mobile.addEventListener('click', open);
          if(closeBtn) closeBtn.addEventListener('click', close);
          backdrop.addEventListener('click', close);
          document.addEventListener('keydown', function(e){ if(e.key==='Escape' && panel.classList.contains('open')) close(); });
        })();
      </script>`;
      html = html.replace("</body>", clientFixScript + "</body>");

      // 5. Rewrite remaining root-relative URLs in attributes
      html = html.replaceAll(env.PREVIEW_SITE_URL, PROXY_BASE);
      html = html.replace(
        /((?:href|src|action|srcset)\s*=\s*["'])\/(?!api\/|\/)/g,
        `$1${PROXY_BASE}/`
      );

      // Rewrite url() in inline styles
      html = html.replace(
        /url\(\s*['"]?\/(?!api\/)/g,
        `url(${PROXY_BASE}/`
      );

      // Rewrite <base href="/"> if present
      html = html.replace(
        /<base\s+href=["']\/["']/g,
        `<base href="${PROXY_BASE}/"`
      );

      // Debug mode: return proxied HTML as plain text for inspection
      if (isDebug) {
        return new NextResponse(html, {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "no-cache, no-store",
          },
        });
      }

      return new NextResponse(html, {
        status: upstreamRes.status,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-cache, no-store",
        },
      });
    }

    // --- CSS: rewrite url() references ---
    if (contentType.includes("text/css")) {
      let css = new TextDecoder().decode(body);

      css = css.replace(
        /url\(\s*['"]?\/(?!api\/)/g,
        `url(${PROXY_BASE}/`
      );
      css = css.replaceAll(env.PREVIEW_SITE_URL, PROXY_BASE);

      return new NextResponse(css, {
        status: upstreamRes.status,
        headers: {
          "content-type": "text/css; charset=utf-8",
          "cache-control": "public, max-age=3600",
        },
      });
    }

    // --- JS: rewrite absolute URLs ---
    if (contentType.includes("javascript")) {
      let js = new TextDecoder().decode(body);
      js = js.replaceAll(env.PREVIEW_SITE_URL, PROXY_BASE);

      return new NextResponse(js, {
        status: upstreamRes.status,
        headers: {
          "content-type": contentType,
          "cache-control": "public, max-age=3600",
        },
      });
    }

    // --- Everything else (images, fonts, etc.): pass through ---
    return new NextResponse(body, {
      status: upstreamRes.status,
      headers: {
        "content-type": contentType,
        "cache-control":
          upstreamRes.headers.get("cache-control") ||
          "public, max-age=3600",
        "access-control-allow-origin": getAllowedOrigin(req),
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Preview proxy error: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
