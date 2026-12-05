"""
Runs split into small jobs, so no single serverless call has to do the whole
audit (one AI answer can take 20-60 s; a client with 12 questions on 2 apps
is 24 of them):

  plan()                         → clients that have active questions
  start(client_id)               → opens a run, returns its (question × AI app × repeat) tasks
  task(run_id, question_id, app, repeat)
                                 → asks ONE AI app ONE question and saves the answer;
                                   safe to retry (an existing answer is returned as-is)
  finish(run_id)                 → closes the run, writes the Results tabs (dual-write),
                                   and optionally rescores sentiment + rebuilds metrics

The web app drives these: the admin "Run now" button (from the browser, a
few tasks at a time, with progress) and the nightly Vercel cron (server-side).
Exposed over HTTP by api/manual_run.py, protected by CRON_SECRET.
"""
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from geo import audit, costs, sheets_io
from geo.engines import cost_estimate
from geo.config import get_settings
from geo.db import session_scope
from geo.models import Answer, Client, Competitor, Question, Run
from geo.providers import ProviderResult, available_providers

IST = timezone(timedelta(hours=5, minutes=30))


class JobError(Exception):
    pass


# A question is due again this long after its last successful answer. Slightly
# under the nominal period so a nightly run a few minutes early still counts.
FREQUENCY_GAP = {"daily": timedelta(0), "weekly": timedelta(days=6, hours=12),
                 "monthly": timedelta(days=27)}


def _apps_for(question, providers, client=None):
    """Engines to ask: the question's own picks (or every configured one),
    narrowed to the client's enabled engines when it has a list."""
    apps = [a for a in (question.ai_apps or []) if a in providers] or list(providers)
    allowed = list(getattr(client, "engines", None) or [])
    return [a for a in apps if a in allowed] if allowed else apps


def _not_due(s, questions, now):
    """Ids of questions whose frequency says they don't need asking yet."""
    gated = {q.id: FREQUENCY_GAP.get(q.frequency or "daily", timedelta(0)) for q in questions}
    gated = {qid: gap for qid, gap in gated.items() if gap > timedelta(0)}
    if not gated:
        return set()
    last = dict(s.execute(
        select(Answer.question_id, func.max(Answer.created_at))
        .where(Answer.question_id.in_(list(gated)), Answer.error.is_(None))
        .group_by(Answer.question_id)).all())
    out = set()
    for qid, gap in gated.items():
        ts = last.get(qid)
        if ts is None:
            continue
        ts = ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
        if now - ts < gap:
            out.add(qid)
    return out


def plan(settings=None):
    """Clients with at least one active question, after syncing the sheet."""
    settings = settings or get_settings()
    synced = _sync_sheet(settings)
    with session_scope(settings.database_url) as s:
        rows = s.execute(
            select(Client.id, Client.name, func.count(Question.id))
            .join(Question, Question.client_id == Client.id)
            .where(Question.active.is_(True))
            .group_by(Client.id, Client.name).order_by(Client.name)).all()
    return {"ok": True, "sheet": synced,
            "clients": [{"id": cid, "name": name, "active_questions": n} for cid, name, n in rows]}


def _sync_sheet(settings):
    """Pull sheet settings first so sheet edits count. A sheet problem never
    blocks a run — platform questions still work."""
    if not settings.google_sheet_id:
        return "not configured"
    try:
        r = audit.sync_only(settings)
        return "synced" if r.get("ok") else f"skipped: {r.get('error')}"
    except Exception as e:
        return f"skipped: {type(e).__name__}: {e}"


