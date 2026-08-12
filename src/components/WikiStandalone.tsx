"use client";

import { useState, useEffect, useCallback } from "react";
import WikiView from "./WikiView";
import type { PMProject } from "@/types/pm";
import * as store from "@/lib/pm-client";

export default function WikiStandalone() {
  const [projects, setProjects] = useState<PMProject[]>([]);
  const [ready, setReady] = useState(false);

  const loadData = useCallback(async () => {
    await store.seedDemoData();
    const p = await store.listProjects();
    setProjects(p);
    setReady(true);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        Loading wiki...
      </div>
    );
  }

  return <WikiView projects={projects} />;
}
