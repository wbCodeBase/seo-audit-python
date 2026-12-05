"""
One site audit for one client, and the schedule.

  run(client_id, trigger)   crawl the client's site, score it, save the audit,
                            its per-check results and the tracked issues
  plan()                    clients whose scheduled audit is due (cron)

The crawl runs between two short database sessions (it can take a couple of
minutes, and Supabase's pooler shouldn't hold a connection that long).

Issue tracking (save_results):
  check fails, no issue yet         → new issue, status open
  check fails, issue marked done    → reopened (status open, reopened_at) — the fix didn't hold
  check fails, issue was resolved   → active again; reopened if it had been closed as done
  check passes, issue active        → active=False, resolved_at; open / in progress → done
  check "na" (couldn't check)       → issue left exactly as it was
"Ignored" is never changed by an audit.
"""
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update

from geo.site import checks, crawler

STALE_AFTER = timedelta(minutes=15)
DUE_GAP = {"weekly": timedelta(days=6, hours=12), "monthly": timedelta(days=27)}


class SiteAuditError(Exception):
    pass


def _now():
    return datetime.now(timezone.utc)


def _aware(dt):
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def start_url(client):
    d = (client.domain or "").strip().lower()
    d = d.split("://", 1)[-1].split("/", 1)[0]
    if not d or "." not in d:
        raise SiteAuditError("This client has no website domain set (Settings → Client details).")
    return f"https://{d}/"


def open_audit(s, client, trigger, now=None):
    """Validate and create the 'running' audit row."""
    from geo.models import SiteAudit
    now = now or _now()
    if not client.site_audit_enabled:
        raise SiteAuditError("Site audit isn't enabled for this client. An admin can turn it on in Settings.")
    running = s.scalars(select(SiteAudit).where(SiteAudit.client_id == client.id, SiteAudit.status == "running")).all()
    for a in running:
        if now - _aware(a.started_at) < STALE_AFTER:
            raise SiteAuditError("An audit of this site is already running. Wait for it to finish.")
        a.status, a.error, a.finished_at = "failed", "Interrupted (didn't finish).", now
    audit = SiteAudit(client_id=client.id, trigger=trigger, status="running", start_url=start_url(client),
                      max_pages=max(1, min(client.site_audit_max_pages or 100, 100)), started_at=now)
    s.add(audit)
    s.flush()
    return audit


def _compact_pages(crawl, results):
    issues = {}
    for r in results:
        if r["status"] == "fail" and checks.CHECKS[r["check"]]["scope"] == "page":
            for it in r["items"]:
                issues.setdefault(it["url"], set()).add(r["check"])
    out = []
    for p in crawl["pages"]:
        u = p["final_url"] if p["status"] == 200 else p["url"]
        out.append({"url": u, "status": p["status"], "ms": p["ms"], "depth": p["depth"],
                    "title": (p.get("title") or "")[:150], "words": p.get("word_count"),
                    "noindex": bool(p.get("noindex")), "redirect": p["final_url"] if p["chain"] else None,
                    "issues": sorted(issues.get(u, ()))})
    return out


