"""
Site audit checks: the catalog (what each check means and how to fix it) and
the rules that turn a crawl (geo/site/crawler.py) into results.

run(crawl) → list of results, one per check:
    {"check": id, "status": "fail" | "pass" | "na", "affected": n,
     "total": pages it applied to, "summary": one line, "items": [{url, detail, sources?}],
     "severity": only when a result overrides the catalog's}
"na" = couldn't be checked this time (e.g. no PageSpeed key, site down); it
never opens or closes an issue and is left out of the score.

Scores (0-100, per category and overall) — score(results):
    weight per severity: critical 10, high 6, medium 3, low 1
    a failed site-wide check costs its full weight; a failed per-page check
    costs weight × (0.25 + 0.75 × share of pages affected), so one bad page
    shows up but ten bad pages cost more
    category score = 100 × (1 − cost / total weight of the checks that ran)
"""
from collections import defaultdict
from urllib.parse import urlsplit

SEVERITY_WEIGHT = {"critical": 10, "high": 6, "medium": 3, "low": 1}
SEVERITY_ORDER = ("critical", "high", "medium", "low")

CATEGORIES = {
    "indexing":    "Crawling & indexing",
    "onpage":      "On-page SEO",
    "content":     "Content",
    "links":       "Links & redirects",
    "performance": "Speed",
    "security":    "HTTPS & security",
    "structured":  "Structured data, social & AI",
}

TITLE_MIN, TITLE_MAX = 30, 60
META_MIN, META_MAX = 70, 160
THIN_WORDS = 250
SLOW_MS = 2000
LARGE_BYTES = 500 * 1024
DEEP_CLICKS = 3
ITEMS_CAP = 100


def _c(category, severity, scope, title, why, fix, snippet=None):
    return {"category": category, "severity": severity, "scope": scope,
            "title": title, "why": why, "fix": fix, "snippet": snippet}


