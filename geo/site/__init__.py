"""
Technical / SEO site audit for a client's website.

  crawler.py   fetch the site: robots.txt, sitemaps, up to N pages (BFS from
               the home page, then sitemap-only URLs), link status, probes
               (http→https, www, soft 404, llms.txt, PageSpeed)
  checks.py    the check catalog (title, why, how to fix, severity) and the
               pure rules that turn a crawl into pass / fail results
  runner.py    one audit for one client: crawl → checks → scores → save the
               audit, its per-check results, and the tracked issues (status a
               person set survives; the next audit verifies a fix or reopens it)

Only clients an admin has enabled (clients.site_audit_enabled) are audited.
"""
