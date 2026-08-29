"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Palette,
  ShieldCheck,
  Star,
} from "lucide-react";
import { toast } from "sonner";
import IntegrationsSettings from "./IntegrationsSettings";

const STEPS = [
  { label: "Sign in with Google", icon: ShieldCheck },
  { label: "Make it yours", icon: Palette },
  { label: "Connect Google tools", icon: FileSpreadsheet },
  { label: "Connect other tools", icon: KeyRound },
  { label: "Finish up", icon: Star },
] as const;

interface WizardStatus {
  completed: boolean;
  googleAccessGranted: boolean;
  googleOAuthConfigured: boolean;
}

export default function SetupWizardView({ onFinalized }: { onFinalized: () => void }) {
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<WizardStatus | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [creatingTemplate, setCreatingTemplate] = useState<"budget" | "access" | null>(null);

  useEffect(() => {
    fetch("/api/admin/setup-wizard")
      .then(async (res) => {
        if (!res.ok) throw new Error("Couldn't load setup");
        return res.json() as Promise<WizardStatus>;
      })
      .then(setStatus)
      .catch((error) => toast.error(error instanceof Error ? error.message : "Couldn't load setup"));
  }, []);

  const goTo = useCallback((next: number) => {
    setStep(next);
  }, []);

  const createTemplate = useCallback(async (kind: "budget" | "access") => {
    setCreatingTemplate(kind);
    try {
      const endpoint = kind === "budget" ? "/api/budget/template" : "/api/admin/access-sync/template";
      const res = await fetch(endpoint, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string; created?: string[] };
      if (!res.ok) throw new Error(data.error || "Couldn't create the template");
      toast.success(
        data.created?.length
          ? `Created ${data.created.join(", ")}`
          : `${kind === "budget" ? "Budget" : "Access"} template created`
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't create the template");
    } finally {
      setCreatingTemplate(null);
    }
  }, []);

  const finalize = useCallback(async () => {
    setFinalizing(true);
    try {
      const res = await fetch("/api/admin/setup-wizard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: true }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Couldn't finish setup");
      toast.success("Setup complete");
      onFinalized();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't finish setup");
      setFinalizing(false);
    }
  }, [onFinalized]);

  if (!status) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted" />
      </div>
    );
  }

  const laterLocations = [
    "Find this later in Admin > Appearance & integrations > Access. Google sign-in credentials stay with your hosting provider.",
    "Find this later in Admin > Appearance & integrations > Appearance.",
    "Find these settings later in Admin > Appearance & integrations. Create templates again from Budget or Admin > Users & access.",
    "Find these connections later in Admin > Appearance & integrations.",
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl p-4 sm:p-6">
        <div className="mb-6">
          <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
            <Star className="h-5 w-5 text-hblue-500" />
            Setup Wizard
          </h2>
        </div>

        <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
          <nav className="h-fit rounded-xl border border-border bg-surface p-2" aria-label="Setup steps">
            {STEPS.map(({ label, icon: Icon }, index) => (
              <button
                key={label}
                type="button"
                onClick={() => goTo(index)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                  index === step
                    ? "bg-hblue-50 font-semibold text-hblue-600"
                    : "text-foreground/80 hover:bg-surface-alt"
                }`}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-current text-[11px]">
                  {index < step ? <Check className="h-3.5 w-3.5" /> : index + 1}
                </span>
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </button>
            ))}
          </nav>

          <section className="min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-6">
            {step === 0 && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Set up Google sign-in</h3>
                  <p className="mt-1 text-sm text-muted">
                    This lets your team sign in with Google and connect their Calendar and Gmail. Shared Sheets and Drive files are connected in step 3.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <StatusCard
                    ready={status.googleOAuthConfigured}
                    title="Google sign-in"
                    detail={
                      status.googleOAuthConfigured
                        ? "Google sign-in is ready."
                        : "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET where Galaxia is hosted, then restart or redeploy."
                    }
                  />
                  <StatusCard
                    ready={status.googleAccessGranted}
                    title="Your Google account"
                    detail={
                      status.googleAccessGranted
                        ? "You're signed in and have connected Calendar and Gmail."
                        : "Once Google sign-in is ready, sign out and back in to connect Calendar and Gmail."
                    }
                  />
                </div>

                <div className="rounded-lg border border-border-light bg-surface-alt/50 p-4 text-sm text-muted">
                  <ol className="list-decimal space-y-2 pl-5">
                    <li>Open Google Cloud and choose the project you want to use for Galaxia.</li>
                    <li>Set up the consent screen, then turn on the Gmail and Calendar APIs.</li>
                    <li>Create an OAuth client and choose Web application.</li>
                    <li>Add your Galaxia URL followed by <code className="text-foreground">/api/auth/callback/google</code> to the authorized redirect URIs.</li>
                    <li>Add the new client ID and secret where Galaxia is hosted, then sign in again.</li>
                  </ol>
                  <a
                    href="https://console.cloud.google.com/apis/credentials"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-4 inline-flex items-center gap-1.5 font-medium text-hblue-600 hover:underline"
                  >
                    Open Google Cloud credentials
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Make Galaxia yours</h3>
                  <p className="mt-1 text-sm text-muted">
                    Add your organization&apos;s name, logo, colors, and heading font. Your changes will show up throughout the app.
                  </p>
                </div>
                <IntegrationsSettings groups={["Appearance"]} showIntro={false} />
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Connect Sheets and Drive</h3>
                  <p className="mt-1 text-sm text-muted">
                    Galaxia uses a Google service account to work with shared spreadsheets, receipt folders, and backups.
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-surface p-4">
                  <div className="text-sm font-semibold text-foreground">Create starter templates</div>
                  <p className="mt-1 text-xs text-muted">
                    Start with blank spreadsheets. Add their IDs in the fields below and save, then use these buttons to add the tabs and headings Galaxia needs. Anything already in the spreadsheets stays unchanged.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => createTemplate("budget")}
                      disabled={creatingTemplate !== null}
                      className="hud-btn hud-btn--secondary flex items-center gap-1.5 px-3 py-2 text-sm"
                    >
                      {creatingTemplate === "budget" && <Loader2 className="h-4 w-4 animate-spin" />}
                      Create budget template
                    </button>
                    <button
                      type="button"
                      onClick={() => createTemplate("access")}
                      disabled={creatingTemplate !== null}
                      className="hud-btn hud-btn--secondary flex items-center gap-1.5 px-3 py-2 text-sm"
                    >
                      {creatingTemplate === "access" && <Loader2 className="h-4 w-4 animate-spin" />}
                      Create access template
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-border-light bg-surface-alt/50 p-4 text-sm text-muted">
                  In Google Cloud, create a service account and download a JSON key. Share each sheet and folder with the service account email, just as you would share it with a person. Then paste the email, private key, and file IDs below.
                </div>
                <IntegrationsSettings groups={["Google & Finance", "Access"]} showIntro={false} />
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Connect the tools you use</h3>
                  <p className="mt-1 text-sm text-muted">
                    Everything here is optional. Connect the tools you want now, or skip them for later.
                  </p>
                </div>
                <div className="rounded-lg border border-border-light bg-surface-alt/50 p-4 text-sm text-muted">
                  A ready-to-fill <code className="font-mono text-foreground/70">.env.example</code> is included with Galaxia. Copy it to <code className="font-mono text-foreground/70">.env.local</code> for local use, or add the same names in your host&apos;s environment settings. You can also paste values below. If both are set, the value saved here takes priority.
                </div>
                <IntegrationsSettings
                  groups={["AI", "Analytics", "Site & Staging", "Realtime"]}
                  showIntro={false}
                />
              </div>
            )}

            {step === 4 && (
              <div className="flex min-h-80 flex-col items-center justify-center text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-hblue-50 text-hblue-600">
                  <Check className="h-7 w-7" />
                </div>
                <h3 className="mt-4 text-xl font-bold text-foreground">You&apos;re ready to go</h3>
                <button
                  type="button"
                  onClick={finalize}
                  disabled={finalizing}
                  className="hud-btn hud-btn--primary mt-6 flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  {finalizing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Star className="h-4 w-4" />}
                  Finish setup
                </button>
              </div>
            )}

            {step < STEPS.length - 1 && <div className="mt-6 border-t border-border pt-4">
              <p className="text-xs text-muted">{laterLocations[step]}</p>
              <div className="mt-4 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => goTo(step - 1)}
                  disabled={step === 0}
                  className="hud-btn hud-btn--secondary flex items-center gap-1.5 px-3 py-2 text-sm disabled:invisible"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => goTo(step + 1)}
                    className="hud-btn hud-btn--secondary px-3 py-2 text-sm"
                  >
                    Skip for now
                  </button>
                  <button
                    type="button"
                    onClick={() => goTo(step + 1)}
                    className="hud-btn hud-btn--primary flex items-center gap-1.5 px-3 py-2 text-sm"
                  >
                    Continue
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>}
          </section>
        </div>
      </div>
    </div>
  );
}

function StatusCard({ ready, title, detail }: { ready: boolean; title: string; detail: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center gap-2">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full ${
            ready ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"
          }`}
        >
          {ready ? <Check className="h-4 w-4" /> : <span className="text-xs">!</span>}
        </span>
        <div className="text-sm font-semibold text-foreground">{title}</div>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">{detail}</p>
    </div>
  );
}
