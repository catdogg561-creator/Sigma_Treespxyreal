import { useState, useRef, useEffect, useCallback } from "react";

const BASE_URL = import.meta.env.BASE_URL.replace(/\/$/, "");

// ─── Content filtering ────────────────────────────────────────────────────────

const BLOCKED_KEYWORDS = [
  "porn", "xxx", "xvideo", "xvid", "sex tape", "nude", "naked",
  "adult content", "adult video", "erotic", "hentai", "nsfw",
  "onlyfans", "milf", "boobs", "tits", "penis", "vagina",
  "masturbat", "orgasm", "cumshot", "fucking", "blowjob", "handjob",
  "dildo", "vibrator", "fetish", "bdsm", "bondage", "escort",
  "stripper", "strip club", "hooker", "prostitut",
];

const BLOCKED_DOMAINS = [
  "pornhub.com", "xhamster.com", "xfanf.com", "xvideos.com", "xxx.com",
  "xnxx.com", "redtube.com", "tube8.com", "youporn.com", "spankbang.com",
  "xempire.com", "brazzers.com", "beeg.com", "motherless.com",
  "onlyfans.com", "fapello.com", "eporner.com", "4tube.com", "drtuber.com",
  "fuq.com", "porndig.com", "txxx.com", "sexvid.xxx", "anysex.com",
  "titsintops.com", "porntrex.com", "hotmovs.com", "porntube.com",
  "slutload.com", "pornhd.com", "ashemaletube.com",
];

// ─── Site routing ─────────────────────────────────────────────────────────────

// No sites are forced to new-window — everything loads inside the browser via proxy
const NEW_WINDOW_SITES: { match: string; label: string; icon: string }[] = [];

// Sites embedded directly (allow iframe, no proxy needed — mostly game sites)
const DIRECT_EMBED_SITES = [
  "crazygames.com", "coolmathgames.com", "poki.com", "friv.com",
  "y8.com", "miniclip.com", "addictinggames.com", "kongregate.com",
  "newgrounds.com", "itch.io", "chess.com",
];

// ─── Lockout helpers (localStorage) ──────────────────────────────────────────

const LS_UNTIL      = "sigma_lockout_until";    // ms timestamp when lockout ends
const LS_VIOLATIONS = "sigma_violations";        // total lifetime blocked-search count

const BASE_MS  = 60 * 60 * 1000;   // 1 hour base
const EXTRA_MS = 20 * 60 * 1000;   // +20 min per previous offence

function getLockout(): { lockedUntil: number; violations: number } {
  const until      = parseInt(localStorage.getItem(LS_UNTIL)      ?? "0", 10);
  const violations = parseInt(localStorage.getItem(LS_VIOLATIONS) ?? "0", 10);
  return { lockedUntil: until, violations };
}

function isLockedOut(): boolean {
  return Date.now() < getLockout().lockedUntil;
}

/**
 * Called every time blocked content is searched.
 * - Increments violation count.
 * - Lockout duration = 1 hour + (violations_so_far × 20 min).
 *   e.g. 1st offence → 1 h, 2nd → 1 h 20 m, 3rd → 1 h 40 m …
 * Returns the new expiry timestamp.
 */
function applyPenalty(): { newUntil: number; violations: number; durationMs: number } {
  const { violations } = getLockout();
  const newViolations = violations + 1;
  const durationMs    = BASE_MS + violations * EXTRA_MS;   // violations before this offence
  const newUntil      = Date.now() + durationMs;
  localStorage.setItem(LS_UNTIL,      String(newUntil));
  localStorage.setItem(LS_VIOLATIONS, String(newViolations));
  return { newUntil, violations: newViolations, durationMs };
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return "0:00:00";
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// ─── URL helpers ──────────────────────────────────────────────────────────────

function isBlockedContent(input: string): boolean {
  const lower = input.toLowerCase();
  return (
    BLOCKED_KEYWORDS.some((kw) => lower.includes(kw)) ||
    BLOCKED_DOMAINS.some((d)  => lower.includes(d))
  );
}

function isSearchQuery(input: string): boolean {
  const t = input.trim();
  return !t.startsWith("http://") && !t.startsWith("https://") && !t.includes(".");
}

function normalizeUrl(input: string): string {
  const t = input.trim();
  return t.startsWith("http://") || t.startsWith("https://") ? t : "https://" + t;
}

type LoadMode = "proxy" | "direct" | "new-window";
type PageState = "home" | "loading" | "blocked" | "loaded" | "error" | "new-window" | "lockout";

interface Tab {
  id: number;
  url: string;
  displayUrl: string;
  title: string;
  state: PageState;
  loadMode?: LoadMode;
  newWindowSite?: { label: string; icon: string };
}

let tabIdCounter = 1;
function createTab(): Tab {
  return { id: tabIdCounter++, url: "", displayUrl: "", title: "New Tab", state: "home" };
}

function getLoadMode(url: string): { mode: LoadMode; newWindowSite?: { label: string; icon: string } } {
  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    for (const s of NEW_WINDOW_SITES) {
      if (hostname === s.match || hostname.endsWith("." + s.match)) {
        return { mode: "new-window", newWindowSite: { label: s.label, icon: s.icon } };
      }
    }
    for (const s of DIRECT_EMBED_SITES) {
      if (hostname === s || hostname.endsWith("." + s)) return { mode: "direct" };
    }
  } catch {}
  return { mode: "proxy" };
}

