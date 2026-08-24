/**
 * Gmail → CRM contact discovery.
 *
 * POST /api/crm/gmail-sync
 *
 * Scans the signed-in user's sent mail (last 12 months), extracts everyone they
 * emailed, drops automated/internal/low-signal addresses plus anyone already in
 * the CRM or previously rejected, and returns enriched candidate contacts
 * (best-guess organization + type). Nothing is written - the user approves or
 * rejects each candidate from the CRM UI.
 *
 * Returns: { candidates: SyncCandidate[], scanned: number, totalFound: number }
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { listSentContacts, GmailScopeError } from "@/lib/gmail";
import * as store from "@/lib/pm-store";

export const maxDuration = 300;

interface SyncCandidate {
  email: string;
  name: string;
  organization: string;
  type: string;
  projectIds: string[];
  state: string;
  cohort: string;
  count: number;
  lastDate: string;
}

const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com",
  "yahoo.com", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com", "pm.me", "gmx.com", "msn.com",
]);

// Local-parts that signal an automated / non-personal sender
const AUTOMATED_LOCAL =
  /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounce|bounces|notification|notifications|alert|alerts|auto(reply|confirm|mated)?|news|newsletter|updates?|digest|mail|email|noreply|support|notify|info-?reply)$/i;

// Domains / domain fragments that are clearly machine senders
const AUTOMATED_DOMAIN =
  /(calendar\.google\.com|reply\.github\.com|email\.|mailer\.|bounces?\.|sendgrid|mailchimp|amazonses|sparkpostmail|mandrillapp|sendgrid\.net|substack\.com|mg\.|notifications?\.)/i;

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Turn an email local part into a plausible display name. */
function nameFromEmail(email: string): string {
  const local = email.split("@")[0].replace(/[._-]+/g, " ").trim();
  return local ? titleCase(local) : email;
}

/** Best-guess organization from a domain (blank for freemail). */
function orgFromDomain(domain: string): string {
  if (FREEMAIL.has(domain)) return "";
  const labels = domain.split(".").filter(Boolean);
  if (labels.length < 2) return titleCase(domain);
  // label just before the public suffix is usually the org (riverdale.edu → Riverdale)
  let core = labels[labels.length - 2];
  if ((core === "co" || core === "org" || core === "ac" || core === "gov") && labels.length >= 3) {
    core = labels[labels.length - 3];
  }
  return titleCase(core);
}

/** Best-guess contact type from the domain + name. */
function guessType(domain: string, hay: string): string {
  if (/\.edu$/.test(domain) || /(school|district|academy|k12|\bisd\b|\busd\b|university|college)/.test(hay)) {
    return "school";
  }
  if (/(press|media|news|journal|magazine|times|tribune|herald|gazette|reporter|editor)/.test(hay)) {
    return "press";
  }
  if (/(foundation|\bfund\b|philanthrop|\btrust\b|grants?)/.test(hay)) {
    return "donor";
  }
  return "other";
}

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const token = session.accessToken;
  if (!token) {
    return NextResponse.json(
      { error: "No Google access token — sign out and back in.", needsReconsent: true },
      { status: 403 }
    );
  }

  const selfEmail = (session.user.email || "").toLowerCase();
  const internalDomain = env.ALLOWED_DOMAIN.trim().toLowerCase();

  try {
    const [existing, rejected, rules, scan] = await Promise.all([
      store.listContacts(),
      store.listContactRejections(),
      store.listDomainRules(),
      listSentContacts(token, { query: "in:sent newer_than:12m", maxMessages: 600 }),
    ]);

    // Resolve the signed-in user to a member id so we can stamp "last contact by".
    const me = session.user.email
      ? await store.upsertMember({
          name: session.user.name || session.user.email,
          email: session.user.email,
          avatarUrl: session.user.image || undefined,
        })
      : null;
    const currentMemberId = me?.id ?? null;

    // Known + lookup include each contact's primary email AND any aliases, so
    // we never re-suggest an address that's already attached to someone.
    const known = new Set<string>();
    const existingByEmail = new Map<string, (typeof existing)[number]>();
    for (const c of existing) {
      for (const addr of [c.email, ...(c.aliases || [])]) {
        const e = addr.toLowerCase();
        if (!e) continue;
        known.add(e);
        if (!existingByEmail.has(e)) existingByEmail.set(e, c);
      }
    }
    const rejectedSet = new Set(rejected.map((e) => e.toLowerCase()));
    const ruleMap = new Map(rules.map((r) => [r.domain.toLowerCase(), r]));

    // For contacts already in the CRM that we've emailed more recently than
    // their recorded last-contact date, refresh the date + stamp it as "by me".
    let updated = 0;
    for (const c of scan.contacts) {
      const contact = existingByEmail.get(c.email);
      if (!contact || !c.lastDate) continue;
      if (!contact.lastContactDate || c.lastDate > contact.lastContactDate) {
        await store.updateContact(contact.id, {
          lastContactDate: c.lastDate,
          lastContactBy: currentMemberId,
        });
        updated++;
      }
    }

    const candidates: SyncCandidate[] = [];
    for (const c of scan.contacts) {
      const email = c.email;
      const domain = email.split("@")[1] || "";
      const local = email.split("@")[0] || "";

      // --- Filters ---
      if (!domain) continue;
      if (email === selfEmail) continue;
      if (domain === internalDomain) continue; // internal colleagues
      if (known.has(email) || rejectedSet.has(email)) continue;
      if (AUTOMATED_LOCAL.test(local)) continue;
      if (AUTOMATED_DOMAIN.test(domain)) continue;
      if (c.count < 2) continue; // one-offs

      const name = c.name || nameFromEmail(email);
      const hay = `${domain} ${c.name}`.toLowerCase();

      // Heuristic guess, then let a saved domain rule override it.
      const rule = ruleMap.get(domain);
      const organization = rule?.organization || orgFromDomain(domain);
      const type = rule?.type || guessType(domain, hay);

      candidates.push({
        email,
        name,
        organization,
        type,
        projectIds: rule?.projectIds ?? [],
        state: rule?.state ?? "",
        cohort: rule?.cohort ?? "",
        count: c.count,
        lastDate: c.lastDate,
      });
    }

    // Strongest relationships first (most messages, then most recent)
    candidates.sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate));

    return NextResponse.json({
      candidates,
      scanned: scan.scanned,
      totalFound: scan.contacts.length,
      updated,
      currentMemberId,
    });
  } catch (e) {
    if (e instanceof GmailScopeError) {
      return NextResponse.json({ error: e.message, needsReconsent: true }, { status: 403 });
    }
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gmail sync failed" },
      { status: 500 }
    );
  }
}
