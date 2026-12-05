"""
What to fix: turns recent answers into a ranked list of actions for a client.

Four detectors, all over the last WINDOW_DAYS of successful answers for the
client's active questions:

  citation_gap     a website the AI cites in answers that name competitors but
                   not us → "get featured on that site"
  content_gap      a question where we are never named or cited while a
                   competitor is → "publish a page that answers it"
  losing_ground    mention rate on one engine fell sharply week over week
  crawler_blocked  robots.txt stops ChatGPT's / Claude's crawlers reading the site

detect() is pure (plain dicts in, fix dicts out) so the rules are easy to
test; refresh() loads answers from the database and upserts `fixes`, keeping
the status a person set. Run nightly by api/compute_metrics.py, on demand by
the "Refresh" button (api/manual_run.py action fixes_refresh) or
`python -m geo fixes`.
"""
import re
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from geo.engines import engine as engine_info
from geo.matching import clean_domain

WINDOW_DAYS = 28
MIN_GAP_ANSWERS = 2          # a site must appear in at least this many lost answers
MIN_RATE_ANSWERS = 4         # per week, per engine, before a drop counts
RATE_DROP = 0.15             # 15 percentage points

# Sites an answer may link to that aren't "sources" anyone can act on.
_IGNORED_DOMAINS = {"chatgpt.com", "openai.com", "claude.ai", "anthropic.com", "google.com", "gemini.google.com",
                    "bing.com", "duckduckgo.com"}

# Crawlers that decide whether ChatGPT / Claude can read (and cite) a site.
AI_BOTS = {
    "GPTBot": "ChatGPT (training)",
    "OAI-SearchBot": "ChatGPT search",
    "ChatGPT-User": "ChatGPT browsing",
    "ClaudeBot": "Claude (training)",
    "Claude-SearchBot": "Claude search",
    "Claude-User": "Claude browsing",
}

_ADVICE = [
    (("g2.com", "capterra.com", "getapp.com", "softwareadvice.com", "trustpilot.com", "trustradius.com",
      "clutch.co", "goodfirms.co", "producthunt.com"),
     "Create or complete your profile there and ask happy customers for reviews. AI engines lean on these review sites for \"best\" and \"alternatives\" questions."),
    (("reddit.com", "quora.com"),
     "Join the threads the AI cites with genuinely helpful, non-promotional answers from a real team member. Discussion sites are cited heavily for recommendations."),
    (("youtube.com",),
     "Get reviewed by the channels the AI cites, or publish your own demo and comparison videos."),
    (("wikipedia.org",),
     "Make sure facts about your company are accurate and well sourced. Don't write promotional copy; Wikipedia removes it."),
    (("linkedin.com", "medium.com", "substack.com"),
     "Publish expert articles on this platform, and ask the authors the AI cites for an expert quote or mention."),
]


def _advice(domain):
    for domains, text in _ADVICE:
        if any(domain == d or domain.endswith("." + d) for d in domains):
            return text
    return ("Ask the author or editor of the pages below to include you. Offer something useful: data, an expert "
            "quote, or a free account to review. Being listed on the pages AI already trusts is the fastest way "
            "into its answers.")


def _same_site(domain, site):
    return bool(site) and (domain == site or domain.endswith("." + site))


def _engine_label(key):
    e = engine_info(key)
    return e.label if e else key


def _impact(value, high, medium):
    return "high" if value >= high else "medium" if value >= medium else "low"


def _join(names, n=3):
    names = list(names)[:n]
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " and " + names[-1]


# ── Detectors (pure) ────────────────────────────────────────────────────────
# Each answer dict: {id, question_id, question, ai_app, created_at (aware dt),
#   you_named: bool, you_cited: bool, competitors: [names named in the text],
#   citations: [{url, domain, title}]}

