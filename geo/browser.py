"""
Browser engines: ask chatgpt.com / claude.ai in a real Chromium window,
signed in with OUR OWN account, and read the answer the way a person sees it.

Used by the Live check tool (geo/live.py). Nothing here is saved to the
database, and ChatGPT runs in a Temporary Chat, so prompts don't land in the
account's history or memory either.

Setup (once per machine, opens a visible window to sign in):
  pip install -r requirements-browser.txt
  python -m playwright install chromium
  python -m geo browser-login chatgpt        # and/or: claude
Then set BROWSER_ENGINES=chatgpt_browser,claude_browser in .env.

Ground rules, on purpose:
  * One question at a time per site, with a minimum gap (BROWSER_MIN_GAP_S,
    default 20 s), so we behave like one person, not a crawler.
  * No CAPTCHA solving or bot-detection workarounds. If a site shows a
    verification page, we stop and say so; a person signs in again with
    `browser-login`. Automating these sites may break their terms of use:
    use a dedicated account, keep volume low.
  * Selectors change when the sites ship new UI. They live in SITES below and
    can be overridden without a deploy: BROWSER_SELECTORS='{"chatgpt_browser":
    {"input": "#prompt-textarea"}}'. On failure a screenshot is saved to
    BROWSER_DEBUG_DIR to show what the page looked like.

Headless: chatgpt.com and claude.ai often refuse headless browsers, so the
default is a visible window. On a server without a screen run under Xvfb
(`xvfb-run python server.py`) rather than switching to headless.
"""
import json
import os
import threading
import time
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from geo.parsing import ParsedAnswer, _Collector

ROOT = Path(__file__).resolve().parent.parent

SITES = {
    "chatgpt_browser": {
        "label": "ChatGPT · browser",
        "family": "chatgpt",
        "url": "https://chatgpt.com/?temporary-chat=true",
        "input": "#prompt-textarea",
        "assistant": "[data-message-author-role='assistant']",
        "busy": "[data-testid='stop-button']",
        "login_url_parts": ["/auth/login", "auth.openai.com"],
    },
    "claude_browser": {
        "label": "Claude · browser",
        "family": "claude",
        "url": "https://claude.ai/new",
        "input": "div[contenteditable='true']",
        "assistant": "[data-is-streaming]",
        "busy": "[data-is-streaming='true']",
        "login_url_parts": ["/login"],
    },
}
BROWSER_ENGINES = tuple(SITES)

_BLOCK_MARKERS = ("just a moment", "verify you are human", "unusual activity", "are you a robot")
_TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"}

_locks = {k: threading.Lock() for k in SITES}
_last_done = {}


class BrowserError(Exception):
    pass


# ── Settings ────────────────────────────────────────────────────────────────

def enabled_engines():
    raw = os.environ.get("BROWSER_ENGINES", "")
    return [k.strip() for k in raw.split(",") if k.strip() in SITES]


def site(engine):
    base = dict(SITES[engine])
    try:
        overrides = json.loads(os.environ.get("BROWSER_SELECTORS", "") or "{}")
    except ValueError:
        overrides = {}
    if isinstance(overrides.get(engine), dict):
        base.update({k: v for k, v in overrides[engine].items() if isinstance(v, (str, list))})
    return base


def session_file(engine):
    """Signed-in session (cookies + local storage) as portable JSON, so a
    person can sign in on their own PC and copy the file to the server."""
    base = Path(os.environ.get("BROWSER_PROFILE_DIR", "") or ROOT / ".browser-profiles")
    return base / f"{engine}.json"


def _debug_dir():
    return Path(os.environ.get("BROWSER_DEBUG_DIR", "") or ROOT / ".browser-debug")


def _headless():
    return os.environ.get("BROWSER_HEADLESS", "").strip().lower() in ("1", "true", "yes")


def _min_gap():
    try:
        return max(0.0, float(os.environ.get("BROWSER_MIN_GAP_S", "20")))
    except ValueError:
        return 20.0


