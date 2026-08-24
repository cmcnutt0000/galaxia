"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  Monitor,
  Tablet,
  Smartphone,
  RefreshCw,
  ExternalLink,
  Loader2,
  AlertTriangle,
  Globe,
  ArrowRight,
  Maximize2,
  Minimize2,
  Play,
  Square,
} from "lucide-react";
import { Badge } from "./ui/badge";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Viewport = "desktop" | "tablet" | "mobile";
type ServerStatus = "stopped" | "starting" | "running" | "error";

interface PreviewPanelProps {
  /** Callback when fullscreen is toggled */
  onFullscreenChange?: (fullscreen: boolean) => void;
  /** Whether the panel is in fullscreen mode */
  fullscreen?: boolean;
  /** Initial path to navigate to (e.g. "/podcast") */
  initialPath?: string;
  /** Whether there are staged changes (shows indicator) */
  hasChanges?: boolean;
  /** Production URL for comparison */
  productionUrl?: string;
}

// ---------------------------------------------------------------------------
// Viewport dimensions
// ---------------------------------------------------------------------------

const VIEWPORTS: Record<Viewport, { width: string; label: string }> = {
  desktop: { width: "100%", label: "Desktop" },
  tablet: { width: "768px", label: "Tablet" },
  mobile: { width: "375px", label: "Mobile" },
};