# Titles are written as the problem ("…missing"), so an open issue reads naturally.
CHECKS = {
    # ── Crawling & indexing ─────────────────────────────────────────────────
    "site_unreachable": _c("indexing", "critical", "site",
        "The website didn't load",
        "If our crawler can't load the home page, Google's can't either; nothing else could be checked.",
        "Open the site in a browser. If it loads there, check the firewall / bot protection (Cloudflare, Wordfence…) isn't blocking crawlers, and that the SSL certificate is valid."),
    "robots_blocks_all": _c("indexing", "critical", "site",
        "robots.txt blocks every search engine",
        "\"Disallow: /\" for all crawlers tells Google not to crawl any page. Rankings disappear over time.",
        "Remove the \"Disallow: /\" line under \"User-agent: *\" (common leftover from a staging site). In WordPress also untick Settings → Reading → \"Discourage search engines\".",
        "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\nSitemap: https://example.com/sitemap.xml"),
    "robots_missing": _c("indexing", "low", "site",
        "No robots.txt file",
        "Not fatal, but robots.txt is where crawlers look first, and where you point them to your sitemap.",
        "Add a robots.txt at the site root that allows crawling and lists the sitemap.",
        "User-agent: *\nDisallow:\n\nSitemap: https://example.com/sitemap.xml"),
    "sitemap_missing": _c("indexing", "medium", "site",
        "No XML sitemap found",
        "A sitemap helps search engines find every page, especially new or poorly linked ones.",
        "Generate a sitemap (Yoast / Rank Math on WordPress, next-sitemap on Next.js, or your CMS's built-in one), add a \"Sitemap:\" line to robots.txt and submit it in Google Search Console → Sitemaps."),
    "sitemap_errors": _c("indexing", "medium", "site",
        "A sitemap doesn't load",
        "robots.txt or a sitemap index points to a sitemap file that returns an error, so search engines can't read it.",
        "Open each listed sitemap URL. Fix or remove the broken one and update robots.txt / the index file to point at sitemaps that return 200 and valid XML."),
    "sitemap_bad_urls": _c("indexing", "medium", "page",
        "Sitemap lists pages that shouldn't be there",
        "Sitemaps should only list live, indexable, canonical pages. Errors, redirects and noindex pages in it waste crawl budget and make Google trust the sitemap less.",
        "Remove these URLs from the sitemap, or replace each with its final (redirected / canonical) URL. Most sitemap plugins do this automatically once the page is fixed or set to noindex."),
    "noindex_pages": _c("indexing", "high", "page",
        "Pages are hidden from Google (noindex)",
        "These pages tell search engines not to index them, but your own site links to them. If that's not deliberate, they can't rank.",
        "If a page should rank, remove the noindex (meta robots tag, X-Robots-Tag header, or the SEO plugin's \"hide from search\" setting). If it's deliberate (thank-you, login, cart pages), mark this issue Ignored.",
        '<!-- remove, or change to: -->\n<meta name="robots" content="index, follow">'),
    "canonical_missing": _c("indexing", "medium", "page",
        "Canonical tag missing",
        "A canonical tag tells Google which URL is the main version of a page, so tracking parameters and duplicates don't split its ranking signals.",
        "Add a self-referencing canonical tag in the <head> of each page (SEO plugins do this by default; check it isn't switched off).",
        '<link rel="canonical" href="https://example.com/this-page/">'),
    "canonical_broken": _c("indexing", "high", "page",
        "Canonical points to a broken or redirected URL",
        "Google may ignore a canonical that points to an error, a redirect or several different URLs, and pick a version itself.",
        "Point each canonical at the final, live (200) URL of the page, with exactly one canonical tag per page."),
    "orphan_pages": _c("indexing", "medium", "page",
        "Orphan pages (in the sitemap, not linked from the site)",
        "No internal link points to these pages. They get little authority and Google treats them as unimportant.",
        "Link to each page from a relevant page, menu, category or hub page. If a page is obsolete, remove it from the sitemap and redirect it."),
    "deep_pages": _c("indexing", "low", "page",
        f"Pages more than {DEEP_CLICKS} clicks from the home page",
        "The deeper a page sits, the less often it's crawled and the less authority it gets.",
        "Link important deep pages from the menu, footer, category pages or related-content blocks so they're 3 clicks or fewer from the home page."),
    "soft_404": _c("indexing", "medium", "site",
        "Missing pages return \"200 OK\" (soft 404)",
        "A made-up URL on your site answered with success instead of 404. Search engines can index endless junk URLs and waste crawl budget.",
        "Make the server return HTTP status 404 (or 410) for pages that don't exist, while still showing your friendly not-found page."),
    "blocked_by_robots": _c("indexing", "low", "page",
        "Linked pages are blocked by robots.txt",
        "Your pages link to URLs that robots.txt tells crawlers to skip. Fine for admin or cart pages; a problem if real content is blocked.",
        "Check the list. If any should rank, remove the matching Disallow rule. If all are private by design, mark this issue Ignored."),

    # ── On-page ─────────────────────────────────────────────────────────────
    "title_missing": _c("onpage", "high", "page",
        "Title tag missing",
        "The title is the blue headline in Google results and a strong ranking signal. Without one Google makes one up.",
        "Add a unique <title> to every page: main keyword first, brand last, about 50–60 characters.",
        "<title>Primary Keyword – Secondary Keyword | Brand</title>"),
    "title_duplicate": _c("onpage", "medium", "page",
        "Duplicate title tags",
        "Several pages share the same title, so Google can't tell which one to show for a search, and they compete with each other.",
        "Rewrite the titles so each describes that page specifically (product, service, city, topic)."),
    "title_length": _c("onpage", "low", "page",
        f"Title too long or too short (aim {TITLE_MIN}–{TITLE_MAX} characters)",
        "Long titles get cut off in results; very short ones waste space that could sell the click.",
        f"Rewrite to {TITLE_MIN}–{TITLE_MAX} characters, keyword near the start."),
    "meta_missing": _c("onpage", "medium", "page",
        "Meta description missing",
        "The meta description is the text under the title in Google results. Without one Google picks random text, which usually lowers clicks.",
        "Write a unique 120–155 character description per page: what the page offers and a reason to click.",
        '<meta name="description" content="What this page offers, who it is for, and why to click — in about 150 characters.">'),
    "meta_duplicate": _c("onpage", "low", "page",
        "Duplicate meta descriptions",
        "Pages with identical descriptions look the same in results and Google often rewrites them.",
        "Give each page its own description that matches its content."),
    "meta_length": _c("onpage", "low", "page",
        f"Meta description too long or too short (aim {META_MIN}–{META_MAX} characters)",
        "Long descriptions get cut off; short ones don't use the space to persuade.",
        "Rewrite to about 120–155 characters."),
    "h1_missing": _c("onpage", "medium", "page",
        "H1 heading missing",
        "The H1 tells readers and search engines what the page is about.",
        "Add one visible H1 near the top of each page that states the page topic (it can differ slightly from the title)."),
    "h1_multiple": _c("onpage", "low", "page",
        "More than one H1 heading",
        "Several H1s blur the page's main topic. Often caused by a logo or theme section using H1.",
        "Keep one H1 for the page topic and change the others to H2/H3 (or a plain element for the logo)."),
    "img_alt_missing": _c("onpage", "low", "page",
        "Images without alt text",
        "Alt text describes images for screen readers and Google Images. Missing alt hurts accessibility and image search.",
        'Add a short description to each meaningful image. Use an empty alt (alt="") for purely decorative images.',
        '<img src="team.jpg" alt="Our support team in the Pune office">'),
    "lang_missing": _c("onpage", "low", "page",
        "Page language not set",
        "The lang attribute helps search engines and screen readers handle the page's language correctly.",
        "Set the language on the <html> tag (WordPress: Settings → General → Site Language).",
        '<html lang="en">'),
    "viewport_missing": _c("onpage", "high", "page",
        "Not set up for mobile (no viewport tag)",
        "Google indexes the mobile version of your site. Without a viewport tag pages render zoomed-out on phones.",
        "Add the viewport meta tag to the <head> of every page and make sure the theme is responsive.",
        '<meta name="viewport" content="width=device-width, initial-scale=1">'),

    # ── Content ─────────────────────────────────────────────────────────────
    "thin_content": _c("content", "medium", "page",
        f"Thin content (under {THIN_WORDS} words)",
        "Pages with very little text rarely rank: they don't answer the searcher's question in enough depth.",
        "Expand each page with genuinely useful content (details, FAQs, examples, pricing, how it works), merge similar thin pages into one, or set pages that don't need to rank to noindex."),
    "duplicate_content": _c("content", "medium", "page",
        "Duplicate content",
        "These pages have the same visible text. Google picks one to show and may ignore the rest.",
        "Make each page unique, or choose one version: redirect (301) the others to it, or add a canonical tag on the copies pointing to the main page."),

    # ── Links ───────────────────────────────────────────────────────────────
    "server_errors": _c("links", "critical", "page",
        "Pages fail with a server error (5xx)",
        "These pages crash or time out. Visitors see an error and Google drops pages that keep failing.",
        "Check the server / hosting error logs for these URLs (PHP errors, plugin conflicts, memory limits, timeouts) and fix the cause."),
    "broken_internal_links": _c("links", "high", "page",
        "Broken internal links",
        "Links on your site point to pages that don't exist. Visitors hit dead ends and link value is wasted.",
        "Update each link on the listed source pages to the correct URL, or 301-redirect the missing URL to the closest live page."),
    "internal_redirects": _c("links", "low", "page",
        "Internal links point to redirects",
        "Each redirect adds a delay and loses a little link value. Your own links should go straight to the final URL.",
        "Update the links on your pages (menus, footers, content) to the final URL shown for each item."),
    "redirect_chains": _c("links", "medium", "page",
        "Redirect chains (2+ hops)",
        "A URL that redirects to another redirect slows pages down; Google may stop following long chains.",
        "Change the first redirect to point directly at the final URL (and update links to the final URL)."),
    "broken_external_links": _c("links", "low", "page",
        "Broken links to other websites",
        "Links to dead external pages hurt user experience and make content look outdated.",
        "Update each link to a working page or remove it."),

    # ── Speed ───────────────────────────────────────────────────────────────
    "slow_pages": _c("performance", "medium", "page",
        f"Slow server response (over {SLOW_MS // 1000} s)",
        "Slow HTML responses delay everything else on the page and hurt Core Web Vitals and crawling.",
        "Enable page caching (WP Rocket / LiteSpeed Cache / your host's cache), use a CDN, and check slow database queries or plugins. Better hosting is often the biggest win."),
    "large_html": _c("performance", "low", "page",
        "Very large HTML (over 500 KB)",
        "Heavy pages take longer to download and parse, especially on mobile.",
        "Remove inline base64 images, huge inline scripts/styles and page-builder bloat; paginate very long listings."),
    "pagespeed_mobile": _c("performance", "medium", "site",
        "Low mobile PageSpeed score",
        "Google's Lighthouse test shows the home page loads slowly on a mid-range phone.",
        "Work through the biggest opportunities listed (usually: compress and resize images, serve WebP/AVIF, defer unused JavaScript, remove render-blocking CSS, lazy-load below-the-fold images)."),
    "core_web_vitals": _c("performance", "high", "site",
        "Core Web Vitals failing for real visitors",
        "Chrome users' real experience (LCP, INP, CLS) is a Google ranking factor. These numbers come from Google's Chrome UX Report.",
        "LCP: speed up the main image/hero (preload it, compress it, faster server). INP: reduce heavy JavaScript and third-party scripts. CLS: set width/height on images and embeds, reserve space for banners and ads."),

    # ── HTTPS & security ────────────────────────────────────────────────────
    "https_missing": _c("security", "critical", "site",
        "Site isn't served over HTTPS",
        "Browsers mark HTTP sites \"Not secure\" and Google prefers HTTPS pages.",
        "Install an SSL certificate (free via Let's Encrypt or your host / Cloudflare), then 301-redirect every http:// URL to https://."),
    "http_not_redirected": _c("security", "high", "site",
        "http:// doesn't redirect to https://",
        "Both versions are reachable, which splits ranking signals and leaves visitors on the insecure version.",
        "Add a site-wide 301 redirect from http:// to https:// (hosting panel, Cloudflare \"Always Use HTTPS\", or the web server config).",
        "# nginx\nserver {\n  listen 80;\n  server_name example.com www.example.com;\n  return 301 https://example.com$request_uri;\n}"),
    "host_duplicate": _c("security", "medium", "site",
        "www and non-www versions both load",
        "Two copies of the whole site exist (www and without www), splitting links and ranking signals.",
        "Pick one version and 301-redirect the other to it (hosting / DNS / Cloudflare redirect rule). Use the same version in canonicals and the sitemap."),
    "mixed_content": _c("security", "medium", "page",
        "Mixed content (HTTP files on HTTPS pages)",
        "Secure pages load images or scripts over plain http://. Browsers block or warn about them, which can break the page.",
        "Change these resource URLs to https:// (a search-and-replace in the database, e.g. Better Search Replace on WordPress) or make them protocol-relative."),
    "hsts_missing": _c("security", "low", "site",
        "HSTS header missing",
        "Strict-Transport-Security makes browsers always use HTTPS for your site, preventing downgrade attacks.",
        "Add the header once HTTPS works everywhere (start with a short max-age, then raise it).",
        "Strict-Transport-Security: max-age=31536000; includeSubDomains"),
    "security_headers": _c("security", "low", "site",
        "Basic security headers missing",
        "These headers protect visitors from clickjacking and content-type attacks, and are checked by many security scanners.",
        "Add them in the web server, CDN or a security plugin.",
        "X-Content-Type-Options: nosniff\nX-Frame-Options: SAMEORIGIN\nReferrer-Policy: strict-origin-when-cross-origin"),

    # ── Structured data, social & AI ────────────────────────────────────────
    "schema_missing": _c("structured", "medium", "site",
        "No structured data (Schema.org) found",
        "Structured data helps Google and AI assistants understand who you are and can earn rich results (stars, FAQs, breadcrumbs).",
        "Add JSON-LD: Organization (or LocalBusiness) and WebSite on the home page, plus Article, Product, Service, FAQPage or BreadcrumbList on matching pages. Test with Google's Rich Results Test.",
        '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Organization",\n  "name": "Brand",\n  "url": "https://example.com",\n  "logo": "https://example.com/logo.png",\n  "sameAs": ["https://www.linkedin.com/company/brand"]\n}\n</script>'),
    "schema_invalid": _c("structured", "medium", "page",
        "Structured data has syntax errors",
        "Search engines ignore JSON-LD blocks that aren't valid JSON, so you lose their benefit.",
        "Paste the page into validator.schema.org or the Rich Results Test, fix the reported JSON errors (often a trailing comma or unescaped quote)."),
    "og_missing": _c("structured", "low", "page",
        "Social sharing tags missing (Open Graph)",
        "Without og:title and og:image, links shared on LinkedIn, WhatsApp or Facebook show no picture or the wrong text.",
        "Add Open Graph tags (SEO plugins have a Social tab), with a 1200×630 image.",
        '<meta property="og:title" content="Page title">\n<meta property="og:description" content="Short summary">\n<meta property="og:image" content="https://example.com/share.jpg">'),
    "llms_missing": _c("structured", "low", "site",
        "No llms.txt for AI assistants",
        "llms.txt is an emerging standard that gives AI assistants a clean summary of your site and key pages.",
        "Publish /llms.txt: a short Markdown file with your company description and links to the most important pages.",
        "# Brand\n> One-sentence description of what you do and for whom.\n\n## Key pages\n- [Services](https://example.com/services): what we offer\n- [Pricing](https://example.com/pricing)\n- [Contact](https://example.com/contact)"),
    "favicon_missing": _c("structured", "low", "site",
        "No favicon",
        "Google shows the favicon next to your result on mobile; without one you get a generic globe.",
        "Add a square icon (at least 48×48) and link it in the <head> (WordPress: Appearance → Customize → Site Identity).",
        '<link rel="icon" href="/favicon.ico" sizes="any">'),
}