def availability():
    """{engine: (available, reason)} for the UI — no browser is started."""
    on = enabled_engines()
    try:
        import playwright  # noqa: F401
        has_lib = True
    except ImportError:
        has_lib = False
    out = {}
    for k in SITES:
        if k not in on:
            out[k] = (False, "Off — add it to BROWSER_ENGINES on the engine server.")
        elif not has_lib:
            out[k] = (False, "Playwright isn't installed on the engine server (requirements-browser.txt).")
        elif not session_file(k).exists():
            out[k] = (False, f"Not signed in yet — run: python -m geo browser-login {k.split('_')[0]}")
        else:
            out[k] = (True, "")
    return out


# ── Pure helpers (tested) ───────────────────────────────────────────────────

def clean_url(url):
    """Drop tracking parameters (ChatGPT adds ?utm_source=chatgpt.com)."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return url
    if parts.scheme not in ("http", "https"):
        return ""
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k not in _TRACKING_PARAMS]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def parse_page_answer(text, links, own_hosts=("chatgpt.com", "openai.com", "claude.ai", "anthropic.com")):
    """Answer text + [{href, text}] read from the page → ParsedAnswer.
    Links back to the assistant's own site (feedback, share…) are ignored;
    every other link counts as a cited source, in reading order."""
    col = _Collector()
    for link in links or []:
        url = clean_url((link or {}).get("href") or "")
        if not url:
            continue
        host = urlsplit(url).netloc.lower()
        if any(host == h or host.endswith("." + h) for h in own_hosts):
            continue
        col.add_citation(url, ((link or {}).get("text") or "").strip())
    col.searched = bool(col.order)
    return ParsedAnswer(rankings=col.rankings(), grounded=col.searched,
                        answer_text=(text or "").strip(), citations=list(col.cited_urls.values()))


def looks_blocked(title, body_text):
    t = f"{title or ''} {(body_text or '')[:2000]}".lower()
    return any(m in t for m in _BLOCK_MARKERS)


# ── Driving the browser ─────────────────────────────────────────────────────

def _playwright():
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise BrowserError("Playwright isn't installed on the engine server: "
                           "pip install -r requirements-browser.txt && python -m playwright install chromium")
    return sync_playwright


def _launch(p, engine, headless):
    """(browser, context) with the engine's saved session loaded, if any."""
    state = session_file(engine)
    b = p.chromium.launch(headless=headless, channel=os.environ.get("BROWSER_CHANNEL") or None)
    ctx = b.new_context(storage_state=str(state) if state.exists() else None,
                        viewport={"width": 1280, "height": 900}, locale="en-US")
    return b, ctx


def _save_session(ctx, engine):
    path = session_file(engine)
    path.parent.mkdir(parents=True, exist_ok=True)
    ctx.storage_state(path=str(path))
    try:
        os.chmod(path, 0o600)   # it holds sign-in cookies
    except OSError:
        pass


def _snapshot(page, engine):
    try:
        d = _debug_dir()
        d.mkdir(parents=True, exist_ok=True)
        path = d / f"{engine}-{int(time.time())}.png"
        page.screenshot(path=str(path), full_page=False)
        return str(path)
    except Exception:
        return ""


def _check_page(page, cfg):
    url = page.url or ""
    if any(part in url for part in cfg.get("login_url_parts") or []):
        raise BrowserError("Signed out — run `python -m geo browser-login` for this engine on the engine server.")
    # A "Verifying…" page often clears by itself in a normal browser within a
    # few seconds. Wait for that (no clicking, no solving); give up after 20 s.
    for _ in range(20):
        try:
            body = page.locator("body").inner_text(timeout=3000)
        except Exception:
            body = ""
        if not looks_blocked(page.title(), body):
            return
        page.wait_for_timeout(1000)
    raise BrowserError("The site showed a verification page. Open it once with "
                       "`python -m geo browser-login`, complete it by hand, then retry.")


