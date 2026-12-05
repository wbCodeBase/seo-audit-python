"""
Local / server entry point (also what the Docker app container runs):

  python -m geo run                              one full audit run (same as the Vercel cron)
  python -m geo sync                             copy sheet settings into the database (no AI calls)
  python -m geo metrics [--days N]               score sentiment + recompute daily metrics
                                                 (default: last METRICS_DAYS days; use a big N to backfill)
  python -m geo make-admin EMAIL                 give a signed-up user full admin access
  python -m geo add-member EMAIL CLIENT [viewer|editor|manager]
                                                 see (viewer), manage questions (editor) or also run + see spend (manager)
  python -m geo remove-member EMAIL CLIENT
  python -m geo invite EMAIL admin               grant admin now, or on first sign-in if not signed up yet
  python -m geo invite EMAIL CLIENT [viewer|editor|manager]
  python -m geo fixes [CLIENT_ID]               rebuild "What to fix" (all clients, or one)
  python -m geo site-audit CLIENT_ID             technical / SEO audit of that client's website (saved)
  python -m geo site-crawl URL [MAX_PAGES]       same checks for any URL, printed only (default 25 pages)
  python -m geo browser-login chatgpt|claude   sign in once in a visible browser (Live check browser engines)
  python -m geo ask ENGINE "PROMPT" [CLIENT_ID]  one live answer as JSON, nothing saved
                                                 (ENGINE: chatgpt_browser, claude_browser, chatgpt, claude, …)
"""
import json
import os
import sys

from geo.config import load_dotenv


def _db_url():
    url = os.environ.get("DATABASE_URL_DIRECT", "").strip() or os.environ.get("DATABASE_URL", "").strip()
    if not url:
        sys.exit("DATABASE_URL (or DATABASE_URL_DIRECT) not set.")
    return url


def _print(obj):
    print(json.dumps(obj, indent=2, default=str))


def main(argv):
    load_dotenv()
    args = argv[1:]
    cmd = args[0] if args else ""

    if cmd == "run":
        from geo.audit import run
        result = run(trigger="manual")
        _print(result)
        return 0 if result.get("ok") else 1

    if cmd == "sync":
        from geo.audit import sync_only
        result = sync_only()
        _print(result)
        return 0 if result.get("ok") else 1

    if cmd == "fixes" and len(args) in (1, 2):
        from geo import fixes
        result = fixes.refresh(client_id=int(args[1]) if len(args) == 2 else None)
        _print(result)
        return 0 if result.get("ok") else 1

    if cmd == "site-audit" and len(args) == 2:
        from geo.site import runner
        try:
            result = runner.run(int(args[1]), trigger="manual")
        except runner.SiteAuditError as e:
            print(f"Error: {e}")
            return 1
        _print(result)
        return 0 if result.get("ok") else 1

    if cmd == "site-crawl" and len(args) in (2, 3):
        # Dry run: crawl + checks for any URL, printed, nothing saved.
        from geo.site import checks, crawler
        crawl = crawler.crawl(args[1], int(args[2]) if len(args) == 3 else 25)
        results = checks.run(crawl)
        html = sum(1 for p in crawl["pages"] if p["status"] == 200 and "word_count" in p)
        overall, cats = checks.score(results, html)
        _print({"score": overall, "scores": cats, "pages": len(crawl["pages"]), "duration_s": crawl["duration_s"],
                "issues": [{"check": r["check"], "severity": checks.severity_of(r), "summary": r["summary"],
                            "examples": r["items"][:3]} for r in results if r["status"] == "fail"]})
        return 0

    if cmd == "browser-login" and len(args) == 2:
        from geo import browser
        try:
            where = browser.login(f"{args[1]}_browser" if not args[1].endswith("_browser") else args[1])
        except browser.BrowserError as e:
            print(f"Error: {e}")
            return 1
        print(f"Saved the session in {where}")
        return 0

    if cmd == "ask" and len(args) in (3, 4):
        from geo import live
        result = live.check(args[2], args[1], client_id=int(args[3]) if len(args) == 4 else None)
        _print(result)
        return 0 if not result.get("error") else 1

    if cmd == "metrics":
        from geo import metrics
        days = None
        if "--days" in args:
            days = int(args[args.index("--days") + 1])
        result = metrics.run(days=days)
        _print(result)
        return 0 if result.get("ok") else 1

    if cmd in ("make-admin", "add-member", "remove-member", "invite"):
        from geo import admin
        from geo.db import session_scope
        try:
            with session_scope(_db_url()) as s:
                if cmd == "make-admin" and len(args) == 2:
                    admin.set_role(s, args[1], "admin")
                    print(f"{args[1]} is now an admin.")
                elif cmd == "add-member" and len(args) in (3, 4):
                    role = args[3] if len(args) == 4 else "viewer"
                    admin.add_member(s, args[1], args[2], role)
                    print(f"{args[1]} can now access {args[2]!r} as {role}.")
                elif cmd == "invite" and len(args) in (3, 4):
                    if args[2] == "admin":
                        how = admin.invite(s, args[1], "admin")
                    else:
                        how = admin.invite(s, args[1], "client", args[2], args[3] if len(args) == 4 else "viewer")
                    print({"applied": f"{args[1]} already had an account: access granted now.",
                           "invited": f"{args[1]} invited: access is granted on their first sign-in."}[how])
                elif cmd == "remove-member" and len(args) == 3:
                    print("Removed." if admin.remove_member(s, args[1], args[2]) else "Was not a member.")
                else:
                    print(__doc__.strip())
                    return 2
        except admin.AdminError as e:
            print(f"Error: {e}")
            return 1
        return 0

    print(__doc__.strip())
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
