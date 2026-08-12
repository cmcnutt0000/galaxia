"use client";

import { useState, useEffect, useCallback } from "react";
import { Eye, Users, TrendingUp, Globe } from "lucide-react";

interface AnalyticsSummary {
  totalPageviews: number;
  uniqueVisitors: number;
  activeNow: number;
  topPages: { url: string; views: number }[];
}

export default function AnalyticsWidget({
  onNavigate,
}: {
  onNavigate: () => void;
}) {
  const [data, setData] = useState<AnalyticsSummary | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch("/api/analytics?days=7");
      if (res.ok) setData(await res.json());
    } catch {}
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 30_000);
    return () => clearInterval(interval);
  }, [fetchData]);

  return (
    <div className="flex h-full flex-col p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-foreground">Analytics</h3>
        {data && data.activeNow > 0 && (
          <span className="text-[11px] font-semibold text-success">
            {data.activeNow} active
          </span>
        )}
      </div>

      {data ? (
        <>
          {/* Stats row */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div>
              <div className="flex items-center gap-1">
                <Eye className="h-3 w-3 text-hblue-500" />
                <span className="text-sm font-bold text-foreground">
                  {data.totalPageviews.toLocaleString()}
                </span>
              </div>
              <p className="text-[10px] text-muted">Views (7d)</p>
            </div>
            <div>
              <div className="flex items-center gap-1">
                <Users className="h-3 w-3 text-amber-500" />
                <span className="text-sm font-bold text-foreground">
                  {data.uniqueVisitors.toLocaleString()}
                </span>
              </div>
              <p className="text-[10px] text-muted">Unique</p>
            </div>
            <div>
              <div className="flex items-center gap-1">
                <TrendingUp className="h-3 w-3 text-muted" />
                <span className="text-sm font-bold text-foreground">
                  {Math.round(data.totalPageviews / 7).toLocaleString()}
                </span>
              </div>
              <p className="text-[10px] text-muted">Avg/day</p>
            </div>
          </div>

          {/* Top pages */}
          <div className="mt-3 flex-1 overflow-y-auto">
            <p className="mb-1 text-[10px] font-semibold text-muted">
              Top Pages
            </p>
            <div className="space-y-0.5">
              {data.topPages.slice(0, 6).map((page, i) => {
                let path = page.url;
                try {
                  path = new URL(page.url).pathname || "/";
                } catch {}
                return (
                  <div
                    key={i}
                    className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px]"
                  >
                    <Globe className="h-2.5 w-2.5 shrink-0 text-muted/40" />
                    <span className="flex-1 truncate text-foreground/80">
                      {path}
                    </span>
                    <span className="shrink-0 font-medium text-foreground">
                      {page.views}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Footer link */}
          <button
            onClick={onNavigate}
            className="mt-2 text-[11px] font-medium text-hblue-500 hover:text-hblue-600"
          >
            View full analytics →
          </button>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-xs text-muted">Loading...</p>
        </div>
      )}
    </div>
  );
}
