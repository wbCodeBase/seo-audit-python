"""What to fix: recommended actions per client.

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-24

- fixes: one row per detected problem (geo/fixes.py). Rows are written by the
  backend (service connection); signed-in users may read their clients' fixes
  and change only the status columns, and only with edit rights.
"""
from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

RLS = """
alter table public.fixes enable row level security;
create policy fixes_read on public.fixes for select to authenticated
  using (public.can_view_client(client_id));
create policy fixes_update on public.fixes for update to authenticated
  using (public.can_edit_client(client_id)) with check (public.can_edit_client(client_id));
revoke all on public.fixes from anon, authenticated;
grant select on public.fixes to authenticated;
grant update (status, status_changed_at) on public.fixes to authenticated;
"""


def _has_supabase_auth(bind):
    if bind.dialect.name != "postgresql":
        return False
    return bind.execute(sa.text(
        "select exists (select 1 from information_schema.tables "
        "where table_schema = 'auth' and table_name = 'users')")).scalar()


def upgrade():
    op.create_table(
        "fixes",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("client_id", sa.Integer, sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("key", sa.String(400), nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("detail", sa.Text, nullable=False),
        sa.Column("recommendation", sa.Text, nullable=False),
        sa.Column("impact", sa.String(10), nullable=False),
        sa.Column("score", sa.Float, nullable=False, server_default="0"),
        sa.Column("evidence", sa.JSON, nullable=False, server_default="{}"),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("status_changed_at", sa.DateTime(timezone=True)),
        sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("client_id", "kind", "key", name="uq_fix"),
        sa.CheckConstraint("status in ('open', 'in_progress', 'done', 'ignored')", name="ck_fix_status"),
    )
    op.create_index("ix_fixes_client_id", "fixes", ["client_id"])
    if _has_supabase_auth(op.get_bind()):
        op.execute(RLS)


def downgrade():
    op.drop_index("ix_fixes_client_id", table_name="fixes")
    op.drop_table("fixes")