def citation_gaps(answers, client_domain, competitor_domains):
    lost = [a for a in answers if not a["you_named"] and a["competitors"]]
    skip = set(competitor_domains) | _IGNORED_DOMAINS
    by_domain = defaultdict(lambda: {"answers": set(), "questions": {}, "competitors": Counter(),
                                     "engines": Counter(), "urls": Counter(), "titles": {}})
    for a in lost:
        seen = set()
        for c in a["citations"]:
            d = c["domain"]
            if not d or d in seen or _same_site(d, client_domain) or any(_same_site(d, s) for s in skip):
                continue
            seen.add(d)
            g = by_domain[d]
            g["answers"].add(a["id"])
            g["questions"][a["question_id"]] = a["question"]
            g["competitors"].update(a["competitors"])
            g["engines"][a["ai_app"]] += 1
        for c in a["citations"]:
            if c["domain"] in by_domain and a["id"] in by_domain[c["domain"]]["answers"]:
                by_domain[c["domain"]]["urls"][c["url"]] += 1
                if c.get("title"):
                    by_domain[c["domain"]]["titles"][c["url"]] = c["title"]

    fixes = []
    for d, g in by_domain.items():
        n = len(g["answers"])
        if n < MIN_GAP_ANSWERS:
            continue
        comps = [name for name, _ in g["competitors"].most_common(5)]
        fixes.append({
            "kind": "citation_gap", "key": d,
            "title": f"Get featured on {d}",
            "detail": (f"{d} was cited in {n} answers that named {_join(comps)} but not you, "
                       f"across {len(g['questions'])} question{'s' if len(g['questions']) != 1 else ''}."),
            "recommendation": _advice(d),
            "impact": _impact(n, 8, 4),
            "score": n + 0.5 * len(g["questions"]),
            "evidence": {
                "answers_affected": n,
                "answer_ids": sorted(g["answers"])[:20],
                "questions": [{"id": q, "text": t} for q, t in list(g["questions"].items())[:8]],
                "competitors": [{"name": k, "count": v} for k, v in g["competitors"].most_common(8)],
                "engines": [{"key": k, "label": _engine_label(k), "count": v} for k, v in g["engines"].most_common()],
                "urls": [{"url": u, "title": g["titles"].get(u, ""), "count": c} for u, c in g["urls"].most_common(6)],
            },
        })
    return fixes


def content_gaps(answers):
    by_q = defaultdict(list)
    for a in answers:
        by_q[a["question_id"]].append(a)
    fixes = []
    for qid, items in by_q.items():
        if len(items) < 2 or any(a["you_named"] or a["you_cited"] for a in items):
            continue
        with_comp = [a for a in items if a["competitors"]]
        if not with_comp:
            continue
        comps = Counter(name for a in with_comp for name in a["competitors"])
        first = Counter(a["competitors"][0] for a in with_comp)
        top, top_n = comps.most_common(1)[0]
        domains = Counter(c["domain"] for a in items for c in a["citations"]
                          if c["domain"] and c["domain"] not in _IGNORED_DOMAINS)
        engines = Counter(a["ai_app"] for a in items)
        question = items[0]["question"]
        fixes.append({
            "kind": "content_gap", "key": str(qid),
            "title": f"Publish a page that answers “{question}”",
            "detail": (f"Asked {len(items)} times on {_join(_engine_label(k) for k in engines)}. You were never "
                       f"named or cited; {top} was named in {top_n} of those answers"
                       f"{f' and came first {first[top]} times' if first.get(top) else ''}."),
            "recommendation": ("Write a page on your site that answers this exact question: put the question in "
                               "the heading, give a short direct answer at the top, then details, a comparison "
                               "table and an FAQ. Link to it from your main pages so AI crawlers find it."),
            "impact": _impact(len(with_comp), 6, 3),
            "score": len(with_comp) + 0.25 * len(items),
            "evidence": {
                "answers_affected": len(items),
                "question": {"id": qid, "text": question},
                "answer_ids": [a["id"] for a in items][:20],
                "competitors": [{"name": k, "count": v} for k, v in comps.most_common(8)],
                "engines": [{"key": k, "label": _engine_label(k), "count": v} for k, v in engines.most_common()],
                "cited_domains": [{"domain": k, "count": v} for k, v in domains.most_common(6)],
            },
        })
    return fixes