# ── Helpers ─────────────────────────────────────────────────────────────────

def _same(a, b):
    return (a or "").rstrip("/") == (b or "").rstrip("/")


def _items(rows):
    return rows[:ITEMS_CAP]


def _result(check, items, total=None, summary=None, status=None, severity=None):
    out = {"check": check, "status": status or ("fail" if items else "pass"), "affected": len(items),
           "total": total, "summary": summary or "", "items": _items(items)}
    if severity:
        out["severity"] = severity
    return out


def _na(check, why):
    return {"check": check, "status": "na", "affected": 0, "total": None, "summary": why, "items": []}


def _of(n, total, what):
    return f"{n} of {total} {what}"


def _cut(s, n=90):
    s = s or ""
    return s if len(s) <= n else s[: n - 1] + "…"


# ── Rules ───────────────────────────────────────────────────────────────────

def run(crawl):
    pages = crawl["pages"]
    home = crawl["home"]
    if not home["status"] or home["status"] >= 400:
        detail = home.get("error") or f"HTTP {home['status']}"
        out = [_result("site_unreachable", [{"url": crawl["start_url"], "detail": detail}])]
        return out + [_na(c, "The site didn't load.") for c in CHECKS if c != "site_unreachable"]

    out = [_result("site_unreachable", [])]
    by_url = {}
    for p in pages:
        by_url[p["url"]] = p
        by_url.setdefault(p["final_url"], p)
    html = [p for p in pages if p["status"] == 200 and "word_count" in p]
    indexable = [p for p in html if not p.get("noindex")
                 and (not p.get("canonicals") or _same(p["canonicals"][0], p["final_url"]))]
    sitemap = set(crawl["sitemap_urls"])
    inlinks = crawl["inlinks"]
    link_status = crawl["link_status"]
    n_idx, n_html = len(indexable), len(html)

    def status_of(u):
        p = by_url.get(u)
        if p:
            return p["status"], len(p["chain"]), p["final_url"]
        s = link_status.get(u)
        if s:
            return s["status"], s["hops"], s["final_url"]
        return None, 0, None

    # ── Crawling & indexing
    rb = crawl["robots"]
    out.append(_result("robots_blocks_all", [{"url": rb["url"], "detail": "User-agent: * / Disallow: /"}] if rb["blocks_all"] else []))
    out.append(_result("robots_missing", [] if rb["ok"] else [{"url": rb["url"], "detail": f"HTTP {rb['status']}" if rb["status"] else "Didn't load"}]))
    out.append(_result("sitemap_missing", [] if crawl["sitemaps"] else [{"url": crawl["base"] + "sitemap.xml", "detail": "Not at /sitemap.xml, /sitemap_index.xml or in robots.txt"}]))
    out.append(_result("sitemap_errors", [{"url": e["url"], "detail": e.get("error") or f"HTTP {e['status']}"} for e in crawl["sitemap_errors"]]))

    if sitemap:
        bad = []
        for u in sorted(sitemap):
            st, hops, final = status_of(u)
            p = by_url.get(u)
            if st is None:
                continue
            if st != 200:
                bad.append({"url": u, "detail": f"Returns {st or 'no response'}"})
            elif hops:
                bad.append({"url": u, "detail": f"Redirects to {final}"})
            elif p and p.get("noindex"):
                bad.append({"url": u, "detail": "Page is noindex"})
            elif p and p.get("canonicals") and not _same(p["canonicals"][0], p["final_url"]):
                bad.append({"url": u, "detail": f"Canonical points to {p['canonicals'][0]}"})
        out.append(_result("sitemap_bad_urls", bad, summary=f"{len(bad)} sitemap URLs to clean up" if bad else ""))
    else:
        out.append(_na("sitemap_bad_urls", "No sitemap to check."))

    noindex = [{"url": p["final_url"], "detail": "X-Robots-Tag header" if "noindex" in p.get("x_robots", "").lower() else "meta robots noindex",
                "sources": inlinks.get(p["url"], [])[:3]}
               for p in html if p.get("noindex") and (inlinks.get(p["url"]) or p["url"] in sitemap)]
    out.append(_result("noindex_pages", noindex, n_html, _of(len(noindex), n_html, "pages are noindex") if noindex else ""))

    no_canon = [{"url": p["final_url"], "detail": ""} for p in html if not p.get("noindex") and not p.get("canonicals")]
    out.append(_result("canonical_missing", no_canon, n_html, _of(len(no_canon), n_html, "pages have no canonical") if no_canon else ""))

    bad_canon = []
    for p in html:
        cs = list(dict.fromkeys(p.get("canonicals") or []))
        if len(cs) > 1:
            bad_canon.append({"url": p["final_url"], "detail": f"{len(cs)} different canonicals: " + ", ".join(cs[:3])})
            continue
        if cs and not _same(cs[0], p["final_url"]):
            st, hops, final = status_of(cs[0])
            if st is not None and st != 200:
                bad_canon.append({"url": p["final_url"], "detail": f"Canonical {cs[0]} returns {st or 'no response'}"})
            elif hops:
                bad_canon.append({"url": p["final_url"], "detail": f"Canonical {cs[0]} redirects to {final}"})
    out.append(_result("canonical_broken", bad_canon, n_html))

    orphans = [{"url": p["final_url"], "detail": "In sitemap; no internal links found"}
               for p in indexable if p["depth"] is None and not inlinks.get(p["url"]) and not inlinks.get(p["final_url"])]
    out.append(_result("orphan_pages", orphans, n_idx) if sitemap else _na("orphan_pages", "No sitemap to compare against."))

    deep = [{"url": p["final_url"], "detail": f"{p['depth']} clicks from home"} for p in indexable if (p["depth"] or 0) > DEEP_CLICKS]
    out.append(_result("deep_pages", deep, n_idx))

    miss = crawl["probes"]["missing"]
    out.append(_na("soft_404", "Ran out of time.") if miss["status"] is None else
               _result("soft_404", [{"url": miss["url"], "detail": "Returned 200 instead of 404"}] if miss["status"] == 200 else []))
    out.append(_result("blocked_by_robots", [{"url": u, "detail": "Disallowed in robots.txt",
                                              "sources": inlinks.get(u, [])[:3]} for u in crawl["blocked_by_robots"]]))

    # ── On-page
    def page_items(pred, detail):
        return [{"url": p["final_url"], "detail": detail(p)} for p in indexable if pred(p)]

    out.append(_result("title_missing", page_items(lambda p: not p.get("title"), lambda p: ""), n_idx))
    titles = defaultdict(list)
    for p in indexable:
        if p.get("title"):
            titles[p["title"].strip().lower()].append(p)
    dup_t = [{"url": p["final_url"], "detail": f"\"{_cut(p['title'])}\" — same as {len(g) - 1} other page{'s' if len(g) > 2 else ''}"}
             for g in titles.values() if len(g) > 1 for p in g]
    out.append(_result("title_duplicate", dup_t, n_idx, f"{sum(1 for g in titles.values() if len(g) > 1)} titles used on more than one page" if dup_t else ""))
    out.append(_result("title_length", page_items(
        lambda p: p.get("title") and not TITLE_MIN <= len(p["title"]) <= TITLE_MAX,
        lambda p: f"{len(p['title'])} chars: \"{_cut(p['title'])}\""), n_idx))

    out.append(_result("meta_missing", page_items(lambda p: not (p.get("meta_description") or "").strip(), lambda p: ""), n_idx))
    metas = defaultdict(list)
    for p in indexable:
        m = (p.get("meta_description") or "").strip().lower()
        if m:
            metas[m].append(p)
    dup_m = [{"url": p["final_url"], "detail": f"Same as {len(g) - 1} other page{'s' if len(g) > 2 else ''}: \"{_cut(p['meta_description'], 70)}\""}
             for g in metas.values() if len(g) > 1 for p in g]
    out.append(_result("meta_duplicate", dup_m, n_idx))
    out.append(_result("meta_length", page_items(
        lambda p: (p.get("meta_description") or "").strip() and not META_MIN <= len(p["meta_description"].strip()) <= META_MAX,
        lambda p: f"{len(p['meta_description'].strip())} chars"), n_idx))

    out.append(_result("h1_missing", page_items(lambda p: not p.get("h1s"), lambda p: ""), n_idx))
    out.append(_result("h1_multiple", page_items(lambda p: len(p.get("h1s") or []) > 1,
                                                 lambda p: f"{len(p['h1s'])} H1s: " + " | ".join(_cut(h, 40) for h in p["h1s"][:3])), n_idx))
    alt = []
    for p in indexable:
        no_alt = [urlsplit(i["src"]).path.rsplit("/", 1)[-1][:40] for i in p["images"] if i["alt"] is None]
        if no_alt:
            alt.append({"url": p["final_url"], "detail": f"{len(no_alt)} of {len(p['images'])} images: " + ", ".join(no_alt[:3])})
    out.append(_result("img_alt_missing", alt, n_idx))
    out.append(_result("lang_missing", page_items(lambda p: not p.get("lang"), lambda p: ""), n_idx))
    out.append(_result("viewport_missing", [{"url": p["final_url"], "detail": ""} for p in html if not p.get("viewport")], n_html))

    # ── Content
    out.append(_result("thin_content", page_items(lambda p: p["word_count"] < THIN_WORDS, lambda p: f"{p['word_count']} words"), n_idx))
    hashes = defaultdict(list)
    for p in indexable:
        if p.get("text_hash"):
            hashes[p["text_hash"]].append(p)
    dup_c = [{"url": p["final_url"], "detail": "Same text as " + ", ".join(o["final_url"] for o in g if o is not p)[:200]}
             for g in hashes.values() if len(g) > 1 for p in g]
    out.append(_result("duplicate_content", dup_c, n_idx))

    # ── Links
    out.append(_result("server_errors", [{"url": p["url"], "detail": f"HTTP {p['status']}", "sources": inlinks.get(p["url"], [])[:3]}
                                         for p in pages if p["status"] >= 500], len(pages)))
    broken, redirects, chains = [], [], []
    for u, sources in inlinks.items():
        st, hops, final = status_of(u)
        if st is None:
            continue
        if st == 0 or 400 <= st < 500:
            broken.append({"url": u, "detail": f"Returns {st or 'no response'}", "sources": sources[:3]})
        elif hops and st == 200:
            redirects.append({"url": u, "detail": f"Redirects to {final}", "sources": sources[:3]})
    for p in list(pages) + list(link_status.values()):
        hops = len(p["chain"]) if "chain" in p else p.get("hops", 0)
        if hops >= 2 and is_internal_url(p["url"], crawl["host"]):
            chains.append({"url": p["url"], "detail": f"{hops} redirects before {p['final_url']}"})
    out.append(_result("broken_internal_links", broken, summary=f"{len(broken)} broken URLs linked from your pages" if broken else ""))
    out.append(_result("internal_redirects", redirects))
    out.append(_result("redirect_chains", list({c["url"]: c for c in chains}.values())))
    ext = crawl.get("external_sources", {})
    ext_broken = [{"url": u, "detail": f"Returns {s['status'] or 'no response'}", "sources": ext.get(u, [])}
                  for u, s in link_status.items() if u in ext and (s["status"] in (404, 410) or s["status"] == 0)]
    out.append(_result("broken_external_links", ext_broken))

    # ── Speed
    out.append(_result("slow_pages", [{"url": p["final_url"], "detail": f"{p['ms'] / 1000:.1f} s"} for p in html if p["ms"] > SLOW_MS], n_html))
    out.append(_result("large_html", [{"url": p["final_url"], "detail": f"{p['bytes'] // 1024} KB"} for p in html if p["bytes"] > LARGE_BYTES], n_html))
    psi = crawl.get("pagespeed")
    if psi:
        sc = psi["score"]
        items = [{"url": crawl["home"]["final_url"], "detail": f"Score {sc}/100"}] + [
            {"url": crawl["home"]["final_url"], "detail": f"{o['title']} (save ~{o['savings_ms'] / 1000:.1f} s)"} for o in psi["opportunities"]]
        out.append(_result("pagespeed_mobile", items if sc < 90 else [], summary=f"Mobile score {sc}/100",
                           severity="high" if sc < 50 else None))
        f = psi.get("field")
        if f:
            names = {"lcp": "LCP", "inp": "INP", "cls": "CLS"}
            bad = [{"url": crawl["home"]["final_url"],
                    "detail": f"{names[k]} {f[k]['p75']}{'' if k == 'cls' else ' ms'} ({f[k]['category'].lower().replace('_', ' ')})"}
                   for k in names if f.get(k) and f[k].get("category") in ("SLOW", "AVERAGE", "NEEDS_IMPROVEMENT")]
            worst = any(f.get(k) and f[k].get("category") == "SLOW" for k in names)
            out.append(_result("core_web_vitals", bad, severity=None if worst else ("medium" if bad else None)))
        else:
            out.append(_na("core_web_vitals", "Google has no real-user data for this site yet (not enough Chrome traffic)."))
    else:
        out.append(_na("pagespeed_mobile", "Set PAGESPEED_API_KEY on the engine server to include Google PageSpeed."))
        out.append(_na("core_web_vitals", "Set PAGESPEED_API_KEY on the engine server to include Core Web Vitals."))

    # ── HTTPS & security
    final = crawl["home"]["final_url"]
    out.append(_result("https_missing", [] if final.startswith("https://") else [{"url": final, "detail": "Home page loads over http://"}]))
    http = crawl["probes"]["http"]
    if http["status"] is None:
        out.append(_na("http_not_redirected", "Ran out of time."))
    elif final.startswith("https://"):
        ok = http["status"] == 0 or http["final_url"].startswith("https://")
        out.append(_result("http_not_redirected", [] if ok else [{"url": http["url"], "detail": f"Stays on {http['final_url']} (HTTP {http['status']})"}]))
    else:
        out.append(_na("http_not_redirected", "Site has no HTTPS yet."))
    other = crawl["probes"]["other_host"]
    dup_host = other["status"] == 200 and other["hops"] == 0
    out.append(_na("host_duplicate", "Ran out of time.") if other["status"] is None else
               _result("host_duplicate", [{"url": other["url"], "detail": f"Loads without redirecting to {crawl['base']}"}] if dup_host else []))
    out.append(_result("mixed_content", [{"url": p["final_url"], "detail": ", ".join(p["mixed_content"][:3])} for p in html if p.get("mixed_content")], n_html))
    home_page = by_url.get(crawl["start_url"]) or (html[0] if html else None)
    if home_page and final.startswith("https://"):
        out.append(_result("hsts_missing", [] if home_page.get("hsts") else [{"url": final, "detail": "No Strict-Transport-Security header"}]))
    else:
        out.append(_na("hsts_missing", "Needs HTTPS first."))
    if home_page:
        h = home_page.get("headers", {})
        missing = [n for n, ok in (("X-Content-Type-Options", h.get("x-content-type-options")),
                                   ("X-Frame-Options / CSP frame-ancestors", h.get("x-frame-options") or "frame-ancestors" in h.get("content-security-policy", "")))
                   if not ok]
        out.append(_result("security_headers", [{"url": final, "detail": "Missing: " + ", ".join(missing)}] if missing else []))
    else:
        out.append(_na("security_headers", "Home page didn't return HTML."))

    # ── Structured data, social & AI
    if home_page and "word_count" in home_page:
        any_schema = any(p.get("schema_types") for p in html)
        out.append(_result("schema_missing", [] if home_page.get("schema_types") else [
            {"url": final, "detail": "Home page has no JSON-LD" + ("" if any_schema else "; no page on the site has any")}]))
        out.append(_result("favicon_missing", [] if home_page.get("favicon") else [{"url": final, "detail": "No <link rel=\"icon\">"}]))
    else:
        out.append(_na("schema_missing", "Home page didn't return HTML."))
        out.append(_na("favicon_missing", "Home page didn't return HTML."))
    out.append(_result("schema_invalid", [{"url": p["final_url"], "detail": f"{p['schema_errors']} invalid JSON-LD block(s)"} for p in html if p.get("schema_errors")], n_html))
    out.append(_result("og_missing", page_items(lambda p: not (p.get("og", {}).get("title") and p.get("og", {}).get("image")),
                                                lambda p: "Missing " + " and ".join(k for k in ("og:title", "og:image") if not p.get("og", {}).get(k[3:]))), n_idx))
    llms = crawl["probes"]["llms"]
    llms_ok = llms["status"] == 200 and llms["hops"] == 0 and "<html" not in (llms.get("body_start") or "").lower()
    out.append(_na("llms_missing", "Ran out of time.") if llms["status"] is None else _result("llms_missing", [] if llms_ok else [{"url": llms["url"], "detail": f"HTTP {llms['status']}" if llms["status"] != 200 else "Not a text file"}]))

    for r in out:
        if r["status"] == "fail" and not r["summary"]:
            t = r["total"]
            r["summary"] = (_of(r["affected"], t, "pages") if t and CHECKS[r["check"]]["scope"] == "page"
                            else f"{r['affected']} URLs" if CHECKS[r["check"]]["scope"] == "page" else "")
    return out


