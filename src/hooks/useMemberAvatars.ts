"use client";

/**
 * Avatar lookup by email, for the places that know who someone is but don't
 * hold their member row - presence dots on a note, the Admin tab's user list.
 *
 * The map is module-level and loaded once, because both callers render per
 * row: a hook that fetched on its own would fire a request per note on screen.
 * Everyone shares the one load and re-renders together when it lands.
 */

import { useEffect, useState } from "react";
import * as store from "@/lib/pm-client";
import { memberAvatar, seedAvatar } from "@/lib/avatar";
import type { PMMember } from "@/types/pm";

type MemberMap = Map<string, PMMember>;

let cached: MemberMap | null = null;
let inflight: Promise<MemberMap> | null = null;
const listeners = new Set<(m: MemberMap) => void>();

function loadMembers(): Promise<MemberMap> {
  if (!inflight) {
    inflight = store
      .listMembers()
      .then((rows) => {
        cached = new Map(rows.map((m) => [m.email.toLowerCase(), m]));
        for (const fn of [...listeners]) fn(cached);
        return cached;
      })
      // A missing face is not worth an error state - the seeded default stands in.
      .catch(() => new Map<string, PMMember>());
  }
  return inflight;
}

/** Drop the cache and reload - call after someone changes their avatar. */
export function refreshMemberAvatars(): void {
  cached = null;
  inflight = null;
  void loadMembers();
}

/**
 * Returns `avatarFor(email, size)`. Falls back to the seeded default for an
 * address with no member row behind it, which is also what it returns on the
 * first render before the load lands.
 */
export function useMemberAvatars(): (email: string, size?: number) => string {
  const [map, setMap] = useState<MemberMap>(() => cached ?? new Map());

  useEffect(() => {
    const onLoad = (m: MemberMap) => setMap(new Map(m));
    listeners.add(onLoad);
    void loadMembers().then(onLoad);
    return () => {
      listeners.delete(onLoad);
    };
  }, []);

  return (email: string, size?: number) => {
    const member = map.get(email.toLowerCase());
    return member ? memberAvatar(member, size) : seedAvatar(email, size);
  };
}
