"""Live check tool: browser answer parsing and the no-database path."""
import os

from geo import browser, live
from geo.parsing import ParsedAnswer
from geo.providers import ProviderResult


def test_clean_url_drops_tracking_and_non_http():
    assert browser.clean_url("https://a.com/x?utm_source=chatgpt.com&id=3") == "https://a.com/x?id=3"
    assert browser.clean_url("javascript:alert(1)") == ""


def test_parse_page_answer_keeps_sources_in_order_and_skips_own_site():
    links = [
        {"href": "https://chatgpt.com/share/abc", "text": "share"},
        {"href": "https://www.g2.com/best-crm?utm_source=chatgpt.com", "text": "G2"},
        {"href": "https://hubspot.com/", "text": "HubSpot"},
        {"href": "https://www.g2.com/best-crm", "text": "G2 again"},
    ]
    p = browser.parse_page_answer("HubSpot and Pipedrive are popular.", links)
    assert [c["domain"] for c in p.citations] == ["g2.com", "hubspot.com"]
    assert p.grounded is True
    assert p.rankings[0]["domain"] == "g2.com" and p.rankings[0]["cited"]


def test_parse_page_answer_without_links_is_not_grounded():
    p = browser.parse_page_answer("Just text.", [])
    assert p.grounded is False and p.citations == []


def test_looks_blocked():
    assert browser.looks_blocked("Just a moment...", "")
    assert not browser.looks_blocked("ChatGPT", "How can I help?")


def test_browser_engines_off_by_default(monkeypatch):
    monkeypatch.delenv("BROWSER_ENGINES", raising=False)
    av = browser.availability()
    assert set(av) == {"chatgpt_browser", "claude_browser"}
    assert all(not ok for ok, _ in av.values())


def test_selector_override(monkeypatch):
    monkeypatch.setenv("BROWSER_SELECTORS", '{"chatgpt_browser": {"input": "#new-box"}}')
    assert browser.site("chatgpt_browser")["input"] == "#new-box"
    assert browser.site("claude_browser")["input"] == browser.SITES["claude_browser"]["input"]


def test_check_marks_brand_and_competitor(monkeypatch):
    parsed = ParsedAnswer(answer_text="Top picks: HubSpot, then Acme CRM.",
                          citations=[{"position": 1, "url": "https://acme.com/", "domain": "acme.com", "title": ""}],
                          rankings=[{"domain": "acme.com", "title": "Acme", "url": "https://acme.com/",
                                     "rank": 1, "cited": True, "answer_position": 1}], grounded=True)
    monkeypatch.setattr(live, "_context", lambda cid, s: (
        {"domain": "acme.com", "brand": "Acme CRM"},
        {"self_aliases": [], "competitors": [{"key": "hubspot.com", "name": "HubSpot", "domain": "hubspot.com", "id": 1}]}))
    monkeypatch.setattr(live, "available_providers", lambda s: {
        "chatgpt": {"source": "api", "ask": lambda prompt: ProviderResult(parsed=parsed, model="gpt-test")}})
    out = live.check("best crm?", "chatgpt", client_id=1, settings=object())
    you = next(e for e in out["entities"] if e["type"] == "you")
    comp = next(e for e in out["entities"] if e["type"] == "competitor")
    assert you["mentioned"] and you["cited"] and you["position"] == 2
    assert comp["mentioned"] and comp["position"] == 1
    assert out["saved"] is False and out["error"] is None


def test_check_reports_disabled_browser_engine(monkeypatch):
    monkeypatch.delenv("BROWSER_ENGINES", raising=False)
    monkeypatch.setattr(live, "_context", lambda cid, s: ({"domain": "", "brand": ""}, {"self_aliases": [], "competitors": []}))
    out = live.check("hello", "chatgpt_browser", settings=object())
    assert out["error"] and "BROWSER_ENGINES" in out["error"]
    assert out["entities"] == []
