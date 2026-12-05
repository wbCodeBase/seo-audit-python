"""
/api/manual_run  POST (JSON)
Job API behind the web app's "Run now" button and nightly cron. Each call does
a small piece of work so it stays well inside the serverless time limit:

  {"action": "plan"}                                        → clients with active questions
  {"action": "start",  "client_id": 5, "trigger": "manual", "sync": true, "force": false}
                                                            → run_id + tasks
  {"action": "task",   "run_id": "...", "question_id": 12, "app": "claude", "repeat": 1}
                                                            → one AI answer saved
  {"action": "finish", "run_id": "...", "metrics": true}    → run closed, sheet + metrics updated
  {"action": "fixes_refresh", "client_id": 5}                → rebuild that client's "What to fix" list
  {"action": "site_audit_run", "client_id": 5, "trigger": "manual"}
                                                            → crawl + check that client's website (geo/site), ≤ ~4 min
  {"action": "site_audit_plan"}                             → clients whose weekly / monthly site audit is due
  {"action": "live_engines"}                                → engines the Live check tool can use
  {"action": "live_check", "prompt": "...", "engine": "chatgpt_browser", "client_id": 5}
                                                            → one ad-hoc answer, brands marked, NOT saved

Auth: header "Authorization: Bearer <CRON_SECRET>" (server-to-server only —
the browser never sees the secret; the web app checks the user is an admin
before calling). Logic lives in geo/jobs.py.
"""
import hmac, json, os, sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path

_ROOT = str(Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

MAX_BODY = 16 * 1024


def _int(body, key):
    v = body.get(key)
    if isinstance(v, bool) or not isinstance(v, int):
        raise ValueError(f"{key} must be an integer")
    return v


class handler(BaseHTTPRequestHandler):

    def do_POST(self):
        secret = os.environ.get("CRON_SECRET", "").strip()
        if not secret:
            return self._json(500, {"ok": False, "error": "CRON_SECRET is not configured."})
        given = self.headers.get("Authorization", "")
        if not hmac.compare_digest(given.encode(), f"Bearer {secret}".encode()):
            return self._json(401, {"ok": False, "error": "Unauthorized"})

        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                return self._json(413, {"ok": False, "error": "Request too large"})
            body = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(body, dict):
                raise ValueError("body must be a JSON object")
        except (ValueError, json.JSONDecodeError) as e:
            return self._json(400, {"ok": False, "error": f"Bad request: {e}"})

        try:
            from geo import jobs
        except Exception as e:
            return self._json(500, {"ok": False, "error": f"Could not load the geo package: {type(e).__name__}: {e}"})

        action = body.get("action")
        try:
            if action == "plan":
                result = jobs.plan()
            elif action == "start":
                trigger = body.get("trigger") if body.get("trigger") in ("manual", "cron") else "manual"
                result = jobs.start(_int(body, "client_id"), trigger=trigger, sync=bool(body.get("sync", True)),
                                    force=bool(body.get("force", False)))
            elif action == "task":
                app = body.get("app")
                if not isinstance(app, str) or not isinstance(body.get("run_id"), str):
                    raise ValueError("run_id and app must be strings")
                result = jobs.task(body["run_id"], _int(body, "question_id"), app,
                                   repeat=_int(body, "repeat") if "repeat" in body else 1,
                                   client_id=_int(body, "client_id") if "client_id" in body else None)
            elif action == "finish":
                if not isinstance(body.get("run_id"), str):
                    raise ValueError("run_id must be a string")
                result = jobs.finish(body["run_id"], metrics=bool(body.get("metrics", True)),
                                     client_id=_int(body, "client_id") if "client_id" in body else None)
            elif action == "fixes_refresh":
                from geo import fixes
                result = fixes.refresh(client_id=_int(body, "client_id"))
            elif action in ("site_audit_run", "site_audit_plan"):
                from geo.site import runner
                try:
                    if action == "site_audit_plan":
                        result = runner.plan()
                    else:
                        trigger = body.get("trigger") if body.get("trigger") in ("manual", "cron") else "manual"
                        result = runner.run(_int(body, "client_id"), trigger=trigger)
                except runner.SiteAuditError as e:
                    return self._json(422, {"ok": False, "error": str(e)})
            elif action == "live_engines":
                from geo import live
                result = {"ok": True, "engines": live.engines()}
            elif action == "live_check":
                # Ad-hoc prompt on one engine; nothing is saved (geo/live.py).
                from geo import live
                if not isinstance(body.get("prompt"), str) or not isinstance(body.get("engine"), str):
                    raise ValueError("prompt and engine must be strings")
                result = live.check(body["prompt"], body["engine"],
                                    client_id=_int(body, "client_id") if "client_id" in body else None)
            else:
                return self._json(400, {"ok": False, "error": "Unknown action"})
        except ValueError as e:
            return self._json(400, {"ok": False, "error": f"Bad request: {e}"})
        except jobs.JobError as e:
            return self._json(422, {"ok": False, "error": str(e)})
        except Exception as e:
            return self._json(500, {"ok": False, "error": f"{type(e).__name__}: {e}"})
        self._json(200, result)

    def do_GET(self):
        self._json(405, {"ok": False, "error": "Use POST"})

    def _json(self, code, data):
        out = json.dumps(data, default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a): pass