def start(client_id, trigger="manual", sync=True, settings=None, force=False):
    """Open a run for one client. Skips questions that aren't due yet (their
    frequency) unless force=True, and trims tasks to the client's remaining
    monthly budget — real-user (observed) tasks are kept first."""
    settings = settings or get_settings()
    providers = available_providers(settings)
    if not providers:
        raise JobError("No engine configured — set ANTHROPIC_API_KEY / OPENAI_API_KEY and/or "
                       "DATAFORSEO_LOGIN + DATAFORSEO_PASSWORD.")
    synced = _sync_sheet(settings) if sync else "not requested"

    run_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    with session_scope(settings.database_url) as s:
        client = s.get(Client, client_id)
        if client is None:
            raise JobError(f"No client with id {client_id}.")
        questions = s.scalars(select(Question).where(
            Question.client_id == client_id, Question.active.is_(True)).order_by(Question.id)).all()
        not_due = set() if force else _not_due(s, questions, now)
        all_tasks = [{"question_id": q.id, "question": q.text, "app": app, "repeat": r}
                     for q in questions if q.id not in not_due
                     for app in _apps_for(q, providers, client)
                     for r in range(1, settings.repeats_per_run + 1)]
        budget = client.monthly_budget_usd
        spent = costs.month_spend(s, client_id, now)
        tasks, dropped = costs.plan_within_budget(all_tasks, budget, spent)
        estimate = round(sum(cost_estimate(t["app"]) for t in tasks), 4)
        if tasks:
            s.add(Run(id=run_id, trigger=trigger, status="running", started_at=now,
                      stats={"client_id": client_id, "tasks": len(tasks), "estimated_cost_usd": estimate,
                             "skipped_budget": len(dropped), "skipped_not_due": len(not_due)}))
        name = client.name

    if tasks:
        message = None
    elif dropped:
        message = (f"Monthly budget reached (${spent:.2f} of ${budget:.2f} spent) — "
                   "raise the budget in Settings or wait for next month.")
    elif not_due:
        message = "Nothing is due yet — every active question was asked within its frequency."
    else:
        message = "This client has no active questions."
    return {"ok": True, "run_id": run_id if tasks else None, "client": {"id": client_id, "name": name},
            "sheet": synced, "tasks": tasks, "message": message,
            "budget": {"monthly_usd": budget, "spent_usd": round(spent, 4), "estimated_run_usd": estimate,
                       "skipped_tasks": len(dropped)},
            "skipped_not_due": len(not_due)}


def _check_and_context(s, question, client, providers):
    comps = s.scalars(select(Competitor).where(Competitor.client_id == client.id)).all()
    ctx = audit._client_context(client, comps, [], {(question.kind, question.text): question.id})
    check = {
        "kind": question.kind, "project": client.name, "domain": client.domain,
        "brand": client.brand or "",
        "competitors": [c["domain"] for c in ctx["competitors"] if c["domain"]],
        "text": question.text, "topic": question.topic, "funnel_stage": question.funnel_stage,
        "tags": list(question.tags or []), "platforms": _apps_for(question, providers, client),
        "country": question.country,
    }
    return check, ctx


def _summary(answer):
    ours = [m for m in answer.mentions if m.entity_type in ("own", "own brand")]
    positions = [m.mention_position for m in ours if m.mention_position]
    return {
        "answer_id": answer.id,
        "error": answer.error,
        "named": any(bool(m.mentioned) for m in ours),
        "mention_position": min(positions) if positions else None,
        "cited": any(m.cited for m in ours),
        "source": answer.source,
        "cost_usd": answer.cost_usd,
    }


def _check_owner(run, client_id):
    """When the caller acts for one client (a manager's "Run now"), the run
    must be that client's — so nobody can drive another client's run."""
    if client_id is not None and (run.stats or {}).get("client_id") != client_id:
        raise JobError("This run belongs to a different client.")


def task(run_id, question_id, app, repeat=1, settings=None, client_id=None):
    settings = settings or get_settings()
    providers = available_providers(settings)
    if app not in providers:
        raise JobError(f"AI app {app!r} is not configured.")

    # 1) read what we need, then let go of the DB connection during the AI call
    with session_scope(settings.database_url) as s:
        run = s.get(Run, run_id)
        if run is None:
            raise JobError("Unknown run.")
        _check_owner(run, client_id)
        existing = s.scalar(select(Answer).options(selectinload(Answer.mentions)).where(
            Answer.run_id == run_id, Answer.question_id == question_id,
            Answer.ai_app == app, Answer.repeat == repeat))
        if existing is not None and existing.error is None:
            return {"ok": True, "reused": True, **_summary(existing)}
        if existing is not None:      # a failed earlier attempt — replace it on retry
            s.delete(existing)
        question = s.get(Question, question_id)
        if question is None or question.client_id != (run.stats or {}).get("client_id", question.client_id):
            raise JobError("Unknown question.")
        client = s.get(Client, question.client_id)
        if client.monthly_budget_usd is not None and \
                costs.month_spend(s, client.id) + cost_estimate(app) > client.monthly_budget_usd:
            raise JobError("Monthly budget reached for this client — nothing was spent.")
        check, ctx = _check_and_context(s, question, client, providers)

    # 2) ask the AI app (+ cheap competitor-discovery pass)
    try:
        rec = audit._ask(check, app, providers[app], repeat, settings)
    except Exception as e:
        rec = {"check": check, "platform": app, "repeat": repeat,
               "result": ProviderResult(error=f"{type(e).__name__}: {e}"),
               "brands": None, "extraction_error": ""}
    rec = audit.finish_record(rec, ctx)

    # 3) save it
    now = datetime.now(timezone.utc)
    with session_scope(settings.database_url) as s:
        new = audit.persist(s, run_id, [rec], {client.name: ctx}, now)
        answer = s.scalar(select(Answer).options(selectinload(Answer.mentions)).where(Answer.id == rec["answer_id"]))
        out = _summary(answer)
    return {"ok": True, "reused": False, "new_competitor_candidates": new, **out}