def losing_ground(answers, now):
    cur_start, prev_start = now - timedelta(days=7), now - timedelta(days=14)
    by_engine = defaultdict(lambda: {"cur": [], "prev": []})
    for a in answers:
        if a["created_at"] >= cur_start:
            by_engine[a["ai_app"]]["cur"].append(a)
        elif a["created_at"] >= prev_start:
            by_engine[a["ai_app"]]["prev"].append(a)
    fixes = []
    for app, w in by_engine.items():
        cur, prev = w["cur"], w["prev"]
        if len(cur) < MIN_RATE_ANSWERS or len(prev) < MIN_RATE_ANSWERS:
            continue
        rc = sum(a["you_named"] for a in cur) / len(cur)
        rp = sum(a["you_named"] for a in prev) / len(prev)
        if rp - rc < RATE_DROP:
            continue
        named_before = {a["question_id"]: a["question"] for a in prev if a["you_named"]}
        named_now = {a["question_id"] for a in cur if a["you_named"]}
        lost_q = [{"id": q, "text": t} for q, t in named_before.items() if q not in named_now]
        gain = Counter(n for a in cur for n in a["competitors"])
        gain.subtract(Counter(n for a in prev for n in a["competitors"]))
        label = _engine_label(app)
        fixes.append({
            "kind": "losing_ground", "key": app,
            "title": f"You're losing ground on {label}",
            "detail": (f"Named in {round(rc * 100)}% of {label} answers this week, down from "
                       f"{round(rp * 100)}% the week before."),
            "recommendation": ("Open the questions you dropped out of and read what the AI says now: which brands "
                               "replaced you and which sources it cites. Usually a competitor published new "
                               "content or got listed on a site the AI trusts. Answer that with the fixes above."),
            "impact": _impact(rp - rc, 0.30, 0.15),
            "score": (rp - rc) * 20,
            "evidence": {
                "engine": {"key": app, "label": label},
                "rate_now": round(rc, 3), "rate_before": round(rp, 3),
                "answers_now": len(cur), "answers_before": len(prev),
                "answers_affected": len(cur),
                "questions_lost": lost_q[:8],
                "competitors_gaining": [{"name": k, "change": v} for k, v in gain.most_common(5) if v > 0],
            },
        })
    return fixes


def parse_robots(text):
    """{user_agent_lower: [disallow paths]} from robots.txt groups."""
    groups, agents, in_rules = {}, [], False
    for raw in (text or "").splitlines():
        line = raw.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        field, value = (s.strip() for s in line.split(":", 1))
        field = field.lower()
        if field == "user-agent":
            if in_rules:
                agents, in_rules = [], False
            agents.append(value.lower())
            groups.setdefault(value.lower(), [])
        elif field in ("disallow", "allow"):
            in_rules = True
            if field == "disallow":
                for a in agents:
                    groups.setdefault(a, []).append(value)
    return groups


def blocked_bots(robots_text):
    """AI bots whose applicable group disallows the whole site ("/")."""
    groups = parse_robots(robots_text)
    out = []
    for bot in AI_BOTS:
        rules = groups.get(bot.lower())
        if rules is None:
            rules = groups.get("*", [])
        if "/" in rules:
            out.append(bot)
    return out


def crawler_fix(domain, robots_text, robots_url):
    bots = blocked_bots(robots_text)
    if not bots:
        return None
    lines = [ln for ln in (robots_text or "").splitlines() if ln.strip()][:40]
    return {
        "kind": "crawler_blocked", "key": "robots",
        "title": "Your robots.txt blocks AI crawlers",
        "detail": f"{robots_url} stops {_join([AI_BOTS[b] for b in bots], 6)} from reading your site.",
        "recommendation": ("Remove the \"Disallow: /\" rule for these crawlers (or add an \"Allow: /\" group for "
                           "them). Search and browsing crawlers (OAI-SearchBot, Claude-SearchBot, ChatGPT-User, "
                           "Claude-User) matter most: without them the assistants can't read or cite your pages."),
        "impact": "high" if any(b in bots for b in ("OAI-SearchBot", "Claude-SearchBot", "ChatGPT-User", "Claude-User")) else "medium",
        "score": 50,
        "evidence": {"robots_url": robots_url, "bots": [{"bot": b, "what": AI_BOTS[b]} for b in bots],
                     "robots_lines": lines, "answers_affected": 0},
    }


