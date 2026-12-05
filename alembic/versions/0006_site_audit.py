"""Technical / SEO site audit (geo/site).

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-03

- clients.site_audit_enabled (off by default; admins turn it on per client),
  site_audit_max_pages (1-100) and site_audit_frequency (off | weekly | monthly).
  Only admins can change clients (existing clients_admin policy).
- site_audits: one row per crawl (scores, counts, compact page list).
- site_audit_results: pass / fail / na per check per audit (history).
- site_issues: one tracked problem per client and check. Written by the
  backend; signed-in users read their clients' rows and, with edit rights,
  change only the status columns (same model as fixes, migration 0005).
"""
from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

RLS = """
alter table public.site_audits enable row level security;
create policy site_audits_read on public.site_audits for select to authenticated
  using (public.can_view_client(client_id));
revoke all on public.site_audits from anon, authenticated;
grant select on public.site_audits to authenticated;

alter table public.site_audit_results enable row level security;
create policy site_audit_results_read on public.site_audit_results for select to authenticated
  using (public.can_view_client(client_id));
revoke all on public.site_audit_results from anon, authenticated;
grant select on public.site_audit_results to authenticated;

alter table public.site_issues enable row level security;
create policy site_issues_read on public.site_issues for select to authenticated
  using (public.can_view_client(client_id));
create policy site_issues_update on public.site_issues for update to authenticated
  using (public.can_edit_client(client_id)) with check (public.can_edit_client(client_id));
revoke all on public.site_issues from anon, authenticated;
grant select on public.site_issues to authenticated;
grant update (status, status_changed_at) on public.site_issues to authenticated;
"""


def _has_supabase_auth(bind):
    if bind.dialect.name != "postgresql":
        return False
    return bind.execute(sa.text(
        "select exists (select 1 from information_schema.tables "
        "where table_schema = 'auth' and table_name = 'users')")).scalar()


def upgrade():
    with op.batch_alter_table("clients") as b:
        b.add_column(sa.Column("site_audit_enabled", sa.Boolean, nullable=False, server_default=sa.false()))
        b.add_column(sa.Column("site_audit_max_pages", sa.Integer, nullable=False, server_default="100"))
        b.add_column(sa.Column("site_audit_frequency", sa.String(20), nullable=False, server_default="weekly"))
        b.create_check_constraint("ck_client_site_audit_pages", "site_audit_max_pages between 1 and 100")
        b.create_check_constraint("ck_client_site_audit_freq", "site_audit_frequency in ('off', 'weekly', 'monthly')")

    op.create_table(
        "site_audits",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("client_id", sa.Integer, sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("trigger", sa.String(20), nullable=False, server_default="manual"),
        sa.Column("status", sa.String(20), nullable=False, server_default="running"),
        sa.Column("start_url", sa.Text, nullable=False),
        sa.Column("max_pages", sa.Integer, nullable=False, server_default="100"),
        sa.Column("pages_crawled", sa.Integer, nullable=False, server_default="0"),
        sa.Column("score", sa.Integer),
        sa.Column("scores", sa.JSON, nullable=False, server_default="{}"),
        sa.Column("counts", sa.JSON, nullable=False, server_default="{}"),
        sa.Column("pages", sa.JSON, nullable=False, server_default="[]"),
        sa.Column("stats", sa.JSON, nullable=False, server_default="{}"),
        sa.Column("error", sa.Text),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("status in ('running', 'done', 'failed')", name="ck_site_audit_status"),
    )
    op.create_index("ix_site_audits_client_started", "site_audits", ["client_id", "started_at"])

    op.create_table(
        "site_audit_results",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("audit_id", sa.String(36), sa.ForeignKey("site_audits.id", ondelete="CASCADE"), nullable=False),
        sa.Column("client_id", sa.Integer, sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("check", sa.String(50), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("severity", sa.String(10), nullable=False),
        sa.Column("affected", sa.Integer, nullable=False, server_default="0"),
        sa.UniqueConstraint("audit_id", "check", name="uq_site_audit_result"),
    )
    op.create_index("ix_site_audit_results_audit_id", "site_audit_results", ["audit_id"])
    op.create_index("ix_site_audit_results_client_id", "site_audit_results", ["client_id"])

    op.create_table(
        "site_issues",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("client_id", sa.Integer, sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("check", sa.String(50), nullable=False),
        sa.Column("category", sa.String(30), nullable=False),
        sa.Column("severity", sa.String(10), nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("why", sa.Text, nullable=False),
        sa.Column("fix", sa.Text, nullable=False),
        sa.Column("snippet", sa.Text),
        sa.Column("summary", sa.Text, nullable=False, server_default=""),
        sa.Column("affected", sa.Integer, nullable=False, server_default="0"),
        sa.Column("affected_before", sa.Integer),
        sa.Column("items", sa.JSON, nullable=False, server_default="[]"),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("status_changed_at", sa.DateTime(timezone=True)),
        sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.Column("reopened_at", sa.DateTime(timezone=True)),
        sa.Column("last_audit_id", sa.String(36), sa.ForeignKey("site_audits.id", ondelete="SET NULL")),
        sa.UniqueConstraint("client_id", "check", name="uq_site_issue"),
        sa.CheckConstraint("status in ('open', 'in_progress', 'done', 'ignored')", name="ck_site_issue_status"),
    )
    op.create_index("ix_site_issues_client_id", "site_issues", ["client_id"])

    if _has_supabase_auth(op.get_bind()):
        op.execute(RLS)


def downgrade():
    op.drop_index("ix_site_issues_client_id", table_name="site_issues")
    op.drop_table("site_issues")
    op.drop_index("ix_site_audit_results_client_id", table_name="site_audit_results")
    op.drop_index("ix_site_audit_results_audit_id", table_name="site_audit_results")
    op.drop_table("site_audit_results")
    op.drop_index("ix_site_audits_client_started", table_name="site_audits")
    op.drop_table("site_audits")
    with op.batch_alter_table("clients") as b:
        b.drop_constraint("ck_client_site_audit_freq", type_="check")
        b.drop_constraint("ck_client_site_audit_pages", type_="check")
        b.drop_column("site_audit_frequency")
        b.drop_column("site_audit_max_pages")
        b.drop_column("site_audit_enabled")
