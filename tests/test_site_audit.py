"""Site audit: crawler + checks on a fake website, scoring, and issue tracking
across audits (status a person set survives; fixes are verified or reopened)."""
from datetime import datetime, timedelta, timezone

import pytest

from geo.models import Client, SiteAudit, SiteAuditResult, SiteIssue
from geo.site import checks, crawler, runner

NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
FILLER = " ".join(f"word{i}" for i in range(400))


def page(title, body="", meta="A clear description of this page that is long enough to be useful to searchers.",
         canonical=None, head_extra="", lang="en"):
    canon = f'<link rel="canonical" href="{canonical}">' if canonical else ""
    meta_tag = f'<meta name="description" content="{meta}">' if meta is not None else ""
    title_tag = f"<title>{title}</title>" if title is not None else ""
    return (f'<!doctype html><html lang="{lang}"><head>{title_tag}{meta_tag}{canon}'
            f'<meta name="viewport" content="width=device-width"><link rel="icon" href="/f.ico">{head_extra}</head>'
            f"<body>{body}</body></html>")


HOME = page(
    "Acme Widgets – Industrial widgets made to order | Acme", canonical="https://acme.com/",
    head_extra='<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>'
               '<meta property="og:title" content="Acme"><meta property="og:image" content="https://acme.com/og.png">',
    body=f"""<h1>Acme widgets</h1><p>{FILLER}</p>
      <a href="/about">About</a> <a href="/services">Services</a> <a href="/broken">Gone</a>
      <a href="/old">Old</a> <a href="/secret">Secret</a> <a href="https://ext.com/dead">dead</a>
      <a href="https://ext.com/ok">ok</a> <a href="mailto:x@acme.com">mail</a>
      <img src="http://acme.com/hero.jpg" alt="Hero"><img src="/logo.png">""")
SITE = {
    "https://acme.com/": (200, {"content-type": "text/html; charset=utf-8", "strict-transport-security": "max-age=1",
                                "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN"}, HOME),
    "https://acme.com/robots.txt": (200, {"content-type": "text/plain"},
                                    "User-agent: *\nDisallow: /private/\n\nSitemap: https://acme.com/sitemap.xml\n"),
    "https://acme.com/sitemap.xml": (200, {"content-type": "application/xml"},
        "<urlset><url><loc>https://acme.com/</loc></url><url><loc>https://acme.com/about</loc></url>"
        "<url><loc>https://acme.com/orphan</loc></url><url><loc>https://acme.com/broken</loc></url></urlset>"),
    "https://acme.com/about": (200, {"content-type": "text/html"},
        page("Same title", meta=None, canonical="https://acme.com/about", body="<h1>About</h1><p>short page</p><a href='/private/x'>p</a>")),
    "https://acme.com/services": (200, {"content-type": "text/html"},
        page("Same title", canonical="https://acme.com/services", body=f"<h1>One</h1><h1>Two</h1><p>{FILLER}</p>")),
    "https://acme.com/old": (301, {"location": "/new"}, ""),
    "https://acme.com/new": (200, {"content-type": "text/html"},
        page("The new page about widget maintenance plans", canonical="https://acme.com/new", body=f"<h1>New</h1><p>{FILLER} x</p>")),
    "https://acme.com/secret": (200, {"content-type": "text/html"},
        page("Secret page title that is long enough ok", head_extra='<meta name="robots" content="noindex">', body="<h1>S</h1>")),
    "https://acme.com/orphan": (200, {"content-type": "text/html"},
        page("An orphan page that nothing links to at all", canonical="https://acme.com/orphan", body=f"<h1>O</h1><p>{FILLER} y</p>")),
    "http://acme.com/": (301, {"location": "https://acme.com/"}, ""),
    "https://www.acme.com/": (301, {"location": "https://acme.com/"}, ""),
    "https://ext.com/ok": (200, {}, ""),
}


def fake_fetcher(site):
    def f(url, method="GET"):
        status, headers, body = site.get(url, (404, {"content-type": "text/html"}, "<html><body>nope</body></html>"))
        return status, headers, body.encode() if isinstance(body, str) else body
    return f


@pytest.fixture(scope="module")
def crawl():
    return crawler.crawl("acme.com", 50, fetcher=fake_fetcher(SITE), pagespeed_key="")


@pytest.fixture(scope="module")
def results(crawl):
    return {r["check"]: r for r in checks.run(crawl)}


def urls(r):
    return {i["url"] for i in r["items"]}


def test_crawl_follows_links_then_sitemap_and_respects_robots(crawl):
    crawled = {p["url"] for p in crawl["pages"]}
    assert {"https://acme.com/", "https://acme.com/about", "https://acme.com/old", "https://acme.com/orphan"} <= crawled
    orphan = next(p for p in crawl["pages"] if p["url"] == "https://acme.com/orphan")
    assert orphan["depth"] is None                                  # reached only through the sitemap
    assert "https://acme.com/private/x" in crawl["blocked_by_robots"]
    assert "https://acme.com/private/x" not in crawled
    old = next(p for p in crawl["pages"] if p["url"] == "https://acme.com/old")
    assert old["final_url"] == "https://acme.com/new" and old["chain"][0]["status"] == 301
    assert crawl["sitemaps"] == ["https://acme.com/sitemap.xml"]