def _sheet_rows_for_run(s, run_id):
    """Rebuild Results-tab rows (same columns as the batch path) from the DB."""
    answers = s.scalars(select(Answer).options(selectinload(Answer.mentions))
                        .where(Answer.run_id == run_id).order_by(Answer.created_at)).all()
    clients = {c.id: c for c in s.scalars(select(Client))}
    kinds = {q.id: q.kind for q in s.scalars(select(Question).where(
        Question.id.in_({a.question_id for a in answers})))} if answers else {}
    by_app = {}
    for a in answers:
        ts = a.created_at if a.created_at.tzinfo else a.created_at.replace(tzinfo=timezone.utc)
        ist = ts.astimezone(IST)
        common = dict(run_id=run_id, answer_id=a.id, ai_app=a.ai_app, model=a.model,
                      prompt_type=kinds.get(a.question_id, "question"), repeat=a.repeat)
        client = clients.get(a.client_id)
        base = (ist.strftime("%Y-%m-%d"), ist.strftime("%H:%M"), client.name if client else "",
                a.question_text, a.intent or "")
        rows = by_app.setdefault(a.ai_app, [])
        if a.error:
            rows.append(sheets_io.results_row(*base, "own", client.domain if client else "", None, None, False, "", False,
                                              a.error, None, **common))
            continue
        order = {"own": 0, "own brand": 1, "competitor": 2}
        for m in sorted(a.mentions, key=lambda m: (order.get(m.entity_type, 3), m.id or 0)):
            rows.append(sheets_io.results_row(
                *base, m.entity_type, m.entity_name, m.rank, m.score, m.cited, a.top_result or "",
                a.grounded, "", m.answer_position, mentioned=bool(m.mentioned),
                mention_position=m.mention_position, **common))
    return by_app


def finish(run_id, metrics=True, settings=None, client_id=None):
    settings = settings or get_settings()
    with session_scope(settings.database_url) as s:
        run = s.get(Run, run_id)
        if run is None:
            raise JobError("Unknown run.")
        _check_owner(run, client_id)
        total = s.scalar(select(func.count()).select_from(Answer).where(Answer.run_id == run_id)) or 0
        errors = s.scalar(select(func.count()).select_from(Answer).where(
            Answer.run_id == run_id, Answer.error.is_not(None))) or 0
        new_comps = s.scalar(select(func.count()).select_from(Competitor).where(
            Competitor.relationship_ == "pending",
            Competitor.client_id == (run.stats or {}).get("client_id"))) or 0
        expected = (run.stats or {}).get("tasks", total)
        run.status = "done" if total >= expected and errors == 0 else ("partial" if total else "failed")
        run.finished_at = datetime.now(timezone.utc)
        run.stats = {**(run.stats or {}), "answers": total, "errors": errors,
                     "pending_competitors": new_comps}
        stats = dict(run.stats)
        status = run.status
        sheet_rows = _sheet_rows_for_run(s, run_id) if settings.sheets_dual_write else {}

    sheet = "off"
    if sheet_rows and settings.google_sheet_id:
        try:
            svc = sheets_io.sheets_service(settings.google_service_account_json)
            providers = available_providers(settings)
            for app, rows in sheet_rows.items():
                tab = providers.get(app, {}).get("tab", f"Results - {app}")
                sheets_io.ensure_results_header(svc, settings.google_sheet_id, tab)
                sheets_io.append_results(svc, settings.google_sheet_id, tab, rows)
            sheet = "written"
        except Exception as e:
            sheet = f"failed: {type(e).__name__}: {e}"

    out = {"ok": True, "run_id": run_id, "status": status, "stats": stats, "sheet": sheet}
    if metrics:
        from geo import metrics as metrics_mod
        out["metrics"] = metrics_mod.run(settings=settings)
        # Refresh this client's "What to fix" from the new answers; never fail the run over it.
        cid = stats.get("client_id")
        if cid:
            try:
                from geo import fixes
                out["fixes"] = fixes.refresh(client_id=cid, settings=settings)
            except Exception as e:
                out["fixes"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    return out
