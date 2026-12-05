# Production image for the Python side: every api/*.py endpoint + public/ UI,
# served by server.py. Built by docker-compose.prod.yml (context = repo root).
#
# WITH_BROWSER=1 (set in the root .env) also installs Chromium + a virtual
# screen (Xvfb) for the Live check browser engines (geo/browser.py). It adds
# roughly 600 MB to the image, so it is off by default.
FROM python:3.12-slim

ARG WITH_BROWSER=0
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app

COPY requirements.txt requirements-browser.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
 && if [ "$WITH_BROWSER" = "1" ]; then \
      pip install --no-cache-dir -r requirements-browser.txt \
      && python -m playwright install --with-deps chromium \
      && apt-get install -y --no-install-recommends xvfb xauth \
      && rm -rf /var/lib/apt/lists/*; \
    fi

# Code only — secrets come from env_file at runtime, never baked in.
COPY server.py alembic.ini ./
COPY geo/ geo/
COPY api/ api/
COPY public/ public/
COPY alembic/ alembic/
COPY scripts/ scripts/

RUN useradd --create-home --uid 1000 app && mkdir -p /app/.browser-profiles /app/.browser-debug \
 && chown app:app /app/.browser-profiles /app/.browser-debug
USER app

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/', timeout=4)"

# With the browser installed, run inside a virtual screen: chatgpt.com and
# claude.ai often refuse headless browsers.
CMD ["sh", "-c", "if command -v xvfb-run >/dev/null 2>&1; then exec xvfb-run -a python server.py; else exec python server.py; fi"]