def _wait_for_answer(page, cfg, before, timeout_s):
    """Done when a new assistant message exists, nothing is streaming, and its
    text has stopped changing for 3 s."""
    deadline = time.time() + timeout_s
    last, stable_since = None, None
    while time.time() < deadline:
        time.sleep(1)
        msgs = page.locator(cfg["assistant"])
        if msgs.count() <= before:
            continue
        busy = cfg.get("busy") and page.locator(cfg["busy"]).count() > 0
        try:
            text = msgs.last.inner_text(timeout=2000)
        except Exception:
            continue
        if busy or not text.strip():
            last, stable_since = text, None
            continue
        if text != last:
            last, stable_since = text, time.time()
        elif stable_since and time.time() - stable_since >= 3:
            return
    raise BrowserError(f"No complete answer within {timeout_s} s.")


def ask(engine, prompt, timeout_s=180):
    """Ask one question in the real UI. Returns (ParsedAnswer, info dict).
    Raises BrowserError with a message a person can act on."""
    if engine not in SITES:
        raise BrowserError(f"Unknown browser engine {engine!r}.")
    if engine not in enabled_engines():
        raise BrowserError(f"{SITES[engine]['label']} is off — add {engine} to BROWSER_ENGINES on the engine server.")
    cfg = site(engine)
    sync_playwright = _playwright()

    with _locks[engine]:
        wait = _last_done.get(engine, 0) + _min_gap() - time.time()
        if wait > 0:
            time.sleep(wait)
        started = time.time()
        try:
            with sync_playwright() as p:
                b, ctx = _launch(p, engine, _headless())
                page = ctx.new_page()
                try:
                    page.goto(cfg["url"], wait_until="domcontentloaded", timeout=60_000)
                    page.wait_for_timeout(1500)
                    _check_page(page, cfg)
                    box = page.wait_for_selector(cfg["input"], timeout=30_000)
                    before = page.locator(cfg["assistant"]).count()
                    box.click()
                    page.keyboard.insert_text(prompt)
                    page.wait_for_timeout(300)
                    page.keyboard.press("Enter")
                    _wait_for_answer(page, cfg, before, timeout_s)
                    msg = page.locator(cfg["assistant"]).last
                    text = msg.inner_text()
                    links = msg.evaluate(
                        "el => Array.from(el.querySelectorAll('a[href]')).map(a => ({href: a.href, text: a.innerText}))")
                    _save_session(ctx, engine)   # keep refreshed cookies for next time
                except BrowserError as e:
                    shot = _snapshot(page, engine)
                    raise BrowserError(f"{e}{f' (screenshot: {shot})' if shot else ''}")
                except Exception as e:
                    shot = _snapshot(page, engine)
                    raise BrowserError(f"{SITES[engine]['label']} page didn't behave as expected "
                                       f"({type(e).__name__}). The site may have changed its layout — "
                                       f"check BROWSER_SELECTORS.{f' Screenshot: {shot}' if shot else ''}")
                finally:
                    b.close()
        finally:
            _last_done[engine] = time.time()

    parsed = parse_page_answer(text, links)
    return parsed, {"duration_s": round(time.time() - started, 1), "model": cfg["label"]}


def login(engine):
    """Opens a visible window on the site; the person signs in there, then
    presses Enter in the terminal. The session is saved as a JSON file that
    can be copied to the server (it holds sign-in cookies: keep it private)."""
    if engine not in SITES:
        raise BrowserError(f"Unknown engine {engine!r}. Use one of: {', '.join(SITES)}")
    cfg = site(engine)
    sync_playwright = _playwright()
    with sync_playwright() as p:
        b, ctx = _launch(p, engine, headless=False)
        page = ctx.new_page()
        page.goto(cfg["url"].split("?")[0], wait_until="domcontentloaded", timeout=60_000)
        input(f"Sign in to {cfg['label'].split(' ·')[0]} in the browser window "
              f"(complete any check it shows), then press Enter here… ")
        _save_session(ctx, engine)
        b.close()
    return str(session_file(engine))
