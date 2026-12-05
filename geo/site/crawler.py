"""
Crawl a website for the site audit. Standard library only.

crawl(start_url, max_pages) returns a plain dict (see Crawl.to_dict) that
geo/site/checks.py turns into results. Network access goes through one
function, `fetch_one(url, method) -> (status, headers, body)`, which does NOT
follow redirects (the crawler follows them itself so it can see each hop).
Tests pass a fake one.

Order of work:
  1. robots.txt and sitemaps (sitemap index files are followed, .gz too)
  2. pages: breadth-first from the start URL through internal links, then
     URLs that only the sitemap lists, until max_pages HTML pages or the
     time budget runs out. URLs robots.txt disallows for every crawler are
     recorded, not fetched.
  3. links found on pages that weren't crawled (files, external sites, pages
     past the limit): a quick status check, capped, so broken links show up
  4. probes: http → https, www vs bare domain, a made-up URL (soft 404),
     /llms.txt, and Google PageSpeed for the home page when
     PAGESPEED_API_KEY is set
"""
import gzip
import hashlib
import json
import os
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import uuid
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout, as_completed
from html.parser import HTMLParser

UA = "Mozilla/5.0 (compatible; SiteAuditBot/1.0)"
TIMEOUT = 12
MAX_BODY = 3 * 1024 * 1024
MAX_REDIRECTS = 6
WORKERS = 8
# Seconds for one whole crawl (pages, link checks, probes, PageSpeed). It must
# fit in one request to the engine: Vercel functions are short, the VPS isn't.
# SITE_AUDIT_TIME_BUDGET overrides; the audit reports pages it didn't reach.
def default_time_budget():
    raw = os.environ.get("SITE_AUDIT_TIME_BUDGET", "").strip()
    if raw.isdigit() and int(raw) > 0:
        return int(raw)
    return 50 if os.environ.get("VERCEL") else 200


PAGES_SHARE = 0.65           # of the budget for crawling pages; the rest for link checks
MAX_SITEMAP_FILES = 8
MAX_SITEMAP_URLS = 5000
MAX_EXTRA_LINK_CHECKS = 120  # internal non-page links + uncrawled internal pages
MAX_EXTERNAL_CHECKS = 60
_HTML_TYPES = ("text/html", "application/xhtml+xml")
_FILE_EXT = re.compile(r"\.(jpe?g|png|gif|svg|webp|avif|ico|pdf|zip|rar|gz|mp4|mp3|webm|mov|css|js|json|xml|txt|docx?|xlsx?|pptx?|woff2?|ttf|eot)$", re.I)


# ── Network ─────────────────────────────────────────────────────────────────

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def fetch_one(url, method="GET"):
    """One HTTP request, no redirect following. Returns (status, headers, body);
    status 0 means the request failed (DNS, TLS, timeout…) and body holds the
    reason as text."""
    req = urllib.request.Request(url, method=method, headers={
        "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Encoding": "gzip"})
    try:
        resp = _opener.open(req, timeout=TIMEOUT)
        status, headers = resp.status, resp.headers
        body = resp.read(MAX_BODY) if method != "HEAD" else b""
    except urllib.error.HTTPError as e:   # 3xx (no redirect handler), 4xx, 5xx
        status, headers = e.code, e.headers
        try:
            body = e.read(MAX_BODY) if method != "HEAD" else b""
        except Exception:
            body = b""
    except Exception as e:
        return 0, {}, f"{type(e).__name__}: {e}".encode()
    h = {k.lower(): v for k, v in (headers.items() if headers else [])}
    if body and h.get("content-encoding", "").lower() == "gzip":
        try:
            body = gzip.decompress(body)
        except Exception:
            pass
    return status, h, body


def normalize(url, base=None):
    """Absolute URL without fragment; scheme/host lower-cased; '' if not http(s)."""
    try:
        u = urllib.parse.urljoin(base, url.strip()) if base else url.strip()
        p = urllib.parse.urlsplit(u)
    except ValueError:
        return ""
    if p.scheme.lower() not in ("http", "https") or not p.hostname:
        return ""
    netloc = p.hostname.lower()
    if p.port and not ((p.scheme == "http" and p.port == 80) or (p.scheme == "https" and p.port == 443)):
        netloc += f":{p.port}"
    return urllib.parse.urlunsplit((p.scheme.lower(), netloc, p.path or "/", p.query, ""))


