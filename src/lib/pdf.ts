/**
 * HTML → PDF via headless Chromium.
 *
 * On Vercel (serverless) it uses @sparticuz/chromium's bundled binary; locally
 * it falls back to an installed Chrome (or Edge on Windows, or whatever
 * PUPPETEER_EXECUTABLE_PATH points at). Server-only.
 */

import chromium from "@sparticuz/chromium";
import puppeteer, { type Browser } from "puppeteer-core";

// @sparticuz/chromium only runs on Linux (where Vercel executes). Key off the
// platform, not env vars - `.env.local` may carry a stale VERCEL=1 from an
// earlier `vercel env pull`, which would wrongly route local dev to the Linux
// binary. PUPPETEER_EXECUTABLE_PATH always wins if set.
const isServerless = process.platform === "linux";

const WINDOWS_EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

export async function launchBrowser(): Promise<Browser> {
  // Explicit override always wins, on any platform.
  const explicit = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (explicit) {
    return puppeteer.launch({ headless: true, executablePath: explicit });
  }

  if (isServerless) {
    return puppeteer.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true,
      defaultViewport: { width: 1200, height: 1600 },
    });
  }
  try {
    return await puppeteer.launch({ headless: true, channel: "chrome" });
  } catch {
    // fall through to Edge (always present on Windows 11)
  }
  try {
    return await puppeteer.launch({ headless: true, executablePath: WINDOWS_EDGE });
  } catch {
    throw new Error(
      "No local Chrome/Edge found for PDF rendering - set PUPPETEER_EXECUTABLE_PATH in .env.local"
    );
  }
}

/** Render an HTML string to a PDF buffer (US Letter, backgrounds on). */
export async function renderHtmlToPdf(browser: Browser, html: string): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    // Parse the HTML, then give remote assets (logos) a moment to load without
    // hanging forever on tracking pixels that never settle.
    await page.setContent(html, { waitUntil: "load", timeout: 15000 }).catch(() => {});
    await page.waitForNetworkIdle({ timeout: 5000 }).catch(() => {});
    const pdf = await page.pdf({
      format: "letter",
      printBackground: true,
      margin: { top: "0.5in", bottom: "0.5in", left: "0.5in", right: "0.5in" },
    });
    return Buffer.from(pdf);
  } finally {
    await page.close().catch(() => {});
  }
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