def test_every_check_in_catalog_returns_one_result(results):
    assert set(results) == set(checks.CHECKS)


def test_on_page_and_link_findings(results):
    assert results["site_unreachable"]["status"] == "pass"
    assert urls(results["title_duplicate"]) == {"https://acme.com/about", "https://acme.com/services"}
    assert "https://acme.com/about" in urls(results["meta_missing"])
    assert urls(results["h1_multiple"]) == {"https://acme.com/services"}
    assert "https://acme.com/about" in urls(results["thin_content"])
    broken = results["broken_internal_links"]
    assert urls(broken) == {"https://acme.com/broken"} and broken["items"][0]["sources"] == ["https://acme.com/"]
    assert urls(results["internal_redirects"]) == {"https://acme.com/old"}
    assert urls(results["broken_external_links"]) == {"https://ext.com/dead"}
    assert urls(results["img_alt_missing"]) == {"https://acme.com/"}
    assert urls(results["mixed_content"]) == {"https://acme.com/"}


def test_indexing_findings(results):
    assert urls(results["noindex_pages"]) == {"https://acme.com/secret"}
    assert urls(results["orphan_pages"]) == {"https://acme.com/orphan"}
    assert urls(results["sitemap_bad_urls"]) == {"https://acme.com/broken"}
    assert "https://acme.com/secret" not in urls(results["canonical_missing"])   # noindex pages are skipped
    assert results["robots_blocks_all"]["status"] == "pass"
    assert results["soft_404"]["status"] == "pass"
    assert results["blocked_by_robots"]["status"] == "fail"


def test_site_level_findings(results):
    assert results["https_missing"]["status"] == "pass"
    assert results["http_not_redirected"]["status"] == "pass"
    assert results["host_duplicate"]["status"] == "pass"
    assert results["hsts_missing"]["status"] == "pass"
    assert results["security_headers"]["status"] == "pass"
    assert results["schema_missing"]["status"] == "pass"
    assert results["llms_missing"]["status"] == "fail"
    assert results["pagespeed_mobile"]["status"] == "na"           # no API key → not checked, not scored


def test_unreachable_site_marks_everything_else_na():
    crawl = crawler.crawl("down.example", 10, fetcher=lambda u, m="GET": (0, {}, b"URLError: timed out"), pagespeed_key="")
    res = checks.run(crawl)
    assert [r["check"] for r in res if r["status"] == "fail"] == ["site_unreachable"]
    assert all(r["status"] == "na" for r in res if r["check"] != "site_unreachable")


def test_robots_parsing_detects_disallow_all_only_for_star_group():
    _, maps, blocks = crawler.parse_robots("User-agent: *\nDisallow: /\nSitemap: https://x.com/s.xml")
    assert blocks and maps == ["https://x.com/s.xml"]
    _, _, blocks = crawler.parse_robots("User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /tmp/")
    assert not blocks


def test_score_penalises_by_severity_and_share_of_pages():
    clean = [{"check": c, "status": "pass", "affected": 0, "total": 10} for c in checks.CHECKS]
    overall, cats = checks.score(clean, 10)
    assert overall == 100 and set(cats) == set(checks.CATEGORIES)

    one_page = [dict(r, status="fail", affected=1) if r["check"] == "title_missing" else r for r in clean]
    all_pages = [dict(r, status="fail", affected=10) if r["check"] == "title_missing" else r for r in clean]
    s1, c1 = checks.score(one_page, 10)
    s2, c2 = checks.score(all_pages, 10)
    assert 100 > c1["onpage"] > c2["onpage"] and s1 > s2

    na = [dict(r, status="na") if r["check"] == "pagespeed_mobile" else r for r in clean]
    assert checks.score(na, 10)[0] == 100


# ── Issue tracking ──────────────────────────────────────────────────────────

def make_client(session, enabled=True):
    c = Client(name="Acme", domain="acme.com", site_audit_enabled=enabled)
    session.add(c)
    session.flush()
    return c


def fake_crawl(pages=3):
    return {"pages": [{"url": f"https://acme.com/{i}", "final_url": f"https://acme.com/{i}", "status": 200, "ms": 100,
                       "depth": 1, "chain": [], "word_count": 500, "title": "t"} for i in range(pages)],
            "duration_s": 1.0, "truncated": False, "timed_out": False, "sitemaps": [], "sitemap_urls": [],
            "link_status": {}, "home": {"final_url": "https://acme.com/"}, "pagespeed": None}


