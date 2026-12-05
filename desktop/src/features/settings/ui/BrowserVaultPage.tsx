import { useEffect, useState, type ReactNode } from "react";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Segmented } from "../../../shared/ui/Segmented";
import {
  browserVaultCookieSources,
  browserVaultStatus,
  changeBrowserVaultMaster,
  configureBrowserVault,
  importBrowserVaultCookies,
  lockBrowserVault,
  removeBrowserVaultLogin,
  revealBrowserVaultLogin,
  saveBrowserVaultLogin,
  setupBrowserVaultMaster,
  unlockBrowserVault,
  type CookieImportReport,
  type CookieSourceEntry,
  type VaultLogin,
  type VaultSnapshot,
} from "../../../platform/tauri/browserVault";
import { playCue } from "../model/sounds";

const REVEAL_TICK = 250;
const MIN_MASTER_CHARS = 12;

export function BrowserVaultPage() {
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupPassword, setSetupPassword] = useState("");
  const [setupConfirm, setSetupConfirm] = useState("");
  const [unlockPassword, setUnlockPassword] = useState("");
  const [revealTarget, setRevealTarget] = useState<string | null>(null);
  const [revealMaster, setRevealMaster] = useState("");
  const [revealed, setRevealed] = useState<{
    id: string;
    password: string;
    expiresAt: number;
  } | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [cookieSources, setCookieSources] = useState<
    CookieSourceEntry[] | null
  >(null);
  const [cookieSourceId, setCookieSourceId] = useState<string | null>(null);
  const [cookieProfileId, setCookieProfileId] = useState<string | null>(null);
  const [cookieScope, setCookieScope] = useState<"site" | "profile">("site");
  const [cookieHost, setCookieHost] = useState("");
  const [cookieConfirm, setCookieConfirm] = useState(false);
  const [cookieReport, setCookieReport] = useState<string | null>(null);
  const [cookieBusy, setCookieBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addSite, setAddSite] = useState("");
  const [addUsername, setAddUsername] = useState("");
  const [addPassword, setAddPassword] = useState("");
  const [addLabel, setAddLabel] = useState("");
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeCurrent, setChangeCurrent] = useState("");
  const [changeNext, setChangeNext] = useState("");
  const [changeConfirm, setChangeConfirm] = useState("");

  useEffect(() => {
    let alive = true;
    browserVaultStatus()
      .then((value) => {
        if (alive) setSnapshot(value);
      })
      .catch((cause) => {
        if (alive) setError(String(cause));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    browserVaultCookieSources()
      .then((value) => {
        if (alive) setCookieSources(value);
      })
      .catch((cause) => {
        if (alive) setError(String(cause));
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!revealed) return;
    const timer = window.setInterval(() => setNow(Date.now()), REVEAL_TICK);
    return () => window.clearInterval(timer);
  }, [revealed]);

  useEffect(() => {
    if (revealed && now >= revealed.expiresAt) setRevealed(null);
  }, [now, revealed]);

  async function apply(action: () => Promise<VaultSnapshot>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      setSnapshot(await action());
      return true;
    } catch (cause) {
      setError(String(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onReveal(login: VaultLogin, master?: string) {
    setBusy(true);
    setError(null);
    try {
      const value = await revealBrowserVaultLogin(login.id, master);
      setNow(Date.now());
      setRevealed({
        id: login.id,
        password: value.password,
        expiresAt: value.expiresAt,
      });
      setRevealTarget(null);
      setRevealMaster("");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function onImportCookies() {
    if (!cookieSource || !cookieProfile) return;
    if (cookieScope === "profile" && !cookieConfirm) {
      setCookieConfirm(true);
      setCookieReport(null);
      return;
    }
    setCookieBusy(true);
    setError(null);
    try {
      const report = await importBrowserVaultCookies(
        cookieSource.id,
        cookieProfile.id,
        cookieScope === "site"
          ? { kind: "site", host: cookieHost.trim() }
          : { kind: "profile" },
      );
      setCookieReport(cookieReportText(report));
      setCookieConfirm(false);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setCookieBusy(false);
    }
  }

  const protection = snapshot?.protection;
  const configured = protection?.configured ?? false;
  const locked = protection?.locked ?? false;
  const osProtected = protection?.osProtected ?? false;
  const offerSave = snapshot?.settings.offerSave ?? false;
  const autosave = snapshot?.settings.autosave ?? false;
  const logins = snapshot?.logins ?? [];
  const setupMismatch =
    setupConfirm.length > 0 && setupPassword !== setupConfirm;
  const setupReady =
    setupPassword.length >= MIN_MASTER_CHARS &&
    setupPassword === setupConfirm &&
    !busy;
  const secondsLeft = revealed
    ? Math.max(0, Math.ceil((revealed.expiresAt - now) / 1000))
    : 0;
  const cookieSource =
    cookieSources?.find((entry) => entry.id === cookieSourceId) ??
    cookieSources?.[0] ??
    null;
  const cookieProfiles = cookieSource?.profiles ?? [];
  const cookieProfile =
    cookieProfiles.find((profile) => profile.id === cookieProfileId) ??
    cookieProfiles[0] ??
    null;
  const cookieReady =
    !cookieBusy &&
    cookieProfile !== null &&
    (cookieScope === "profile" || cookieHost.trim() !== "");
  const ready = snapshot?.ready ?? false;
  const addReady =
    !busy &&
    addSite.trim() !== "" &&
    addUsername.trim() !== "" &&
    addPassword !== "";
  const changeReady =
    !busy &&
    changeCurrent.length > 0 &&
    changeNext.length >= MIN_MASTER_CHARS &&
    changeNext === changeConfirm;

  return (
    <div className="flex flex-col">
      <Card id="browser-vault-lock" title="Vault protection">
        <SettingRow
          label="Protection"
          description={
            loading
              ? "Reading vault state…"
              : configured
                ? `Master password set${
                    osProtected ? " · also protected by the OS key store" : ""
                  }.${locked ? " Locked." : ""}`
                : osProtected
                  ? "The OS key store holds the vault key."
                  : "The OS key store is unavailable. Set a master password before saving logins."
          }
        >
          {!configured && !setupOpen ? (
            <SecondaryButton
              onClick={() => setSetupOpen(true)}
              disabled={loading || busy}
            >
              Set master password
            </SecondaryButton>
          ) : null}
          {configured && !locked && !changeOpen ? (
            <SecondaryButton
              onClick={() => setChangeOpen(true)}
              disabled={busy}
            >
              Change master password
            </SecondaryButton>
          ) : null}
          {configured && !locked ? (
            <SecondaryButton
              onClick={() => {
                void apply(lockBrowserVault);
                setRevealed(null);
              }}
              disabled={busy}
            >
              Lock now
            </SecondaryButton>
          ) : null}
        </SettingRow>

        {setupOpen && !configured ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-content/5 px-4 py-3 last:border-b-0">
            <label className="flex h-7 w-48 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
              <input
                type="password"
                value={setupPassword}
                onChange={(event) => setSetupPassword(event.target.value)}
                placeholder="New master password"
                aria-label="New master password"
                autoComplete="new-password"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </label>
            <label className="flex h-7 w-48 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
              <input
                type="password"
                value={setupConfirm}
                onChange={(event) => setSetupConfirm(event.target.value)}
                placeholder="Confirm master password"
                aria-label="Confirm master password"
                autoComplete="new-password"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </label>
            <SecondaryButton
              onClick={() => {
                void (async () => {
                  const saved = await apply(() =>
                    setupBrowserVaultMaster(setupPassword),
                  );
                  if (saved) {
                    setSetupOpen(false);
                    setSetupPassword("");
                    setSetupConfirm("");
                  }
                })();
              }}
              disabled={!setupReady}
            >
              Save master password
            </SecondaryButton>
            <span className="text-[11px] text-content/40">
              {setupMismatch
                ? "Passwords do not match."
                : `At least ${MIN_MASTER_CHARS} characters.`}
            </span>
          </div>
        ) : null}

        {configured && locked ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-content/5 px-4 py-3 last:border-b-0">
            <label className="flex h-7 w-52 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
              <input
                type="password"
                value={unlockPassword}
                onChange={(event) => setUnlockPassword(event.target.value)}
                placeholder="Master password"
                aria-label="Master password"
                autoComplete="current-password"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </label>
            <SecondaryButton
              onClick={() => {
                void (async () => {
                  const unlocked = await apply(() =>
                    unlockBrowserVault(unlockPassword),
                  );
                  if (unlocked) setUnlockPassword("");
                })();
              }}
              disabled={busy || !unlockPassword}
            >
              Unlock
            </SecondaryButton>
          </div>
        ) : null}

        {configured && !locked && changeOpen ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-content/5 px-4 py-3 last:border-b-0">
            <label className="flex h-7 w-48 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
              <input
                type="password"
                value={changeCurrent}
                onChange={(event) => setChangeCurrent(event.target.value)}
                placeholder="Current master password"
                aria-label="Current master password"
                autoComplete="current-password"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </label>
            <label className="flex h-7 w-48 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
              <input
                type="password"
                value={changeNext}
                onChange={(event) => setChangeNext(event.target.value)}
                placeholder="New master password"
                aria-label="New master password"
                autoComplete="new-password"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </label>
            <label className="flex h-7 w-48 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
              <input
                type="password"
                value={changeConfirm}
                onChange={(event) => setChangeConfirm(event.target.value)}
                placeholder="Confirm new master password"
                aria-label="Confirm new master password"
                autoComplete="new-password"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </label>
            <SecondaryButton
              onClick={() => {
                void (async () => {
                  const changed = await apply(() =>
                    changeBrowserVaultMaster(changeCurrent, changeNext),
                  );
                  if (changed) {
                    setChangeOpen(false);
                    setChangeCurrent("");
                    setChangeNext("");
                    setChangeConfirm("");
                  }
                })();
              }}
              disabled={!changeReady}
            >
              Save new master password
            </SecondaryButton>
            <SecondaryButton
              onClick={() => setChangeOpen(false)}
              disabled={busy}
            >
              Cancel
            </SecondaryButton>
          </div>
        ) : null}
      </Card>

      <Card id="browser-saved-logins" title="Saved logins">
        <SettingRow id="browser-offer-save" label="Offer to save logins">
          <Switch
            label="Offer to save logins"
            on={offerSave}
            disabled={busy || locked}
            onChange={(next) => {
              void apply(() =>
                configureBrowserVault({
                  offerSave: next,
                  autosave: next ? autosave : false,
                }),
              );
            }}
          />
        </SettingRow>
        <SettingRow id="browser-autosave" label="Save logins without asking">
          <Switch
            label="Save logins without asking"
            on={autosave}
            disabled={busy || locked || !offerSave}
            onChange={(next) => {
              void apply(() =>
                configureBrowserVault({ offerSave, autosave: next }),
              );
            }}
          />
        </SettingRow>

        {ready ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-content/5 px-4 py-3 last:border-b-0">
            {addOpen ? (
              <>
                <label className="flex h-7 w-52 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
                  <input
                    value={addSite}
                    onChange={(event) => setAddSite(event.target.value)}
                    placeholder="https://example.com"
                    aria-label="Site"
                    autoComplete="off"
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
                  />
                </label>
                <label className="flex h-7 w-40 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
                  <input
                    value={addUsername}
                    onChange={(event) => setAddUsername(event.target.value)}
                    placeholder="Username"
                    aria-label="Username"
                    autoComplete="username"
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
                  />
                </label>
                <label className="flex h-7 w-40 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
                  <input
                    type="password"
                    value={addPassword}
                    onChange={(event) => setAddPassword(event.target.value)}
                    placeholder="Password"
                    aria-label="Password"
                    autoComplete="new-password"
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
                  />
                </label>
                <label className="flex h-7 w-32 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
                  <input
                    value={addLabel}
                    onChange={(event) => setAddLabel(event.target.value)}
                    placeholder="Label (optional)"
                    aria-label="Label"
                    autoComplete="off"
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
                  />
                </label>
                <SecondaryButton
                  onClick={() => {
                    void (async () => {
                      const saved = await apply(() =>
                        saveBrowserVaultLogin({
                          origin: normalizeSite(addSite),
                          username: addUsername.trim(),
                          password: addPassword,
                          label: addLabel.trim() || undefined,
                        }),
                      );
                      if (saved) {
                        setAddOpen(false);
                        setAddSite("");
                        setAddUsername("");
                        setAddPassword("");
                        setAddLabel("");
                      }
                    })();
                  }}
                  disabled={!addReady}
                >
                  Save login
                </SecondaryButton>
                <SecondaryButton
                  onClick={() => setAddOpen(false)}
                  disabled={busy}
                >
                  Cancel
                </SecondaryButton>
              </>
            ) : (
              <SecondaryButton onClick={() => setAddOpen(true)} disabled={busy}>
                Add login
              </SecondaryButton>
            )}
          </div>
        ) : null}

        {locked ? (
          <InfoRow>Unlock the vault to see saved logins.</InfoRow>
        ) : logins.length === 0 ? (
          <InfoRow>No saved logins yet.</InfoRow>
        ) : (
          logins.map((login) => (
            <div
              key={login.id}
              data-vault-login={login.id}
              className="settings-row flex items-start gap-6 border-b border-content/5 px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-content">
                  {hostOf(login.origin)}
                </div>
                <p className="mt-0.5 truncate text-[12px] text-content-muted">
                  {login.username}
                  {login.label ? ` · ${login.label}` : ""}
                </p>
                {revealed?.id === login.id ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    <code
                      data-vault-revealed="true"
                      className="select-all rounded bg-content/10 px-1.5 py-0.5 font-mono text-[12px] text-content"
                    >
                      {revealed.password}
                    </code>
                    <span className="text-[11px] text-content-muted">
                      {secondsLeft}s
                    </span>
                  </div>
                ) : null}
                {revealTarget === login.id ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    <label className="flex h-7 w-48 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
                      <input
                        type="password"
                        value={revealMaster}
                        onChange={(event) =>
                          setRevealMaster(event.target.value)
                        }
                        placeholder="Master password"
                        aria-label="Master password"
                        autoComplete="current-password"
                        className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
                      />
                    </label>
                    <SecondaryButton
                      onClick={() => void onReveal(login, revealMaster)}
                      disabled={busy || !revealMaster}
                    >
                      Show password
                    </SecondaryButton>
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {removingId === login.id ? (
                  <>
                    <span className="text-[12px] text-content-muted">
                      Remove login?
                    </span>
                    <SecondaryButton
                      onClick={() => {
                        setRemovingId(null);
                        void apply(() => removeBrowserVaultLogin(login.id));
                      }}
                      disabled={busy}
                    >
                      Remove login
                    </SecondaryButton>
                    <SecondaryButton onClick={() => setRemovingId(null)}>
                      Cancel
                    </SecondaryButton>
                  </>
                ) : revealed?.id === login.id ? (
                  <SecondaryButton onClick={() => setRevealed(null)}>
                    Hide
                  </SecondaryButton>
                ) : (
                  <>
                    <SecondaryButton
                      onClick={() => {
                        if (configured) {
                          setRevealTarget(login.id);
                        } else {
                          void onReveal(login);
                        }
                      }}
                      disabled={busy}
                    >
                      Show
                    </SecondaryButton>
                    <SecondaryButton
                      onClick={() => setRemovingId(login.id)}
                      disabled={busy}
                    >
                      Remove
                    </SecondaryButton>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </Card>

      <Card id="browser-cookie-import" title="Import cookies">
        {cookieSources === null ? (
          <InfoRow>Looking for browser cookies…</InfoRow>
        ) : cookieSources.length === 0 || !cookieSource ? (
          <InfoRow>
            No Chrome, Edge or Safari cookie databases were found on this Mac.
          </InfoRow>
        ) : (
          <>
            <SettingRow label="Browser">
              <Segmented
                label="Browser"
                value={cookieSource.id}
                options={cookieSources.map((entry) => ({
                  value: entry.id,
                  label: entry.label,
                }))}
                onChange={(next) => {
                  setCookieSourceId(next);
                  setCookieProfileId(null);
                  setCookieConfirm(false);
                  setCookieReport(null);
                }}
                optionIdPrefix="cookie-source"
              />
            </SettingRow>

            {cookieProfiles.length > 1 ? (
              <SettingRow label="Profile">
                <Segmented
                  label="Profile"
                  value={cookieProfile ? cookieProfile.id : ""}
                  options={cookieProfiles.map((profile) => ({
                    value: profile.id,
                    label: profile.name,
                  }))}
                  onChange={(next) => {
                    setCookieProfileId(next);
                    setCookieConfirm(false);
                    setCookieReport(null);
                  }}
                  optionIdPrefix="cookie-profile"
                />
              </SettingRow>
            ) : null}

            <SettingRow
              label="Cookies to import"
              description="A whole profile includes cookies from every site."
            >
              <Segmented
                label="Cookies to import"
                value={cookieScope}
                options={[
                  { value: "site", label: "This site" },
                  { value: "profile", label: "Whole profile" },
                ]}
                onChange={(next) => {
                  setCookieScope(next);
                  setCookieConfirm(false);
                  setCookieReport(null);
                }}
                optionIdPrefix="cookie-scope"
              />
            </SettingRow>

            {cookieScope === "site" ? (
              <SettingRow label="Site">
                <label className="flex h-7 w-52 max-w-full items-center rounded-md border border-content/10 px-2 focus-within:border-content/20">
                  <input
                    value={cookieHost}
                    onChange={(event) => setCookieHost(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void onImportCookies();
                    }}
                    placeholder="example.com"
                    aria-label="Host"
                    autoComplete="off"
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
                  />
                </label>
              </SettingRow>
            ) : null}

            {cookieConfirm ? (
              <div className="flex flex-wrap items-center gap-2 border-b border-content/5 px-4 py-3 last:border-b-0">
                <span className="text-[12px] text-content/60">
                  Import every cookie saved in {cookieProfile?.name}? They join
                  the shared browser store that every pane and session reads.
                </span>
                <SecondaryButton
                  onClick={() => void onImportCookies()}
                  disabled={cookieBusy}
                >
                  Import all cookies
                </SecondaryButton>
                <SecondaryButton
                  onClick={() => setCookieConfirm(false)}
                  disabled={cookieBusy}
                >
                  Cancel
                </SecondaryButton>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 border-b border-content/5 px-4 py-3 last:border-b-0">
                <SecondaryButton
                  onClick={() => void onImportCookies()}
                  disabled={!cookieReady}
                >
                  Import cookies
                </SecondaryButton>
              </div>
            )}

            {cookieBusy ? <InfoRow>Importing cookies…</InfoRow> : null}
            {cookieReport ? <InfoRow>{cookieReport}</InfoRow> : null}
          </>
        )}
      </Card>

      {error ? (
        <p className="pt-3 text-[12px] text-state-danger/90">{error}</p>
      ) : null}
    </div>
  );
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function normalizeSite(value: string): string {
  const trimmed = value.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
}

function cookieReportText(report: CookieImportReport): string {
  const parts = [
    `Imported ${report.imported} ${report.imported === 1 ? "cookie" : "cookies"}`,
  ];
  if (report.skippedExpired > 0) parts.push(`${report.skippedExpired} expired`);
  if (report.skippedUnreadable > 0)
    parts.push(`${report.skippedUnreadable} unreadable`);
  if (report.skippedUnsupported > 0)
    parts.push(`${report.skippedUnsupported} unsupported`);
  if (report.truncated) parts.push("only the first 5000 were kept");
  return parts.join(" · ");
}

function Card({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={`setting-${id}`}
      data-setting-id={id}
      className="pt-8 first:pt-2"
    >
      <h2 className="pb-2.5 text-[13px] font-semibold text-content">{title}</h2>
      <div className="overflow-hidden rounded-xl border border-content/7 bg-content/3">
        {children}
      </div>
    </section>
  );
}

function SettingRow({
  id,
  label,
  description,
  children,
}: {
  id?: string;
  label: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div
      id={id ? `setting-${id}` : undefined}
      data-setting-id={id}
      className="settings-row flex items-start gap-6 border-b border-content/5 px-4 py-3.5 transition-colors last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-content">{label}</div>
        {description ? (
          <p className="mt-1 text-[12px] leading-relaxed text-content-muted">
            {description}
          </p>
        ) : null}
      </div>
      <div className="settings-row-control flex min-w-0 max-w-[60%] shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}

function InfoRow({ children }: { children: ReactNode }) {
  return (
    <div className="border-b border-content/5 px-4 py-3 text-[12px] text-content-muted last:border-b-0">
      {children}
    </div>
  );
}

function Switch({
  label,
  on,
  onChange,
  disabled = false,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={() => {
        onChange(!on);
        playCue("switch");
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        on ? "bg-accent" : "bg-content/20"
      }`}
    >
      <span
        className={`absolute top-0.5 size-4 rounded-full bg-white transition-[left] ${
          on ? "left-4.5" : "left-0.5"
        }`}
      />
    </button>
  );
}
