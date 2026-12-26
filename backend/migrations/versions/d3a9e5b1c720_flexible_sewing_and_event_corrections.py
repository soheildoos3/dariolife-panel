"""Flexible planned quantities, optional BOM and auditable tailor delivery corrections.

Revision ID: d3a9e5b1c720
Revises: d1c8a7e5f902
"""
from alembic import op
import sqlalchemy as sa

revision = "d3a9e5b1c720"
down_revision = "d1c8a7e5f902"
branch_labels = None
depends_on = None


def upgrade():
    # Historical production orders were committed against a firm quantity.
    op.add_column("production_orders", sa.Column("quantity_finalized", sa.Boolean(), nullable=False, server_default=sa.text("true")))
    op.add_column("production_orders", sa.Column("work_mode", sa.String(length=20), nullable=False, server_default="internal"))
    op.alter_column("production_orders", "quantity", existing_type=sa.Integer(), nullable=True)
    op.alter_column("production_orders", "bom_id", existing_type=sa.BigInteger(), nullable=True)
    op.alter_column("tailor_works", "quantity", existing_type=sa.Integer(), nullable=True)
    op.add_column("tailor_work_events", sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tailor_work_events", sa.Column("voided_by", sa.BigInteger(), nullable=True))
    op.add_column("tailor_work_events", sa.Column("void_reason", sa.String(length=255), nullable=True))
    op.create_foreign_key("fk_tailor_work_event_void_user", "tailor_work_events", "users", ["voided_by"], ["id"], ondelete="SET NULL")
    op.alter_column("production_orders", "quantity_finalized", server_default=sa.text("false"))
    op.create_table("production_material_settlements",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("production_order_id", sa.BigInteger(), sa.ForeignKey("production_orders.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("material_id", sa.BigInteger(), sa.ForeignKey("materials.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("consumed_quantity", sa.Numeric(18, 4), nullable=False, server_default="0"),
        sa.Column("waste_quantity", sa.Numeric(18, 4), nullable=False, server_default="0"),
        sa.Column("notes", sa.String(255)),
        sa.Column("updated_by", sa.BigInteger(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("production_order_id", "material_id", name="uq_production_material_settlement_order_material"),
        sa.CheckConstraint("consumed_quantity >= 0", name="ck_production_settle_consumed_nonneg"),
        sa.CheckConstraint("waste_quantity >= 0", name="ck_production_settle_waste_nonneg"),
    )
    op.create_index("ix_production_material_settlements_production_order_id", "production_material_settlements", ["production_order_id"])
    op.create_index("ix_production_material_settlements_material_id", "production_material_settlements", ["material_id"])


def downgrade():
    # A downgrade cannot represent open-ended plans; refuse unsafe data loss.
    conn = op.get_bind()
    if conn.execute(sa.text("SELECT COUNT(*) FROM production_orders WHERE quantity IS NULL OR bom_id IS NULL")).scalar_one():
        raise RuntimeError("First resolve open-ended production plans and their BOMs")
    if conn.execute(sa.text("SELECT COUNT(*) FROM tailor_works WHERE quantity IS NULL")).scalar_one():
        raise RuntimeError("First resolve open-ended tailor works")
    op.drop_index("ix_production_material_settlements_material_id", "production_material_settlements")
    op.drop_index("ix_production_material_settlements_production_order_id", "production_material_settlements")
    op.drop_table("production_material_settlements")
    op.drop_constraint("fk_tailor_work_event_void_user", "tailor_work_events", type_="foreignkey")
    op.drop_column("tailor_work_events", "void_reason")
    op.drop_column("tailor_work_events", "voided_by")
    op.drop_column("tailor_work_events", "voided_at")
    op.alter_column("tailor_works", "quantity", existing_type=sa.Integer(), nullable=False)
    op.alter_column("production_orders", "bom_id", existing_type=sa.BigInteger(), nullable=False)
    op.alter_column("production_orders", "quantity", existing_type=sa.Integer(), nullable=False)
    op.drop_column("production_orders", "work_mode")
    op.drop_column("production_orders", "quantity_finalized")
