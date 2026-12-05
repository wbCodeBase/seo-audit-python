"""What to fix: detector rules and the database refresh (status survives)."""
from datetime import datetime, timedelta, timezone

from geo import fixes
from geo.models import Answer, Citation, Client, Competitor, Fix, Mention, Question, Run

NOW = datetime(2026, 11, 24, 12, tzinfo=timezone.utc)


def ans(i, q=1, app="chatgpt", days=1, named=False, cited=False, comps=(), cites=(), question=None):
    return {"id": f"a{i}", "question_id": q, "question": question or f"question {q}", "ai_app": app,
            "created_at": NOW - timedelta(days=days), "you_named": named, "you_cited": cited,
            "competitors": list(comps),
            "citations": [{"url": f"https://{d}/page", "domain": d, "title": d.upper()} for d in cites]}


def test_citation_gap_finds_site_citing_competitors_not_us():
    answers = [
        ans(1, comps=["HubSpot"], cites=["g2.com", "hubspot.com"]),
        ans(2, q=2, comps=["HubSpot", "Zoho"], cites=["g2.com", "acme.com"]),
        ans(3, q=3, named=True, comps=["Zoho"], cites=["g2.com"]),      # we're named: not a lost answer
        ans(4, comps=["Zoho"], cites=["blog.example.org"]),             # only once: below threshold
    ]
    out = fixes.citation_gaps(answers, "acme.com", {"hubspot.com", "zoho.com"})
    assert [f["key"] for f in out] == ["g2.com"]
    f = out[0]
    assert f["evidence"]["answers_affected"] == 2
    assert f["evidence"]["competitors"][0] == {"name": "HubSpot", "count": 2}
    assert "review" in f["recommendation"].lower()


def test_citation_gap_ignores_our_site_competitor_sites_and_vendors():
    answers = [ans(i, comps=["HubSpot"], cites=["www.acme.com", "hubspot.com", "chatgpt.com"]) for i in range(5)]
    assert fixes.citation_gaps(answers, "acme.com", {"hubspot.com"}) == []


def test_content_gap_only_when_never_named_and_a_competitor_is():
    answers = [
        ans(1, q=7, comps=["HubSpot"], cites=["g2.com"], question="best crm?"),
        ans(2, q=7, app="claude", comps=["HubSpot", "Zoho"], question="best crm?"),
        ans(3, q=8, comps=["HubSpot"]), ans(4, q=8, named=True),         # named once → no gap
        ans(5, q=9), ans(6, q=9),                                        # nobody named → no gap
    ]
    out = fixes.content_gaps(answers)
    assert [f["key"] for f in out] == ["7"]
    assert "best crm?" in out[0]["title"]
    assert out[0]["evidence"]["competitors"][0]["name"] == "HubSpot"


def test_losing_ground_flags_a_big_weekly_drop():
    prev = [ans(i, q=i, days=10, named=True) for i in range(4)] + [ans(9, q=9, days=10)]
    cur = [ans(10 + i, q=i, days=2, named=(i == 0), comps=["Zoho"]) for i in range(5)]
    out = fixes.losing_ground(prev + cur, NOW)
    assert len(out) == 1 and out[0]["key"] == "chatgpt"
    ev = out[0]["evidence"]
    assert ev["rate_before"] == 0.8 and ev["rate_now"] == 0.2
    assert {q["id"] for q in ev["questions_lost"]} == {1, 2, 3}
    assert ev["competitors_gaining"][0]["name"] == "Zoho"


def test_losing_ground_needs_enough_answers():
    answers = [ans(1, days=10, named=True), ans(2, days=2)]
    assert fixes.losing_ground(answers, NOW) == []


def test_robots_blocking():
    txt = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\n"
    assert fixes.blocked_bots(txt) == ["GPTBot"]
    txt = "User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /\n"
    assert "OAI-SearchBot" not in fixes.blocked_bots(txt) and "ClaudeBot" in fixes.blocked_bots(txt)
    assert fixes.blocked_bots("User-agent: *\nDisallow:\n") == []
    f = fixes.crawler_fix("acme.com", "User-agent: *\nDisallow: /\n", "https://acme.com/robots.txt")
    assert f["impact"] == "high" and f["kind"] == "crawler_blocked"


def _seed(session):
    c = Client(name="Acme", domain="acme.com", brand="Acme")
    session.add(c)
    session.flush()
    comp = Competitor(client_id=c.id, key="hubspot.com", name="HubSpot", domain="hubspot.com", relationship_="direct")
    q = Question(client_id=c.id, text="best crm for startups?")
    run = Run(trigger="manual")
    session.add_all([comp, q, run])
    session.flush()
    for i in range(3):
        a = Answer(run_id=run.id, question_id=q.id, client_id=c.id, ai_app="chatgpt", question_text=q.text,
                   answer_text="HubSpot is great.", created_at=NOW - timedelta(days=1 + i))
        session.add(a)
        session.flush()
        session.add_all([
            Mention(answer_id=a.id, client_id=c.id, entity_type="own", entity_name="acme.com", mentioned=False),
            Mention(answer_id=a.id, client_id=c.id, competitor_id=comp.id, entity_type="competitor",
                    entity_name="hubspot.com", mentioned=True, mention_position=1),
            Citation(answer_id=a.id, client_id=c.id, position=1, url="https://www.g2.com/best-crm", domain="g2.com"),
        ])
    session.flush()
    return c


def test_refresh_client_upserts_and_keeps_status(session):
    c = _seed(session)
    out = fixes.refresh_client(session, c, now=NOW, check_robots=False)
    assert out["answers"] == 3
    rows = {f.kind: f for f in session.query(Fix).all()}
    assert set(rows) == {"citation_gap", "content_gap"}
    assert rows["citation_gap"].key == "g2.com"
    assert rows["content_gap"].evidence["competitors"][0]["name"] == "HubSpot"   # display name, not domain

    rows["citation_gap"].status = "done"
    session.flush()
    fixes.refresh_client(session, c, now=NOW + timedelta(hours=1), check_robots=False)
    again = {f.kind: f for f in session.query(Fix).all()}
    assert len(again) == 2 and again["citation_gap"].status == "done" and again["citation_gap"].active

    # Once we're named, both problems disappear → rows go inactive, not deleted.
    for m in session.query(Mention).filter_by(entity_type="own"):
        m.mentioned = True
    session.flush()
    fixes.refresh_client(session, c, now=NOW + timedelta(hours=2), check_robots=False)
    assert all(not f.active for f in session.query(Fix).all())
