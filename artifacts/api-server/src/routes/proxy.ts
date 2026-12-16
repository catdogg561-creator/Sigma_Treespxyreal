import { Router, type IRouter } from "express";
import type { Request, Response } from "express";
import { Agent } from "undici";

const router: IRouter = Router();

const insecureAgent = new Agent({
  connect: {
    rejectUnauthorized: false,
  },
});

const BLOCKED_DOMAINS: string[] = [
  "pornhub.com",
  "xhamster.com",
  "xfanf.com",
  "xvideos.com",
  "xxx.com",
  "xnxx.com",
  "redtube.com",
  "tube8.com",
  "youporn.com",
  "spankbang.com",
  "xempire.com",
  "brazzers.com",
  "bang.com",
  "beeg.com",
  "motherless.com",
  "hentai",
  "nsfw",
  "onlyfans.com",
  "fapello.com",
  "eporner.com",
  "4tube.com",
  "megatube.xxx",
  "drtuber.com",
  "fuq.com",
  "porndig.com",
  "txxx.com",
  "sexvid.xxx",
  "anysex.com",
  "titsintops.com",
  "porntrex.com",
  "hotmovs.com",
  "porntube.com",
  "sexu.com",
  "slutload.com",
  "pornhd.com",
  "ashemaletube.com",
  "tranny",
  "bdsm",
  "fetish",
  "kinky",
  "naughty",
  "horny",
];

const BLOCKED_KEYWORDS: string[] = [
   "porn",
  "xxx",
  "sex",
  "nude",
  "naked",
  "adult content",
  "adult video",
  "xvideo",
  "xvid",
  "erotic",
  "hentai",
  "nsfw",
  "onlyfans",
  "milf",
  "boobs",
  "tits",
  "penis",
  "vagina",
  "masturbat",
  "orgasm",
  "cum",
  "fuck",
  "dick",
  "cock",
  "pussy",
  "anal",
  "blowjob",
  "handjob",
  "dildo",
  "vibrator",
  "fetish",
  "kink",
  "bdsm",
  "bondage",
  "dominat",
  "escort",
  "stripper",
  "strip club",
  "hooker",
  "prostitut",
];

function isBlockedDomain(url: string): boolean {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    return BLOCKED_DOMAINS.some((blocked) => {
      if (blocked.includes(".")) {
        return hostname === blocked || hostname.endsWith("." + blocked);
      } else {
        return hostname.includes(blocked);
      }
    });
  } catch {
    return false;
  }
}

function isBlockedSearch(query: string): boolean {
  const lower = query.toLowerCase();
  return BLOCKED_KEYWORDS.some((kw) => lower.includes(kw));
}

function isSearchQuery(input: string): boolean {
  return !input.startsWith("http://") && !input.startsWith("https://") && !input.includes(".");
}

function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    return "https://" + trimmed;
  }
  return trimmed;
}

router.get("/proxy/check", (req: Request, res: Response) => {
  const urlOrQuery = (req.query.url as string) || "";

  if (!urlOrQuery) {
    return res.json({ blocked: false, isSearch: false, targetUrl: "" });
  }

  if (isSearchQuery(urlOrQuery)) {
    if (isBlockedSearch(urlOrQuery)) {
      return res.json({ blocked: true, isSearch: true, reason: "blocked_content" });
    }
    const searchUrl = `https://duckduckgo.com{encodeURIComponent(urlOrQuery)}`;
    return res.json({ blocked: false, isSearch: true, targetUrl: searchUrl });
  }

  const normalized = normalizeUrl(urlOrQuery);

  if (isBlockedDomain(normalized)) {
    return res.json({ blocked: true, isSearch: false, reason: "blocked_domain" });
  }

  if (isBlockedSearch(urlOrQuery)) {
    return res.json({ blocked: true, isSearch: false, reason: "blocked_content" });
  }

  return res.json({ blocked: false, isSearch: false, targetUrl: normalized });
});

router.get("/proxy/fetch", async (req: Request, res: Response) => {
  const targetUrl = (req.query.url as string) || "";

  if (!targetUrl) {
    return res.status(400).json({ error: "No URL provided" });
  }

  if (isBlockedDomain(targetUrl)) {
    return res.status(403).json({ error: "blocked" });
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(targetUrl, {
      signal: controller.signal,
      // @ts-expect-error undici dispatcher option
      dispatcher: insecureAgent,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
        Connection: "keep-alive",
        "Upgrade-Insecure-Requests": "1",
      },
      redirect: "follow",
    });

    clearTimeout(timeout);

    const contentType = response.headers.get("content-type") || "text/html";
    const finalUrl = response.url;

    if (isBlockedDomain(finalUrl)) {
      return res.status(403).json({ error: "blocked" });
    }

    const blockedResponseHeaders = [
      "x-frame-options",
      "content-security-policy",
      "content-security-policy-report-only",
      "cross-origin-embedder-policy",
      "cross-origin-opener-policy",
      "cross-origin-resource-policy",
      "x-content-type-options",
    ];

    if (contentType.includes("text/html")) {
      let html = await response.text();

      const base = new URL(finalUrl);
      const baseTag = `<base href="${base.origin}/">`;

      if (/<head/i.test(html)) {
        html = html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`);
      } else {
        html = baseTag + html;
      }

      // Rewrite root-relative URLs to absolute
      html = html.replace(/(<script[^>]*\ssrc=["'])\/(?!\/)/gi, `$1${base.origin}/`);
      html = html.replace(/(<link[^>]*\shref=["'])\/(?!\/)/gi, `$1${base.origin}/`);
      html = html.replace(/(<img[^>]*\ssrc=["'])\/(?!\/)/gi, `$1${base.origin}/`);

      // Remove meta CSP tags
      html = html.replace(/<meta[^>]*http-equiv=["']content-security-policy["'][^>]*>/gi, "");

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("X-Final-Url", finalUrl);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "*");
      blockedResponseHeaders.forEach((h) => res.removeHeader(h));
      return res.send(html);
    } else {
      const buffer = await response.arrayBuffer();
      res.setHeader("Content-Type", contentType);
      res.setHeader("X-Final-Url", finalUrl);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "*");
      blockedResponseHeaders.forEach((h) => res.removeHeader(h));
      return res.send(Buffer.from(buffer));
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    req.log.warn({ err, targetUrl }, "Proxy fetch failed");
    return res.status(502).json({ error: "Failed to fetch", details: msg });
  }
});

export default router;