// The preview URL is fetched from the server (points to the droplet's Astro dev server)
// Falls back to localhost for local development

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function PreviewPanel({
  onFullscreenChange,
  fullscreen = false,
  initialPath = "/",
  hasChanges = false,
  productionUrl = "",
}: PreviewPanelProps) {
  const [serverStatus, setServerStatus] = useState<ServerStatus>("stopped");
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [path, setPath] = useState(initialPath);
  const [pathInput, setPathInput] = useState(initialPath);
  const [showComparison, setShowComparison] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [previewBaseUrl, setPreviewBaseUrl] = useState<string>("/api/preview-proxy");
  const [prodBaseUrl, setProdBaseUrl] = useState<string>(productionUrl);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [iframeLoading, setIframeLoading] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prodIframeRef = useRef<HTMLIFrameElement>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  // The URL the preview iframe is actually mounted with. Decoupled from `path`
  // so that updating `path` from *in-iframe* navigation (link clicks) doesn't
  // force a redundant reload - only intentional loads (toolbar, refresh,
  // initialPath, base-url resolve) bump iframeKey and re-point this.
  const mountedSrcRef = useRef<string>(`/api/preview-proxy${initialPath}`);
  // Latest path, readable inside stable callbacks without re-subscribing.
  const pathRef = useRef(path);

  // -------------------------------------------------------------------------
  // Fetch preview URL config from server
  // -------------------------------------------------------------------------

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/preview-config");
        if (res.ok) {
          const data = await res.json();
          if (data.previewSiteUrl) setPreviewBaseUrl(data.previewSiteUrl);
          if (data.productionUrl) setProdBaseUrl(data.productionUrl);
        }
      } catch {
        // Fall back to defaults
      }
    })();
  }, []);

  // -------------------------------------------------------------------------
  // Check dev server status
  // -------------------------------------------------------------------------

  const checkServerStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/dev-server");
      if (res.ok) {
        const data = await res.json();
        setServerStatus(data.healthy ? "running" : data.status);
      }
    } catch {
      setServerStatus("stopped");
    }
  }, []);

  // Poll server status every 5 seconds
  useEffect(() => {
    checkServerStatus();
    pollRef.current = setInterval(checkServerStatus, 5000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [checkServerStatus]);

  // Keep pathRef in sync for use inside stable callbacks (e.g. onLoad).
  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  // (Re)load the iframe to initialPath when it changes, and once the real
  // preview base URL resolves from /api/preview-config. setPreviewBaseUrl to
  // the same default string is a no-op (React bails), so on the normal path
  // this runs once on mount.
  useEffect(() => {
    const normalized = initialPath.startsWith("/")
      ? initialPath
      : `/${initialPath}`;
    setPath(normalized);
    setPathInput(normalized);
    mountedSrcRef.current = `${previewBaseUrl}${normalized}`;
    setPreviewError(null);
    setIframeKey((k) => k + 1);
  }, [initialPath, previewBaseUrl]);

  // -------------------------------------------------------------------------
  // Start / stop dev server
  // -------------------------------------------------------------------------

  const startServer = useCallback(async () => {
    setServerStatus("starting");
    try {
      const res = await fetch("/api/dev-server?action=start", { method: "POST" });
      const data = await res.json();
      setServerStatus(data.status === "running" ? "running" : "starting");
      // Give it a moment then check again
      setTimeout(checkServerStatus, 3000);
    } catch {
      setServerStatus("error");
    }
  }, [checkServerStatus]);

  const stopServer = useCallback(async () => {
    try {
      await fetch("/api/dev-server?action=stop", { method: "POST" });
      setServerStatus("stopped");
    } catch {
      // ignore
    }
  }, []);

  // -------------------------------------------------------------------------
  // Path navigation
  // -------------------------------------------------------------------------

  // Intentional navigation (toolbar) - point the iframe at a new path and load.
  const navigateToPath = useCallback(
    (newPath: string) => {
      const normalized = newPath.startsWith("/") ? newPath : `/${newPath}`;
      setPath(normalized);
      setPathInput(normalized);
      mountedSrcRef.current = `${previewBaseUrl}${normalized}`;
      setPreviewError(null);
      setIframeKey((k) => k + 1);
    },
    [previewBaseUrl]
  );

  const handlePathSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      navigateToPath(pathInput);
    },
    [pathInput, navigateToPath]
  );

  // Refresh reloads whatever page the iframe is *currently* on (including pages
  // reached by clicking links inside the preview), not the last typed path.
  const refreshPreview = useCallback(() => {
    setPreviewError(null);
    mountedSrcRef.current = `${previewBaseUrl}${pathRef.current}`;
    setIframeKey((k) => k + 1);
  }, [previewBaseUrl]);

  // When the user navigates *inside* the iframe (clicks a link in the preview),
  // read its real location - the proxied content is same-origin - and sync the
  // toolbar path so refresh/open-in-new-tab/split track the right page. Does
  // NOT bump iframeKey, so it never triggers a reload.
  const handleIframeLoad = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      let current =
        win.location.pathname + win.location.search + win.location.hash;
      const prefix = "/api/preview-proxy";
      if (current.startsWith(prefix)) {
        current = current.slice(prefix.length) || "/";
      }
      if (current && current !== pathRef.current) {
        setPath(current);
        setPathInput(current);
      }
    } catch {
      // Cross-origin (non-proxy preview config) - location not readable.
    }
  }, []);

  // -------------------------------------------------------------------------
  // Check preview proxy for errors before loading iframe
  // -------------------------------------------------------------------------

  useEffect(() => {
    if (serverStatus !== "running") return;

    let cancelled = false;
    setIframeLoading(true);
    setPreviewError(null);

    (async () => {
      try {
        const res = await fetch(`/api/preview-proxy${path}`, {
          method: "GET",
          headers: { Accept: "text/html" },
        });

        if (cancelled) return;

        if (!res.ok) {
          const body = await res.text();
          try {
            const json = JSON.parse(body);
            setPreviewError(json.error || `HTTP ${res.status}`);
          } catch {
            setPreviewError(`Preview server returned HTTP ${res.status}`);
          }
        } else {
          const body = await res.text();
          // Check for Astro error pages (ReferenceError, etc.)
          const errorMatch = body.match(
            /(?:ReferenceError|TypeError|SyntaxError|Error)\s*[:\n]\s*([^\n<]{0,200})/
          );
          if (errorMatch) {
            setPreviewError(errorMatch[0].trim());
          } else {
            setPreviewError(null);
          }
        }
      } catch {
        if (!cancelled) {
          setPreviewError("Could not reach preview server");
        }
      } finally {
        if (!cancelled) setIframeLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [serverStatus, path, iframeKey]);

  // -------------------------------------------------------------------------
  // Status badge
  // -------------------------------------------------------------------------

  const statusBadge = () => {
    switch (serverStatus) {
      case "running":
        return null;
      case "starting":
        return (
          <Badge variant="info" className="flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" />
            Starting
          </Badge>
        );
      case "error":
        return (
          <Badge variant="danger" className="flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            Error
          </Badge>
        );
      case "stopped":
        return <Badge variant="muted">Stopped</Badge>;
    }
  };

  // -------------------------------------------------------------------------
  // Server not running - show start prompt
  // -------------------------------------------------------------------------

  if (serverStatus === "stopped" || serverStatus === "error") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-background">
        <Globe className="h-12 w-12 opacity-30 text-muted" />
        <div className="text-center">
          <p className="text-sm font-medium text-foreground">
            Preview server not running
          </p>
          <p className="mt-1 max-w-sm text-xs text-muted">
            Start the Astro dev server to see a live preview of your site
            changes. Changes made by the AI will appear instantly.
          </p>
        </div>
        {serverStatus === "error" && (
          <p className="text-xs text-danger">
            Server encountered an error. Try starting again.
          </p>
        )}
        <button
          onClick={startServer}
          className="hud-btn hud-btn--primary flex items-center gap-2 px-4 py-2 text-sm"
        >
          <Play className="h-4 w-4" />
          Start Preview Server
        </button>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Server starting - show spinner
  // -------------------------------------------------------------------------

  if (serverStatus === "starting") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-background">
        <div className="relative">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-border border-t-hblue-500" />
        </div>
        <div className="text-center">
          <p className="text-sm font-medium text-foreground">
            Starting preview server...
          </p>
          <p className="mt-1 text-xs text-muted">
            This usually takes 5-15 seconds.
          </p>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Server running - show iframe
  // -------------------------------------------------------------------------

  const previewUrl = `${previewBaseUrl}${path}`;
  const prodUrl = `${prodBaseUrl}${path}`;

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Toolbar */}
      <div className="flex items-center gap-2 border-b border-border bg-surface px-3 py-2">
        {/* Status */}
        <div className="flex items-center gap-2">
          {statusBadge()}
          {hasChanges && (
            <Badge variant="warning" className="text-[10px]">
              Unsaved changes
            </Badge>
          )}
        </div>

        {/* Path input */}
        <form
          onSubmit={handlePathSubmit}
          className="flex flex-1 items-center gap-1"
        >
          <div className="flex flex-1 items-center rounded-lg border border-border bg-background px-2 py-1">
            <Globe className="mr-1.5 h-3 w-3 shrink-0 text-muted" />
            <input
              type="text"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="/"
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
            title="Navigate"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>

        {/* Viewport toggles */}
        <div className="flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-alt p-0.5">
          {(
            Object.entries(VIEWPORTS) as [
              Viewport,
              { width: string; label: string },
            ][]
          ).map(([key, v]) => (
            <button
              key={key}
              onClick={() => setViewport(key)}
              className={`rounded-md p-1.5 text-xs transition-colors ${
                viewport === key
                  ? "bg-surface text-foreground shadow-sm"
                  : "text-muted hover:text-foreground"
              }`}
              title={v.label}
            >
              {key === "desktop" && <Monitor className="h-3.5 w-3.5" />}
              {key === "tablet" && <Tablet className="h-3.5 w-3.5" />}
              {key === "mobile" && <Smartphone className="h-3.5 w-3.5" />}
            </button>
          ))}
        </div>

        {/* Comparison toggle */}
        <button
          onClick={() => setShowComparison(!showComparison)}
          className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
            showComparison
              ? "bg-hblue-50 text-hblue-600"
              : "text-muted hover:bg-surface-alt hover:text-foreground"
          }`}
          title={
            showComparison ? "Hide comparison" : "Compare with production"
          }
        >
          Split
        </button>

        {/* Refresh */}
        <button
          onClick={refreshPreview}
          className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
          title="Refresh preview"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>

        {/* External link */}
        <a
          href={previewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
          title="Open in new tab"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>

        {/* Stop server */}
        <button
          onClick={stopServer}
          className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-danger"
          title="Stop preview server"
        >
          <Square className="h-3.5 w-3.5" />
        </button>

        {/* Fullscreen toggle */}
        <button
          onClick={() => onFullscreenChange?.(!fullscreen)}
          className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-foreground"
          title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
        >
          {fullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Preview area */}
      <div className="flex flex-1 overflow-hidden">
        {/* Production comparison (left side) */}
        {showComparison && (
          <div className="flex flex-1 flex-col border-r border-border">
            <div className="flex items-center gap-1.5 border-b border-border-light bg-surface-alt px-3 py-1.5">
              <span className="text-[10px] font-medium text-muted">
                Production
              </span>
            </div>
            <div className="flex flex-1 justify-center overflow-auto bg-neutral-100 dark:bg-neutral-900">
              <iframe
                ref={prodIframeRef}
                src={prodUrl}
                style={{ width: VIEWPORTS[viewport].width }}
                className="h-full border-0 bg-white"
                title="Production preview"
              />
            </div>
          </div>
        )}

        {/* Local preview (right side or full width) */}
        <div className="flex flex-1 flex-col">
          <div className="flex items-center gap-1.5 border-b border-border-light bg-surface-alt px-3 py-1.5">
            <span className="text-[10px] font-medium text-muted">
              {showComparison ? "Website Preview" : "Preview"}{" "}
              <span className="font-mono text-[10px] text-muted">
                ({previewBaseUrl.replace(/^https?:\/\//, "")})
              </span>
            </span>
          </div>
          <div className="relative flex flex-1 justify-center overflow-auto bg-neutral-100 dark:bg-neutral-900">
            {/* Error overlay */}
            {previewError && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/95 p-6">
                <AlertTriangle className="h-10 w-10 text-danger" />
                <div className="text-center">
                  <p className="text-sm font-semibold text-danger">
                    Preview Error
                  </p>
                  <pre className="mt-2 max-w-lg whitespace-pre-wrap rounded-lg border border-border bg-surface-alt p-3 text-left text-xs text-foreground font-mono">
                    {previewError}
                  </pre>
                  <p className="mt-3 text-xs text-muted">
                    The AI edit may have introduced a bug. Try asking it to fix the error, or use Revert in the Changes panel to undo.
                  </p>
                </div>
                <button
                  onClick={refreshPreview}
                  className="mt-2 flex items-center gap-1.5 rounded-lg bg-surface-alt px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-border"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </button>
              </div>
            )}
            {/* Loading indicator */}
            {iframeLoading && !previewError && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/50">
                <Loader2 className="h-6 w-6 animate-spin text-hblue-500" />
              </div>
            )}
            <iframe
              key={iframeKey}
              ref={iframeRef}
              src={mountedSrcRef.current}
              onLoad={handleIframeLoad}
              style={{ width: VIEWPORTS[viewport].width }}
              className="h-full border-0 bg-white"
              title="Local preview"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