def site_host(url):
    h = (urllib.parse.urlsplit(url).hostname or "").lower()
    return h[4:] if h.startswith("www.") else h


def is_internal(url, host):
    return site_host(url) == host


# ── HTML parsing ────────────────────────────────────────────────────────────

class _PageParser(HTMLParser):
    _SKIP = {"script", "style", "noscript", "template", "svg", "head"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = None
        self._in_title = False
        self.meta = {}
        self.og = {}
        self.canonicals = []
        self.hreflang = []
        self.lang = ""
        self.h1s = []
        self._h1 = None
        self.links = []          # (href, nofollow, anchor text)
        self._a = None
        self.images = []         # (src, alt or None)
        self.jsonld = []         # raw strings
        self._jsonld = None
        self.resources = []      # src/href of scripts, images, styles, iframes (mixed content)
        self.favicon = False
        self.text = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag in self._SKIP:
            self._skip += 1
        if tag == "html" and a.get("lang"):
            self.lang = a["lang"].strip()
        elif tag == "title" and self.title is None:
            self._in_title, self.title = True, ""
        elif tag == "meta":
            name = (a.get("name") or "").lower()
            prop = (a.get("property") or "").lower()
            if name and name not in self.meta:
                self.meta[name] = a.get("content", "").strip()
            if prop.startswith("og:"):
                self.og.setdefault(prop[3:], a.get("content", "").strip())
        elif tag == "link":
            rel = (a.get("rel") or "").lower().split()
            if "canonical" in rel:
                self.canonicals.append(a.get("href", "").strip())
            if "alternate" in rel and a.get("hreflang"):
                self.hreflang.append((a["hreflang"].strip(), a.get("href", "").strip()))
            if "icon" in rel:
                self.favicon = True
            if "stylesheet" in rel and a.get("href"):
                self.resources.append(a["href"])
        elif tag == "h1":
            self._h1 = []
        elif tag == "a" and "href" in a:
            self._a = [a["href"], "nofollow" in (a.get("rel") or "").lower(), []]
        elif tag == "img":
            src = a.get("src") or a.get("data-src") or ""
            self.images.append((src, a["alt"] if "alt" in a else None))
            if a.get("src"):
                self.resources.append(a["src"])
        elif tag in ("script", "iframe", "source", "video", "audio") and a.get("src"):
            self.resources.append(a["src"])
        if tag == "script" and (a.get("type") or "").lower() == "application/ld+json":
            self._jsonld = []

    def handle_endtag(self, tag):
        if tag in self._SKIP and self._skip:
            self._skip -= 1
        if tag == "title":
            self._in_title = False
        elif tag == "h1" and self._h1 is not None:
            self.h1s.append(" ".join("".join(self._h1).split()))
            self._h1 = None
        elif tag == "a" and self._a is not None:
            href, nf, txt = self._a
            self.links.append((href, nf, " ".join("".join(txt).split())[:120]))
            self._a = None
        elif tag == "script" and self._jsonld is not None:
            self.jsonld.append("".join(self._jsonld))
            self._jsonld = None

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        if self._jsonld is not None:
            self._jsonld.append(data)
        if self._h1 is not None:
            self._h1.append(data)
        if self._a is not None:
            self._a[2].append(data)
        if not self._skip:
            self.text.append(data)


def _jsonld_types(raw_blocks):
    types, errors = [], 0
    def walk(o):
        if isinstance(o, dict):
            t = o.get("@type")
            for x in (t if isinstance(t, list) else [t]):
                if isinstance(x, str) and x not in types:
                    types.append(x)
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    for raw in raw_blocks:
        try:
            walk(json.loads(raw.strip()))
        except ValueError:
            errors += 1
    return types, errors


def _decode(body, headers):
    m = re.search(r"charset=([\w-]+)", headers.get("content-type", ""), re.I)
    for enc in ([m.group(1)] if m else []) + ["utf-8", "latin-1"]:
        try:
            return body.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    return body.decode("utf-8", errors="replace")


def parse_page(html, url):
    p = _PageParser()
    try:
        p.feed(html)
        p.close()
    except Exception:
        pass
    text = " ".join(" ".join(p.text).split())
    words = re.findall(r"\w+", text)
    types, ld_errors = _jsonld_types(p.jsonld)
    links, seen = [], set()
    for href, nofollow, anchor in p.links:
        if href.lower().startswith(("mailto:", "tel:", "javascript:", "#", "data:")):
            continue
        n = normalize(href, url)
        if n and n not in seen:
            seen.add(n)
            links.append({"url": n, "nofollow": nofollow, "text": anchor})
    mixed = []
    if url.startswith("https://"):
        mixed = sorted({normalize(r, url) for r in p.resources if r.strip().lower().startswith("http://")} - {""})
    robots = (p.meta.get("robots", "") + "," + p.meta.get("googlebot", "")).lower()
    return {
        "title": " ".join((p.title or "").split()) if p.title is not None else None,
        "meta_description": p.meta.get("description"),
        "meta_robots": robots.strip(","),
        "noindex": "noindex" in robots,
        "nofollow_page": "nofollow" in robots,
        "viewport": "viewport" in p.meta,
        "canonicals": [normalize(c, url) or c for c in p.canonicals],
        "hreflang": p.hreflang,
        "lang": p.lang,
        "h1s": [h for h in p.h1s if h] if p.h1s else [],
        "h1_count": len(p.h1s),
        "links": links,
        "images": [{"src": normalize(s, url) or s, "alt": a} for s, a in p.images],
        "schema_types": types,
        "schema_errors": ld_errors,
        "og": p.og,
        "favicon": p.favicon,
        "mixed_content": mixed[:20],
        "word_count": len(words),
        # Hash of the visible text: identical pages share it (duplicate content).
        "text_hash": hashlib.sha1(" ".join(words).lower().encode()).hexdigest() if len(words) >= 50 else None,
    }


# ── Fetching with redirects ─────────────────────────────────────────────────

def fetch(url, fetcher, method="GET"):
    """Follow redirects by hand. Returns a dict with status of the final hop,
    the chain of hops, headers, body and elapsed ms."""
    chain, cur, t0 = [], url, time.monotonic()
    for _ in range(MAX_REDIRECTS + 1):
        status, headers, body = fetcher(cur, method)
        if status in (301, 302, 303, 307, 308) and headers.get("location"):
            nxt = normalize(headers["location"], cur)
            chain.append({"url": cur, "status": status})
            if not nxt or nxt in (c["url"] for c in chain):
                return {"url": url, "final_url": cur, "status": status, "chain": chain, "headers": headers,
                        "body": b"", "ms": round((time.monotonic() - t0) * 1000), "error": "redirect loop"}
            cur = nxt
            continue
        return {"url": url, "final_url": cur, "status": status, "chain": chain, "headers": headers,
                "body": body if status else b"", "ms": round((time.monotonic() - t0) * 1000),
                "error": body.decode(errors="replace")[:200] if status == 0 else None}
    return {"url": url, "final_url": cur, "status": 0, "chain": chain, "headers": {}, "body": b"",
            "ms": round((time.monotonic() - t0) * 1000), "error": "too many redirects"}


def check_status(url, fetcher):
    """Cheap status check for a link: HEAD, then GET when HEAD isn't allowed."""
    r = fetch(url, fetcher, "HEAD")
    if r["status"] in (0, 403, 405, 501) or r["status"] >= 500:
        r = fetch(url, fetcher, "GET")
    return {"url": url, "status": r["status"], "final_url": r["final_url"], "hops": len(r["chain"]), "error": r["error"]}


# ── robots.txt and sitemaps ─────────────────────────────────────────────────

def parse_robots(text):
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(text.splitlines())
    sitemaps = [m.strip() for m in re.findall(r"(?im)^\s*sitemap\s*:\s*(\S+)", text)]
    # blocks_all: "Disallow: /" in the group that applies to every crawler (*)
    blocks_all, agents, in_rules = False, [], False
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        k, v = (x.strip() for x in line.split(":", 1))
        k = k.lower()
        if k == "user-agent":
            agents = [v] if in_rules else agents + [v]   # a user-agent after rules starts a new group
            in_rules = False
        elif k in ("disallow", "allow"):
            in_rules = True
            if k == "disallow" and v == "/" and "*" in agents:
                blocks_all = True
    return rp, sitemaps, blocks_all


def _sitemap_locs(xml):
    return [x.strip() for x in re.findall(r"<loc>\s*(.*?)\s*</loc>", xml, re.I | re.S)]


def read_sitemaps(candidates, fetcher, declared=()):
    """Follow sitemap index files. Returns (found sitemap urls, page urls, errors).
    A missing guessed location (/sitemap.xml) isn't an error; a sitemap that
    robots.txt or an index points to and that doesn't load is."""
    todo, done, urls, found, errors = list(candidates), set(), [], [], []
    declared = set(declared)
    while todo and len(done) < MAX_SITEMAP_FILES and len(urls) < MAX_SITEMAP_URLS:
        sm = todo.pop(0)
        if sm in done:
            continue
        done.add(sm)
        r = fetch(sm, fetcher)
        body = r["body"]
        if r["status"] != 200 or not body:
            if sm in declared:
                errors.append({"url": sm, "status": r["status"]})
            continue
        if body[:2] == b"\x1f\x8b":
            try:
                body = gzip.decompress(body)
            except Exception:
                errors.append({"url": sm, "status": r["status"], "error": "bad gzip"})
                continue
        xml = body.decode("utf-8", errors="replace")
        if "<urlset" not in xml and "<sitemapindex" not in xml:
            errors.append({"url": sm, "status": r["status"], "error": "not a sitemap"})
            continue
        found.append(sm)
        locs = [normalize(x) for x in _sitemap_locs(xml)]
        if "<sitemapindex" in xml:
            todo.extend(x for x in locs if x)
            declared.update(x for x in locs if x)
        else:
            urls.extend(x for x in locs if x)
    return found, list(dict.fromkeys(urls))[:MAX_SITEMAP_URLS], errors


# ── PageSpeed (optional) ────────────────────────────────────────────────────

def pagespeed(url, api_key, strategy="mobile"):
    """Lab performance score + real-user Core Web Vitals (when Google has
    them) for one URL. None when it can't be fetched."""
    q = urllib.parse.urlencode({"url": url, "strategy": strategy, "category": "performance", "key": api_key})
    try:
        with urllib.request.urlopen(f"https://www.googleapis.com/pagespeedonline/v5/runPagespeed?{q}", timeout=60) as r:
            d = json.loads(r.read())
    except Exception:
        return None
    lh = d.get("lighthouseResult", {})
    audits = lh.get("audits", {})
    field = (d.get("loadingExperience") or {})
    if not field.get("metrics"):
        field = d.get("originLoadingExperience") or {}
    fm = field.get("metrics") or {}
    def fp(key):
        m = fm.get(key) or {}
        return {"p75": m.get("percentile"), "category": m.get("category")} if m else None
    opps = [{"id": k, "title": a.get("title"), "savings_ms": round((a.get("details") or {}).get("overallSavingsMs") or 0)}
            for k, a in audits.items()
            if (a.get("details") or {}).get("type") == "opportunity" and ((a.get("details") or {}).get("overallSavingsMs") or 0) >= 300]
    opps.sort(key=lambda o: -o["savings_ms"])
    return {
        "strategy": strategy,
        "score": round(((lh.get("categories", {}).get("performance") or {}).get("score") or 0) * 100),
        "lcp_ms": (audits.get("largest-contentful-paint") or {}).get("numericValue"),
        "cls": (audits.get("cumulative-layout-shift") or {}).get("numericValue"),
        "tbt_ms": (audits.get("total-blocking-time") or {}).get("numericValue"),
        "field": {"lcp": fp("LARGEST_CONTENTFUL_PAINT_MS"), "inp": fp("INTERACTION_TO_NEXT_PAINT"),
                  "cls": fp("CUMULATIVE_LAYOUT_SHIFT_SCORE"), "overall": field.get("overall_category")} if fm else None,
        "opportunities": opps[:6],
    }


# ── The crawl ───────────────────────────────────────────────────────────────

def _page_record(r, depth, parsed):
    h = r["headers"]
    rec = {
        "url": r["url"], "final_url": r["final_url"], "status": r["status"], "ms": r["ms"],
        "depth": depth, "chain": r["chain"], "error": r["error"],
        "content_type": h.get("content-type", ""), "bytes": len(r["body"] or b""),
        "x_robots": h.get("x-robots-tag", ""),
        "hsts": bool(h.get("strict-transport-security")),
        "headers": {k: h.get(k, "") for k in ("x-content-type-options", "x-frame-options", "content-security-policy")},
    }
    if parsed:
        rec.update(parsed)
        if "noindex" in rec["x_robots"].lower():
            rec["noindex"] = True
    return rec


def crawl(start_url, max_pages=100, fetcher=fetch_one, time_budget=None, pagespeed_key=None, workers=WORKERS):
    start = normalize(start_url if "://" in start_url else f"https://{start_url}")
    if not start:
        raise ValueError(f"Not a website address: {start_url!r}")
    host = site_host(start)
    root = urllib.parse.urlunsplit(urllib.parse.urlsplit(start)[:2] + ("/", "", ""))
    budget = time_budget or default_time_budget()
    t_start = time.monotonic()
    pages_deadline = t_start + budget * PAGES_SHARE
    deadline = t_start + budget
    left = lambda: max(0.0, deadline - time.monotonic())
    pool = ThreadPoolExecutor(max_workers=workers)
    side = ThreadPoolExecutor(max_workers=5)        # probes + PageSpeed, alongside the crawl

    # 1. Home page first: its final URL decides the scheme/host everything else uses.
    home = fetch(start, fetcher)
    base = urllib.parse.urlunsplit(urllib.parse.urlsplit(home["final_url"])[:2] + ("/", "", "")) if home["status"] else root

    # Probes and PageSpeed (can take ~30 s on its own) start now and run in the background.
    bare = urllib.parse.urlsplit(base).hostname or host
    other_host = bare[4:] if bare.startswith("www.") else "www." + bare
    probe_urls = {
        "http": f"http://{bare}/",
        "other_host": f"https://{other_host}/",
        "missing": urllib.parse.urljoin(base, f"/this-page-should-not-exist-{uuid.uuid4().hex[:10]}"),
        "llms": urllib.parse.urljoin(base, "/llms.txt"),
    }
    probe_jobs = {k: side.submit(fetch, u, fetcher) for k, u in probe_urls.items()}
    key = pagespeed_key if pagespeed_key is not None else os.environ.get("PAGESPEED_API_KEY", "").strip()
    psi_job = side.submit(pagespeed, home["final_url"], key) if key and home["status"] == 200 else None

    robots_r = fetch(urllib.parse.urljoin(base, "/robots.txt"), fetcher)
    robots_ok = robots_r["status"] == 200 and bool(robots_r["body"].strip())
    robots_text = _decode(robots_r["body"], robots_r["headers"]) if robots_ok else ""
    if robots_ok and "<html" in robots_text[:500].lower():   # a 200 HTML page isn't a robots.txt
        robots_ok, robots_text = False, ""
    rp, sm_refs, blocks_all = parse_robots(robots_text) if robots_ok else (None, [], False)

    declared = [normalize(s, base) for s in sm_refs if normalize(s, base)]
    sm_candidates = list(dict.fromkeys(declared + [urllib.parse.urljoin(base, "/sitemap.xml"),
                                                   urllib.parse.urljoin(base, "/sitemap_index.xml")]))
    sitemaps, sitemap_urls, sitemap_errors = read_sitemaps(sm_candidates, fetcher, declared)

    def allowed(u):
        return rp is None or rp.can_fetch("*", u) or blocks_all   # blocks_all is reported, but we still audit

    # 2. Pages, breadth-first, in small batches so the time budget is respected.
    pages, seen, blocked = {}, {start}, []
    inlinks = {}                     # target url → list of source pages (first few)
    link_count = {}
    def note_links(rec):
        for l in rec.get("links", []):
            if is_internal(l["url"], host):
                src = inlinks.setdefault(l["url"], [])
                if len(src) < 5:
                    src.append(rec["final_url"])
                link_count[l["url"]] = link_count.get(l["url"], 0) + 1

    def load(item):
        url, depth = item
        r = home if url == start else fetch(url, fetcher)
        ctype = r["headers"].get("content-type", "").lower()
        parsed = None
        if r["status"] == 200 and r["body"] and (not ctype or ctype.startswith(_HTML_TYPES)) \
                and is_internal(r["final_url"], host):
            parsed = parse_page(_decode(r["body"], r["headers"]), r["final_url"])
        return _page_record(r, depth, parsed)

    frontier = [(start, 0)]
    sitemap_phase = False
    while frontier and len(pages) < max_pages and time.monotonic() < pages_deadline:
        batch = frontier[: min(max_pages - len(pages), workers * 2)]
        frontier = frontier[len(batch):]
        nxt = []
        for rec in pool.map(load, batch):
            pages[rec["url"]] = rec
            if rec.get("final_url") and rec["final_url"] != rec["url"]:
                seen.add(rec["final_url"])
            note_links(rec)
            if rec.get("nofollow_page"):
                continue
            for l in rec.get("links", []):
                u = l["url"]
                if u in seen or not is_internal(u, host) or _FILE_EXT.search(urllib.parse.urlsplit(u).path):
                    continue
                seen.add(u)
                if not allowed(u):
                    blocked.append(u)
                    continue
                nxt.append((u, rec["depth"] + 1 if rec["depth"] is not None else None))
        frontier = frontier + nxt
        if not frontier and not sitemap_phase:
            # Links exhausted: crawl what only the sitemap knows about (orphan candidates).
            sitemap_phase = True
            frontier = [(u, None) for u in sitemap_urls if u not in seen and is_internal(u, host) and allowed(u)]
            seen.update(u for u, _ in frontier)
    truncated = bool(frontier) or len(pages) >= max_pages
    timed_out = bool(frontier) and len(pages) < max_pages

    # 3. Status of links we didn't crawl, with whatever time is left (keep a few
    #    seconds for PageSpeed / probes to land and the results to be saved).
    crawled = set(pages) | {p["final_url"] for p in pages.values()}
    internal_extra = [u for u in inlinks if u not in crawled and allowed(u)][:MAX_EXTRA_LINK_CHECKS]
    ext_sources = {}
    for p in pages.values():
        for l in p.get("links", []):
            if not is_internal(l["url"], host):
                ext_sources.setdefault(l["url"], [])
                if len(ext_sources[l["url"]]) < 3:
                    ext_sources[l["url"]].append(p["final_url"])
    external = list(ext_sources)[:MAX_EXTERNAL_CHECKS]
    link_status = {}
    jobs = [pool.submit(check_status, u, fetcher) for u in internal_extra + external]
    try:
        for f in as_completed(jobs, timeout=max(0.0, left() - 3)):
            res = f.result()
            link_status[res["url"]] = res
    except FutureTimeout:
        for f in jobs:
            f.cancel()
    links_unchecked = len(jobs) - len(link_status)

    # 4. Collect the probes and PageSpeed.
    probes = {}
    for k, job in probe_jobs.items():
        try:
            probes[k] = job.result(timeout=max(1.0, left()))
        except Exception:
            probes[k] = {"url": probe_urls[k], "final_url": probe_urls[k], "status": None, "chain": [], "body": b""}
    psi = None
    if psi_job:
        try:
            psi = psi_job.result(timeout=max(1.0, left()))
        except Exception:
            psi = None
    pool.shutdown(wait=False, cancel_futures=True)
    side.shutdown(wait=False, cancel_futures=True)

    def probe(name):
        r = probes[name]
        return {"url": probe_urls[name], "status": r["status"], "final_url": r["final_url"], "hops": len(r["chain"]),
                "body_start": (r["body"] or b"")[:200].decode(errors="replace") if name == "llms" else None}

    return {
        "start_url": start,
        "base": base,
        "host": host,
        "home": {"status": home["status"], "final_url": home["final_url"], "error": home["error"], "ms": home["ms"],
                 "chain": home["chain"]},
        "max_pages": max_pages,
        "truncated": truncated,
        "timed_out": timed_out,
        "duration_s": round(time.monotonic() - t_start, 1),
        "time_budget": budget,
        "links_unchecked": links_unchecked,
        "robots": {"url": urllib.parse.urljoin(base, "/robots.txt"), "ok": robots_ok, "status": robots_r["status"],
                   "blocks_all": blocks_all, "sitemaps": sm_refs, "text": robots_text[:3000]},
        "blocked_by_robots": blocked[:200],
        "sitemaps": sitemaps,
        "sitemap_errors": sitemap_errors,
        "sitemap_urls": sitemap_urls,
        "pages": list(pages.values()),
        "inlinks": inlinks,
        "link_count": link_count,
        "link_status": link_status,
        "external_sources": {u: ext_sources[u] for u in external},
        "probes": {k: probe(k) for k in probes},
        "pagespeed": psi,
    }