def detect(answers, client_domain, competitor_domains, now, robots=None):
    """All fixes for one client, best first. robots = (text, url) or None."""
    site = clean_domain(client_domain or "")
    comp_sites = {clean_domain(d) for d in competitor_domains if d}
    fixes = citation_gaps(answers, site, comp_sites) + content_gaps(answers) + losing_ground(answers, now)
    if robots:
        f = crawler_fix(site, *robots)
        if f:
            fixes.append(f)
    return sorted(fixes, key=lambda f: -f["score"])


# ── Database ────────────────────────────────────────────────────────────────

def fetch_robots(domain, timeout=6):
    site = clean_domain(domain or "")
    if not site:
        return None
    url = f"https://{site}/robots.txt"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; AIVisibilityBot/1.0)"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if r.status != 200:
                return None
            return r.read(200_000).decode("utf-8", errors="replace"), url
    except Exception:
        return None


def load_answers(s, client_id, since):
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload
    from geo.models import Answer, Competitor, Question

    names = {c.id: c.name for c in s.scalars(select(Competitor).where(Competitor.client_id == client_id))}
    rows = s.scalars(
        select(Answer).join(Question, Question.id == Answer.question_id)
        .where(Answer.client_id == client_id, Answer.created_at >= since,
               Answer.error.is_(None), Question.active.is_(True))
        .options(selectinload(Answer.mentions), selectinload(Answer.citations))
    ).all()
    out = []
    for a in rows:
        own = [m for m in a.mentions if m.entity_type in ("own", "own brand")]
        comps = sorted((m for m in a.mentions if m.entity_type == "competitor" and m.mentioned),
                       key=lambda m: m.mention_position or 999)
        created = a.created_at if a.created_at.tzinfo else a.created_at.replace(tzinfo=timezone.utc)
        out.append({
            "id": a.id, "question_id": a.question_id, "question": a.question_text, "ai_app": a.ai_app,
            "created_at": created,
            "you_named": any(bool(m.mentioned) for m in own),
            "you_cited": any(m.cited for m in own),
            "competitors": [names.get(m.competitor_id) or m.entity_name for m in comps],
            "citations": [{"url": c.url, "domain": c.domain, "title": c.title or ""}
                          for c in sorted(a.citations, key=lambda c: c.position)],
        })
    return out


def refresh_client(s, client, now=None, check_robots=True):
    from sqlalchemy import select
    from geo.models import Competitor, Fix

    now = now or datetime.now(timezone.utc)
    answers = load_answers(s, client.id, now - timedelta(days=WINDOW_DAYS))
    comp_domains = [c.domain for c in s.scalars(select(Competitor).where(
        Competitor.client_id == client.id, Competitor.relationship_ != "self")) if c.domain]
    robots = fetch_robots(client.domain) if check_robots else None
    found = detect(answers, client.domain, comp_domains, now, robots=robots)

    existing = {(f.kind, f.key): f for f in s.scalars(select(Fix).where(Fix.client_id == client.id))}
    seen = set()
    for f in found:
        k = (f["kind"], f["key"][:400])
        seen.add(k)
        row = existing.get(k)
        if row is None:
            row = Fix(client_id=client.id, kind=k[0], key=k[1], first_seen_at=now)
            s.add(row)
        row.title, row.detail, row.recommendation = f["title"], f["detail"], f["recommendation"]
        row.impact, row.score, row.evidence = f["impact"], float(f["score"]), f["evidence"]
        row.active, row.last_seen_at = True, now
    for k, row in existing.items():
        if k not in seen:
            # The robots check is skipped when the fetch fails; don't call that "fixed".
            if k[0] == "crawler_blocked" and robots is None:
                continue
            row.active = False
    return {"client": client.name, "fixes": len(found), "answers": len(answers)}


def refresh(client_id=None, settings=None, check_robots=True):
    from sqlalchemy import select
    from geo.config import get_settings
    from geo.db import session_scope
    from geo.models import Client

    settings = settings or get_settings()
    if not settings.database_url:
        return {"ok": False, "error": "DATABASE_URL is not set."}
    out = []
    with session_scope(settings.database_url) as s:
        q = select(Client)
        if client_id:
            q = q.where(Client.id == client_id)
        for client in s.scalars(q).all():
            out.append(refresh_client(s, client, check_robots=check_robots))
    return {"ok": True, "clients": out}