def save_results(s, client, audit, crawl, results, now=None):
    """Score the audit and update the client's tracked issues (rules above)."""
    from geo.models import SiteAuditResult, SiteIssue
    now = now or _now()
    html_pages = sum(1 for p in crawl["pages"] if p["status"] == 200 and "word_count" in p)
    overall, cats = checks.score(results, html_pages)

    audit.status, audit.finished_at = "done", now
    audit.pages_crawled = len(crawl["pages"])
    audit.score, audit.scores, audit.counts = overall, cats, checks.counts(results)
    audit.pages = _compact_pages(crawl, results)
    audit.stats = {
        "duration_s": crawl["duration_s"], "truncated": crawl["truncated"], "timed_out": crawl["timed_out"],
        "time_budget": crawl.get("time_budget"), "links_unchecked": crawl.get("links_unchecked", 0),
        "html_pages": html_pages, "sitemaps": crawl["sitemaps"], "sitemap_urls": len(crawl["sitemap_urls"]),
        "links_checked": len(crawl["link_status"]), "final_url": crawl["home"]["final_url"],
        "pagespeed": {k: crawl["pagespeed"][k] for k in ("score", "lcp_ms", "cls", "tbt_ms", "field")} if crawl.get("pagespeed") else None,
        "checks_run": sum(1 for r in results if r["status"] != "na"),
        "checks_passed": sum(1 for r in results if r["status"] == "pass"),
    }

    existing = {i.check: i for i in s.scalars(select(SiteIssue).where(SiteIssue.client_id == client.id))}
    opened = reopened = resolved = 0
    for r in results:
        meta = checks.CHECKS[r["check"]]
        sev = checks.severity_of(r)
        s.add(SiteAuditResult(audit_id=audit.id, client_id=client.id, check=r["check"], status=r["status"],
                              severity=sev, affected=r["affected"]))
        row = existing.get(r["check"])
        if r["status"] == "fail":
            if row is None:
                row = SiteIssue(client_id=client.id, check=r["check"], status="open", first_seen_at=now)
                s.add(row)
                opened += 1
            else:
                row.affected_before = row.affected if row.active else 0
                if row.status == "done":
                    row.status, row.status_changed_at, row.reopened_at = "open", now, now
                    reopened += 1
            row.category, row.severity, row.title = meta["category"], sev, meta["title"]
            row.why, row.fix, row.snippet = meta["why"], meta["fix"], meta["snippet"]
            row.summary, row.affected, row.items = r["summary"], r["affected"], r["items"]
            row.active, row.last_seen_at, row.resolved_at, row.last_audit_id = True, now, None, audit.id
        elif r["status"] == "pass" and row is not None and row.active:
            row.affected_before, row.affected = row.affected, 0
            row.active, row.resolved_at, row.last_audit_id = False, now, audit.id
            if row.status in ("open", "in_progress"):
                row.status, row.status_changed_at = "done", now
            resolved += 1
    audit.stats = {**audit.stats, "issues_new": opened, "issues_reopened": reopened, "issues_resolved": resolved}
    return {"score": overall, "scores": cats, "new": opened, "reopened": reopened, "resolved": resolved}


def run(client_id, trigger="manual", settings=None, fetcher=None, crawl_fn=None):
    from geo.config import get_settings
    from geo.db import session_scope
    from geo.models import Client, SiteAudit

    settings = settings or get_settings()
    if not settings.database_url:
        return {"ok": False, "error": "DATABASE_URL is not set."}
    crawl_fn = crawl_fn or crawler.crawl

    with session_scope(settings.database_url) as s:
        client = s.get(Client, client_id)
        if client is None:
            raise SiteAuditError("No such client.")
        audit = open_audit(s, client, trigger)
        audit_id, url, max_pages = audit.id, audit.start_url, audit.max_pages

    try:
        crawl = crawl_fn(url, max_pages, **({"fetcher": fetcher} if fetcher else {}))
        results = checks.run(crawl)
    except Exception as e:
        with session_scope(settings.database_url) as s:
            s.execute(update(SiteAudit).where(SiteAudit.id == audit_id).values(
                status="failed", error=f"{type(e).__name__}: {e}"[:1000], finished_at=_now()))
        return {"ok": False, "audit_id": audit_id, "error": f"The crawl failed: {type(e).__name__}: {e}"}

    with session_scope(settings.database_url) as s:
        client = s.get(Client, client_id)
        audit = s.get(SiteAudit, audit_id)
        summary = save_results(s, client, audit, crawl, results)
    return {"ok": True, "audit_id": audit_id, "pages": len(crawl["pages"]), **summary}


def due(s, now=None):
    """Enabled clients whose weekly / monthly audit is due."""
    from sqlalchemy import func
    from geo.models import Client, SiteAudit
    now = now or _now()
    clients = s.scalars(select(Client).where(Client.site_audit_enabled.is_(True))).all()
    last = dict(s.execute(select(SiteAudit.client_id, func.max(SiteAudit.started_at))
                          .where(SiteAudit.status == "done").group_by(SiteAudit.client_id)).all())
    out = []
    for c in clients:
        gap = DUE_GAP.get(c.site_audit_frequency or "weekly")
        if gap is None:
            continue
        prev = _aware(last.get(c.id))
        if prev is None or now - prev >= gap:
            out.append({"id": c.id, "name": c.name, "domain": c.domain})
    return out


def plan(settings=None):
    from geo.config import get_settings
    from geo.db import session_scope
    settings = settings or get_settings()
    if not settings.database_url:
        return {"ok": False, "error": "DATABASE_URL is not set."}
    with session_scope(settings.database_url) as s:
        return {"ok": True, "clients": due(s)}