// ─── Quick-link data ──────────────────────────────────────────────────────────

const QUICK_LINKS = [
  { label: "CrazyGames",  url: "https://www.crazygames.com",    icon: "🎮" },
  { label: "Poki",        url: "https://www.poki.com",          icon: "🕹️" },
  { label: "Coolmath",    url: "https://www.coolmathgames.com", icon: "🧮" },
  { label: "YouTube",     url: "https://www.youtube.com",       icon: "▶️" },
  { label: "Discord",     url: "https://www.discord.com",       icon: "💬" },
  { label: "Reddit",      url: "https://www.reddit.com",        icon: "🤖" },
  { label: "Roblox",      url: "https://www.roblox.com",        icon: "🟥" },
  { label: "Twitch",      url: "https://www.twitch.tv",         icon: "🎮" },
  { label: "Wikipedia",   url: "https://www.wikipedia.org",     icon: "📖" },
  { label: "DuckDuckGo",  url: "https://www.duckduckgo.com",    icon: "🔍" },
  { label: "GitHub",      url: "https://www.github.com",        icon: "🐙" },
  { label: "Khan Academy",url: "https://www.khanacademy.org",   icon: "📚" },
];

// ─── App ──────────────────────────────────────────────────────────────────────

export default function App() {
  const [tabs, setTabs]           = useState<Tab[]>([createTab()]);
  const [activeTabId, setActiveTabId] = useState<number>(tabs[0].id);
  const [addressInput, setAddressInput] = useState("");

  // Lockout countdown
  const [countdown, setCountdown] = useState(0);
  const [lockoutDurationMs, setLockoutDurationMs] = useState(0);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  // Keep address bar in sync with active tab
  useEffect(() => {
    setAddressInput(activeTab.displayUrl);
  }, [activeTabId, activeTab.displayUrl]);

  // Tick the countdown every second while locked out
  useEffect(() => {
    function tick() {
      const remaining = getLockout().lockedUntil - Date.now();
      if (remaining <= 0) {
        setCountdown(0);
        if (countdownRef.current) clearInterval(countdownRef.current);
        countdownRef.current = null;
      } else {
        setCountdown(remaining);
      }
    }

    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }

    if (isLockedOut()) {
      tick();
      countdownRef.current = setInterval(tick, 1000);
    }

    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab.state]);

  function startCountdown() {
    if (countdownRef.current) clearInterval(countdownRef.current);
    const tick = () => {
      const remaining = getLockout().lockedUntil - Date.now();
      if (remaining <= 0) {
        setCountdown(0);
        if (countdownRef.current) clearInterval(countdownRef.current);
        countdownRef.current = null;
      } else {
        setCountdown(remaining);
      }
    };
    tick();
    countdownRef.current = setInterval(tick, 1000);
  }

  const updateTab = useCallback((id: number, updates: Partial<Tab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));
  }, []);

  const showLockout = useCallback((tabId: number, durationMs: number) => {
    setLockoutDurationMs(durationMs);
    updateTab(tabId, {
      state: "lockout",
      title: "Locked",
      displayUrl: "",
      url: "",
    });
    startCountdown();
  }, [updateTab]);

  const navigate = useCallback((input: string, tabId: number) => {
    const trimmed = input.trim();
    if (!trimmed) return;

    // ── If currently locked out, ALL navigation is blocked ──
    // (just show the lockout screen — no extra penalty here, that's handled only on blocked content)
    if (isLockedOut()) {
      showLockout(tabId, getLockout().lockedUntil - Date.now());
      return;
    }

    // ── Block check — applies escalating penalty ──
    if (isBlockedContent(trimmed)) {
      const { durationMs } = applyPenalty();
      showLockout(tabId, durationMs);
      return;
    }

    let targetUrl: string;
    if (isSearchQuery(trimmed)) {
      targetUrl = `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
    } else {
      targetUrl = normalizeUrl(trimmed);
    }

    const { mode, newWindowSite } = getLoadMode(targetUrl);
    const hostname = (() => { try { return new URL(targetUrl).hostname; } catch { return targetUrl; } })();

    if (mode === "new-window") {
      // Auto-launch immediately in a real browser window for full login support
      window.open(targetUrl, "_blank", "noopener,noreferrer");
      updateTab(tabId, {
        state: "new-window",
        displayUrl: targetUrl,
        url: targetUrl,
        title: newWindowSite?.label ?? hostname,
        loadMode: "new-window",
        newWindowSite,
      });
      setAddressInput(targetUrl);
      return;
    }

    updateTab(tabId, {
      state: "loading",
      displayUrl: targetUrl,
      url: targetUrl,
      title: "Loading...",
      loadMode: mode,
    });
    setAddressInput(targetUrl);

    const iframeSrc =
      mode === "direct"
        ? targetUrl
        : `${BASE_URL}/api/proxy/fetch?url=${encodeURIComponent(targetUrl)}`;

    updateTab(tabId, {
      state: "loaded",
      url: iframeSrc,
      displayUrl: targetUrl,
      title: hostname,
      loadMode: mode,
    });
  }, [updateTab, showLockout]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    navigate(addressInput, activeTabId);
  }

  function handleNewTab() {
    const tab = createTab();
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.id);
  }

  function handleCloseTab(id: number, e: React.MouseEvent) {
    e.stopPropagation();
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (next.length === 0) {
        const tab = createTab();
        setActiveTabId(tab.id);
        return [tab];
      }
      if (id === activeTabId) setActiveTabId(next[next.length - 1].id);
      return next;
    });
  }

  function handleRefresh() {
    if (activeTab.state === "loaded") {
      const saved = activeTab.url;
      updateTab(activeTab.id, { state: "loading" });
      setTimeout(() => updateTab(activeTab.id, { state: "loaded", url: saved }), 80);
    }
  }

  function goHome() {
    updateTab(activeTabId, { state: "home", displayUrl: "", url: "", title: "New Tab" });
    setAddressInput("");
  }

  function handleQuickLink(url: string) {
    setAddressInput(url);
    navigate(url, activeTabId);
  }

  function launchNewWindow(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // Address bar: block enter while locked out
  function handleAddressKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && isLockedOut()) {
      e.preventDefault();
      showLockout(activeTabId, getLockout().lockedUntil - Date.now());
    }
  }

  const locked = isLockedOut();
  const { violations } = getLockout();

  return (
    <div className="browser-shell">
      <header className="browser-header">
        <div className="header-top">
          <div className="browser-logo">
            <span className="logo-tree">🌲</span>
            <span className="logo-text">Sigma-Trees</span>
            <span className="logo-badge">Safe Browser</span>
          </div>

          <div className="tab-bar">
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={`tab ${tab.id === activeTabId ? "tab-active" : ""}`}
                onClick={() => setActiveTabId(tab.id)}
              >
                <span className="tab-title">{tab.title || "New Tab"}</span>
                {tabs.length > 1 && (
                  <button className="tab-close" onClick={(e) => handleCloseTab(tab.id, e)}>×</button>
                )}
              </div>
            ))}
            <button className="new-tab-btn" onClick={handleNewTab} title="New Tab">+</button>
          </div>
        </div>

        <div className="address-row">
          <button className="nav-btn" onClick={goHome} title="Home">🏠</button>
          <button className="nav-btn" onClick={handleRefresh} title="Refresh">↺</button>

          <form className="address-form" onSubmit={handleSubmit}>
            <div className={`address-bar-wrap ${locked ? "address-locked" : ""}`}>
              <span className="address-icon">{locked ? "🔴" : "🔒"}</span>
              <input
                type="text"
                className="address-input"
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                onKeyDown={handleAddressKeyDown}
                placeholder={locked ? `Locked — ${formatCountdown(countdown)} remaining` : "Search or enter a website address..."}
                spellCheck={false}
                autoComplete="off"
                disabled={locked}
              />
              <button type="submit" className="go-btn" disabled={locked}>Go</button>
            </div>
          </form>

          {activeTab.state === "loaded" ? (
            <button
              className="open-new-win-btn"
              onClick={() => launchNewWindow(activeTab.displayUrl)}
              title="Open this page in a new browser window"
            >
              ↗ New window
            </button>
          ) : (
            <div className="safe-badge">🛡️ Safe</div>
          )}
        </div>
      </header>

      <main className="browser-content">

        {/* HOME */}
        {activeTab.state === "home" && (
          <div className="home-page">
            <div className="home-hero">
              <div className="hero-icon">🌲🌲🌲</div>
              <h1 className="hero-title">Sigma-Trees Safe Browser</h1>
              <p className="hero-subtitle">Browse safely. Adult content is always blocked.</p>
            </div>

            <section className="ql-section">
              <div className="quick-links-grid">
                {QUICK_LINKS.map((link) => {
                  const qlHostname = (() => { try { return new URL(link.url).hostname.replace(/^www\./, ""); } catch { return ""; } })();
                  const isNewWin = NEW_WINDOW_SITES.some((s) => qlHostname === s.match || qlHostname.endsWith("." + s.match));
                  return (
                    <button
                      key={link.url}
                      className={`quick-link-card ${isNewWin ? "ql-launch" : ""}`}
                      onClick={() => handleQuickLink(link.url)}
                    >
                      <span className="quick-icon">{link.icon}</span>
                      <span className="quick-label">{link.label}</span>
                      {isNewWin && <span className="ql-launch-tag">↗ new tab</span>}
                    </button>
                  );
                })}
              </div>
            </section>

            <div className="shield-notice">
              🛡️ Adult, explicit, and inappropriate content is automatically blocked.
            </div>
          </div>
        )}

        {/* LOADING */}
        {activeTab.state === "loading" && (
          <div className="loading-page">
            <div className="spinner" />
            <p>Loading...</p>
          </div>
        )}

        {/* LOCKOUT */}
        {activeTab.state === "lockout" && (
          <div className="lockout-page">
            <div className="lockout-icon">⏱️</div>
            <h1 className="lockout-title">Super sigma keeps u healthy!</h1>

            {/* Show what this lockout duration is */}
            <div className="lockout-duration-badge">
              This lockout: {Math.round(lockoutDurationMs / 60000)} min
            </div>

            <p className="lockout-msg">
              You tried to access inappropriate content.<br />
              Searching is locked for:
            </p>
            <div className="lockout-timer">{formatCountdown(countdown)}</div>

            {violations > 1 && (
              <div className="lockout-escalation">
                ⚠️ Offence #{violations} — each new violation adds 20 minutes to your next lockout.
                {violations >= 2 && (
                  <span className="lockout-next-hint">
                    {" "}Next lockout: {Math.round((BASE_MS + violations * EXTRA_MS) / 60000)} min.
                  </span>
                )}
              </div>
            )}
            {violations === 1 && (
              <p className="lockout-sub">
                If you search inappropriate content again after this, your next lockout will be 1 hour 20 minutes.
              </p>
            )}

            <button className="blocked-home-btn" onClick={goHome}>
              🌲 Go back home
            </button>
          </div>
        )}

        {/* NEW WINDOW — auto-launched, show confirmation */}
        {activeTab.state === "new-window" && activeTab.newWindowSite && (
          <div className="new-window-page">
            <div className="nw-opened-badge">✓ Opened!</div>
            <div className="nw-icon">{activeTab.newWindowSite.icon}</div>
            <h2 className="nw-title">{activeTab.newWindowSite.label}</h2>
            <p className="nw-desc">
              {activeTab.newWindowSite.label} has been opened in a new browser tab so you can log in and use everything fully.
            </p>
            <p className="nw-desc" style={{ fontSize: 13, opacity: 0.6 }}>
              If it didn't open, check that pop-ups are allowed for this site.
            </p>
            <button className="nw-launch-btn" onClick={() => launchNewWindow(activeTab.displayUrl)}>
              ↗ Open again
            </button>
            <button className="nw-home-link" onClick={goHome}>← Back home</button>
          </div>
        )}

        {/* ERROR */}
        {activeTab.state === "error" && (
          <div className="error-page">
            <div className="error-icon">⚠️</div>
            <h2>Could not load this page</h2>
            <p>The page might be unavailable, or blocked from embedding.</p>
            <button className="nw-launch-btn" style={{ marginTop: 12 }} onClick={() => launchNewWindow(activeTab.displayUrl)}>
              ↗ Open in new window instead
            </button>
            <button className="nw-home-link" onClick={goHome}>Go back home</button>
          </div>
        )}

        {/* LOADED */}
        {activeTab.state === "loaded" && (
          <iframe
            ref={iframeRef}
            key={activeTab.url}
            src={activeTab.url}
            className="browser-iframe"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock allow-modals allow-downloads"
            onLoad={() => {
              updateTab(activeTabId, { state: "loaded" });
              try {
                const title = iframeRef.current?.contentDocument?.title;
                if (title) updateTab(activeTabId, { title });
              } catch {}
            }}
            onError={() => updateTab(activeTabId, { state: "error", title: "Error" })}
          />
        )}
      </main>

      <footer className="browser-footer">
        <span>🌲 Sigma-Trees Safe Browser — Keeping you healthy online</span>
        {activeTab.state === "loaded" && (
          <button className="footer-open-btn" onClick={() => launchNewWindow(activeTab.displayUrl)}>
            ↗ Open in new window
          </button>
        )}
        {locked && countdown > 0 && activeTab.state !== "lockout" && (
          <span className="footer-lockout-pill">🔴 Locked {formatCountdown(countdown)}</span>
        )}
      </footer>
    </div>
  );
}
