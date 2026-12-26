"""Add catalog-level production costing."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "ab12cd34ef56"
down_revision = "ab90cd12ef34"
branch_labels = None
depends_on = None

def upgrade():
    op.add_column("products", sa.Column("production_cost_mode", sa.String(20), nullable=False, server_default="components"))
    op.add_column("products", sa.Column("production_cost_items", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.add_column("products", sa.Column("production_cost_manual", sa.Numeric(15, 2), nullable=False, server_default="0"))
    op.add_column("products", sa.Column("production_cost", sa.Numeric(15, 2), nullable=False, server_default="0"))

def downgrade():
    for name in ("production_cost", "production_cost_manual", "production_cost_items", "production_cost_mode"):
        op.drop_column("products", name)
