/**
 * Best-effort link title fetcher.
 *
 * GET /api/link-meta?url=https://...  →  { title: string | null }
 *
 * Fetches the URL server-side (avoids browser CORS) and extracts its <title>.
 * Many auth-walled pages (e.g. private Google Docs) won't yield a useful title;
 * callers should fall back to a hostname-derived label and let the user edit it.
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { lookup } from "dns/promises";
import { isIP } from "net";

/** Loopback / private / link-local / CGNAT / cloud-metadata IP, incl. IPv6. */
function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const p = ip.split(".").map(Number);
    if (p[0] === 0 || p[0] === 127 || p[0] === 10) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 169 && p[1] === 254) return true; // link-local incl. 169.254.169.254
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT
    return false;
  }
  if (v === 6) {
    const h = ip.toLowerCase();
    if (h === "::1" || h === "::") return true;
    if (h.startsWith("fe80") || h.startsWith("fc") || h.startsWith("fd")) return true; // link-local + ULA
    const m = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped
    if (m) return isPrivateIp(m[1]);
    return false;
  }
  return false;
}

/** True when the hostname is internal by name or by numeric/encoded IP form. */
function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return true;
  // Numeric IPv4 encodings (decimal 2130706433, hex 0x7f000001) that bypass a
  // dotted-quad check but resolve to a private address.
  if (/^0x[0-9a-f]+$/.test(h) || /^\d+$/.test(h)) {
    const n = h.startsWith("0x") ? parseInt(h, 16) : parseInt(h, 10);
    if (Number.isFinite(n) && n >= 0 && n <= 0xffffffff) {
      return isPrivateIp([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
    }
  }
  if (isIP(h)) return isPrivateIp(h);
  return false;
}

/** Reject a URL whose host is internal by name OR resolves to a private IP. */
async function assertPublic(target: URL): Promise<boolean> {
  if (isBlockedHost(target.hostname)) return false;
  try {
    const addrs = await lookup(target.hostname, { all: true });
    return !addrs.some((a) => isPrivateIp(a.address));
  } catch {
    return false;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .trim();
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const raw = new URL(req.url).searchParams.get("url");
  if (!raw) return NextResponse.json({ error: "Missing url" }, { status: 400 });

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return NextResponse.json({ title: null });
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return NextResponse.json({ title: null });
  }

  try {
    // Follow redirects manually, re-validating every hop — otherwise a public
    // host could 302 to a private/metadata address that `redirect: "follow"`
    // would chase past the initial host check.
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      if (!(await assertPublic(target))) return NextResponse.json({ title: null });
      res = await fetch(target.toString(), {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; OperationsHUB/1.0)",
          Accept: "text/html,application/xhtml+xml",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        try {
          target = new URL(res.headers.get("location")!, target);
        } catch {
          return NextResponse.json({ title: null });
        }
        if (target.protocol !== "http:" && target.protocol !== "https:") {
          return NextResponse.json({ title: null });
        }
        continue;
      }
      break;
    }
    if (!res) return NextResponse.json({ title: null });
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.includes("text/html")) {
      return NextResponse.json({ title: null });
    }
    // Only read the head; titles live early in the document.
    const html = (await res.text()).slice(0, 100_000);
    const og = html.match(
      /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i
    );
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = decodeEntities(og?.[1] || titleTag?.[1] || "");
    return NextResponse.json({ title: title || null });
  } catch {
    return NextResponse.json({ title: null });
  }
}