def is_internal_url(url, host):
    h = (urlsplit(url).hostname or "").lower()
    return (h[4:] if h.startswith("www.") else h) == host


def severity_of(result):
    return result.get("severity") or CHECKS[result["check"]]["severity"]


def score(results, pages_total):
    """Overall + per-category 0-100 scores (see module docstring)."""
    cost, weight = defaultdict(float), defaultdict(float)
    for r in results:
        if r["status"] == "na":
            continue
        meta = CHECKS[r["check"]]
        cat = meta["category"]
        weight[cat] += SEVERITY_WEIGHT[meta["severity"]]
        if r["status"] == "fail":
            cw = SEVERITY_WEIGHT[severity_of(r)]   # a result may be worse than the catalog default
            if meta["scope"] == "page":
                share = min(1.0, r["affected"] / max(r.get("total") or pages_total or 1, 1))
                cost[cat] += cw * (0.25 + 0.75 * share)
            else:
                cost[cat] += cw
    cats = {c: max(0, round(100 * (1 - cost[c] / weight[c]))) for c in CATEGORIES if weight[c]}
    total_w = sum(weight.values())
    overall = max(0, round(100 * (1 - sum(cost.values()) / total_w))) if total_w else 0
    return overall, cats


def counts(results):
    """Failed checks per severity."""
    c = {s: 0 for s in SEVERITY_ORDER}
    for r in results:
        if r["status"] == "fail":
            c[severity_of(r)] += 1
    return c
