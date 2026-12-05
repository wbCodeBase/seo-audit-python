"""
Live check: ask one engine one ad-hoc prompt and show the answer with the
client's brand and competitors marked. A side tool next to the audits —
nothing is written to the database or the sheet (confidential by design).

Engines it can use:
  chatgpt_browser, claude_browser   real UI in our own signed-in browser (geo/browser.py)
  chatgpt, claude                   developer APIs (geo/providers.py)
  chatgpt_web, …                    DataForSEO real view, when configured
"""
import time

from geo import browser
from geo.audit import _client_context, evaluate
from geo.config import get_settings
from geo.engines import ENGINES
from geo.matching import entity_aliases
from geo.providers import ProviderResult, available_providers

MAX_PROMPT = 2000

_KIND = {"api": "API", "observed": "Real view · DataForSEO", "browser": "Browser · real UI"}


def engines(settings=None):
    """Every engine the tool knows, with whether it can run right now."""
    settings = settings or get_settings()
    providers = available_providers(settings)
    out = []
    for key, (ok, reason) in browser.availability().items():
        cfg = browser.SITES[key]
        out.append({"key": key, "label": cfg["label"], "kind": "browser", "kind_label": _KIND["browser"],
                    "family": cfg["family"], "available": ok, "reason": reason, "cost": "free"})
    for key, e in ENGINES.items():
        ok = key in providers
        if e.source == "observed" and not ok:
            continue   # DataForSEO engines only appear once configured (OBSERVED_ENGINES narrows them)
        out.append({"key": key, "label": e.label, "kind": e.source, "kind_label": _KIND[e.source],
                    "family": e.family, "available": ok,
                    "reason": "" if ok else "No API key configured on the engine server.",
                    "cost": f"~${e.cost_estimate:.3f}"})
    return out


def _context(client_id, settings):
    """(check, ctx) for one client, or a brand-less pair when none is given."""
    if not client_id or not settings.database_url:
        return {"domain": "", "brand": ""}, {"self_aliases": [], "competitors": []}
    from sqlalchemy import select
    from geo.db import session_scope
    from geo.models import Client, Competitor
    with session_scope(settings.database_url) as s:
        client = s.get(Client, client_id)
        if client is None:
            raise ValueError("Unknown client.")
        comps = s.scalars(select(Competitor).where(Competitor.client_id == client.id)).all()
        ctx = _client_context(client, comps, [], {})
        check = {"domain": client.domain or "", "brand": client.brand or ""}
    return check, ctx


def _entities(check, ctx, result):
    """Brand and competitor rows from the shared matcher, plus the words to
    highlight in the answer."""
    if not check["domain"] and not check["brand"]:
        return []
    rows = evaluate(check, ctx, result) if check["domain"] else []
    by_name = {(r["entity_type"], r["entity_name"]): r for r in rows}
    out = []
    own = by_name.get(("own", check["domain"]))
    brand = by_name.get(("own brand", check["brand"])) if check["brand"] else None
    you = [r for r in (own, brand) if r]
    if you:
        positions = [r["mention_position"] for r in you if r["mention_position"]]
        out.append({
            "type": "you", "name": check["brand"] or check["domain"],
            "mentioned": any(r["mentioned"] for r in you),
            "position": min(positions) if positions else None,
            "cited": any(r["cited"] for r in you),
            "aliases": entity_aliases(name=check["brand"] or None, domain=check["domain"] or None,
                                      extra=ctx.get("self_aliases") or ()),
        })
    for comp in ctx.get("competitors") or []:
        label = comp["domain"] or comp["name"]
        r = by_name.get(("competitor", label))
        if not r:
            continue
        name = comp["name"] if comp["name"] != comp["domain"] else None
        out.append({"type": "competitor", "name": comp["name"] or label, "mentioned": r["mentioned"],
                    "position": r["mention_position"], "cited": r["cited"],
                    "aliases": entity_aliases(name=name, domain=comp["domain"])})
    return out


def check(prompt, engine, client_id=None, settings=None):
    prompt = (prompt or "").strip()
    if not prompt:
        raise ValueError("prompt is empty")
    if len(prompt) > MAX_PROMPT:
        raise ValueError(f"prompt is longer than {MAX_PROMPT} characters")
    settings = settings or get_settings()
    chk, ctx = _context(client_id, settings)
    started = time.time()

    if engine in browser.SITES:
        label, kind = browser.SITES[engine]["label"], "browser"
        try:
            parsed, info = browser.ask(engine, prompt)
            result = ProviderResult(parsed=parsed, model=info["model"])
        except browser.BrowserError as e:
            result = ProviderResult(error=str(e), model=label)
    else:
        e = ENGINES.get(engine)
        if e is None:
            raise ValueError(f"unknown engine {engine!r}")
        label, kind = e.label, e.source
        providers = available_providers(settings)
        if engine not in providers:
            result = ProviderResult(error=f"{label} isn't configured on the engine server.", model=engine)
        else:
            p = providers[engine]
            try:
                result = p["ask"](prompt, country=None) if p.get("source") == "observed" else p["ask"](prompt)
            except Exception as ex:  # providers catch their own errors; last resort
                result = ProviderResult(error=f"{type(ex).__name__}: {ex}", model=engine)

    parsed = result.parsed
    return {
        "ok": True,
        "engine": engine, "label": label, "kind": kind, "kind_label": _KIND.get(kind, kind),
        "model": result.model, "error": result.error or None,
        "duration_s": round(time.time() - started, 1),
        "answer_text": parsed.answer_text,
        "grounded": parsed.grounded,
        "citations": parsed.citations[:50],
        "entities": [] if result.error else _entities(chk, ctx, result),
        "client_domain": chk["domain"],
        "saved": False,
    }