def results_with(**status):
    """Every check passes except those given: name=('fail', affected) or name='na'."""
    out = []
    for c in checks.CHECKS:
        st = status.get(c, "pass")
        if isinstance(st, tuple):
            out.append({"check": c, "status": "fail", "affected": st[1], "total": 3, "summary": f"{st[1]} of 3 pages",
                        "items": [{"url": f"https://acme.com/{i}", "detail": ""} for i in range(st[1])]})
        else:
            out.append({"check": c, "status": st, "affected": 0, "total": 3, "summary": "", "items": []})
    return out


def audit_once(session, client, res, when):
    a = runner.open_audit(session, client, "manual", now=when)
    out = runner.save_results(session, client, a, fake_crawl(), res, now=when)
    session.flush()
    return a, out


def issue(session, check):
    return session.query(SiteIssue).filter_by(check=check).one()


def test_issue_lifecycle_open_reopen_verify(session):
    c = make_client(session)
    a1, out = audit_once(session, c, results_with(title_missing=("fail", 2), llms_missing=("fail", 1)), NOW)
    assert out["new"] == 2 and a1.status == "done" and a1.score < 100
    t = issue(session, "title_missing")
    assert t.status == "open" and t.active and t.affected == 2 and t.fix and t.title
    assert session.query(SiteAuditResult).filter_by(audit_id=a1.id).count() == len(checks.CHECKS)

    t.status = "done"                              # someone says they fixed it…
    issue(session, "llms_missing").status = "ignored"
    _, out = audit_once(session, c, results_with(title_missing=("fail", 1), llms_missing=("fail", 1)), NOW + timedelta(days=7))
    t = issue(session, "title_missing")
    assert out["reopened"] == 1 and t.status == "open" and t.reopened_at is not None   # …but it's still there
    assert t.affected == 1 and t.affected_before == 2
    assert issue(session, "llms_missing").status == "ignored"                         # never touched by audits

    _, out = audit_once(session, c, results_with(llms_missing=("fail", 1)), NOW + timedelta(days=14))
    t = issue(session, "title_missing")
    assert out["resolved"] == 1 and not t.active and t.status == "done" and t.resolved_at is not None


def test_na_result_leaves_issue_untouched(session):
    c = make_client(session)
    audit_once(session, c, results_with(core_web_vitals=("fail", 1)), NOW)
    audit_once(session, c, results_with(core_web_vitals="na"), NOW + timedelta(days=7))
    i = issue(session, "core_web_vitals")
    assert i.active and i.status == "open"


def test_open_audit_requires_enabled_and_one_at_a_time(session):
    off = make_client(session, enabled=False)
    with pytest.raises(runner.SiteAuditError, match="enabled"):
        runner.open_audit(session, off, "manual", now=NOW)

    c = Client(name="Beta", domain="https://www.beta.io/path", site_audit_enabled=True)
    session.add(c)
    session.flush()
    a = runner.open_audit(session, c, "manual", now=NOW)
    assert a.start_url == "https://www.beta.io/"
    with pytest.raises(runner.SiteAuditError, match="already running"):
        runner.open_audit(session, c, "manual", now=NOW + timedelta(minutes=2))
    runner.open_audit(session, c, "manual", now=NOW + timedelta(hours=1))     # stale one is closed
    assert session.get(SiteAudit, a.id).status == "failed"


def test_due_follows_frequency(session):
    weekly = make_client(session)
    monthly = Client(name="M", domain="m.com", site_audit_enabled=True, site_audit_frequency="monthly")
    manual = Client(name="O", domain="o.com", site_audit_enabled=True, site_audit_frequency="off")
    session.add_all([monthly, manual])
    session.flush()
    assert {c["id"] for c in runner.due(session, NOW)} == {weekly.id, monthly.id}   # never audited

    for c in (weekly, monthly):
        audit_once(session, c, results_with(), NOW - timedelta(days=8))
    assert {c["id"] for c in runner.due(session, NOW)} == {weekly.id}


def test_time_budget_stops_crawl_early_and_reports_it(monkeypatch):
    import time as _t
    slow = fake_fetcher(SITE)
    def fetcher(url, method="GET"):
        if "/about" in url or "/services" in url:
            _t.sleep(0.6)
        return slow(url, method)
    c = crawler.crawl("acme.com", 50, fetcher=fetcher, pagespeed_key="", time_budget=1)
    assert c["time_budget"] == 1
    assert c["duration_s"] < 4                      # stayed near the budget
    res = {r["check"]: r for r in checks.run(c)}
    assert res["site_unreachable"]["status"] == "pass"


def test_default_budget_is_short_on_vercel(monkeypatch):
    monkeypatch.delenv("SITE_AUDIT_TIME_BUDGET", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    assert crawler.default_time_budget() == 50
    monkeypatch.setenv("SITE_AUDIT_TIME_BUDGET", "40")
    assert crawler.default_time_budget() == 40
    monkeypatch.delenv("VERCEL")
    monkeypatch.delenv("SITE_AUDIT_TIME_BUDGET")
    assert crawler.default_time_budget() == 200
