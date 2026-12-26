"""Simple base products with optional variants; safe forward migration.

Revision ID: 9d8e7f6a5b41
Revises: d61f2a7c8e40
"""
from alembic import op
import sqlalchemy as sa

revision = "9d8e7f6a5b41"
down_revision = "d61f2a7c8e40"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("session_version", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("products", sa.Column("product_type", sa.String(length=12), nullable=False, server_default="simple"))
    op.add_column("products", sa.Column("base_sale_price", sa.Numeric(15, 2), nullable=False, server_default="0"))
    op.add_column("product_variants", sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.create_check_constraint("ck_products_type", "products", "product_type IN ('simple', 'variable')")
    # A product is simple only when it has exactly one attribute-free variant, or none.
    # Existing attributed/multiple variants remain variable, preserving their IDs/references.
    op.execute("""
        UPDATE products AS p SET product_type = 'variable'
        WHERE (SELECT COUNT(*) FROM product_variants v WHERE v.product_id=p.id) > 1
           OR EXISTS (
              SELECT 1 FROM product_variants v
              WHERE v.product_id=p.id AND (
                  v.attributes <> '{}'::jsonb OR EXISTS (
                      SELECT 1 FROM variant_attribute_values av WHERE av.variant_id=v.id)
              )
           )
    """)
    op.execute("""
        UPDATE products AS p SET base_sale_price=v.sale_price,
            sku=COALESCE(p.sku, v.sku)
        FROM product_variants v
        WHERE v.product_id=p.id AND p.product_type='simple'
    """)
    op.execute("""
        UPDATE product_variants v SET is_default=true
        FROM products p WHERE v.product_id=p.id AND p.product_type='simple'
    """)
    op.execute("""
        INSERT INTO product_variants (product_id, sku, attributes, sale_price, is_active, is_default)
        SELECT p.id, p.sku, '{}'::jsonb, p.base_sale_price, true, true
        FROM products p
        WHERE p.product_type='simple' AND NOT EXISTS (
            SELECT 1 FROM product_variants v WHERE v.product_id=p.id)
    """)
    op.add_column("stock_adjustments", sa.Column("status", sa.String(length=15), nullable=False, server_default="applied"))
    op.add_column("stock_adjustments", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_stock_adjustments_status", "stock_adjustments", ["status"])
    # Existing adjustments have already impacted stock: mark them APPLIED, never replay them.
    op.execute("UPDATE stock_adjustments SET approved_at=created_at WHERE approved_by IS NOT NULL")
    op.alter_column("stock_adjustments", "status", server_default="pending")
    op.create_check_constraint("ck_adjustment_status", "stock_adjustments", "status IN ('pending','applied')")
    op.create_index("uq_journal_labor_source", "journal_entries", ["source_id"], unique=True,
                    postgresql_where=sa.text("source_type = 'labor_entry' AND source_id IS NOT NULL"))
    op.create_index("uq_journal_reversal_source", "journal_entries", ["source_id"], unique=True,
                    postgresql_where=sa.text("source_type = 'journal_reversal' AND source_id IS NOT NULL"))
    op.execute("""
        UPDATE warranty_settings SET is_default = false
        WHERE is_default = true AND id <> (
            SELECT MAX(id) FROM warranty_settings WHERE is_default = true
        )
    """)
    op.create_index("uq_default_warranty_setting", "warranty_settings", ["is_default"], unique=True,
                    postgresql_where=sa.text("is_default = true"))
    op.create_index("uq_default_variant_per_product", "product_variants", ["product_id"], unique=True,
                    postgresql_where=sa.text("is_default = true"))


def downgrade():
    # Downgrade removes metadata only; it never deletes newly created base variants.
    op.drop_constraint("ck_adjustment_status", "stock_adjustments", type_="check")
    op.drop_index("ix_stock_adjustments_status", table_name="stock_adjustments")
    op.drop_column("stock_adjustments", "approved_at")
    op.drop_column("stock_adjustments", "status")
    op.drop_index("uq_default_warranty_setting", table_name="warranty_settings")
    op.drop_index("uq_journal_reversal_source", table_name="journal_entries")
    op.drop_index("uq_journal_labor_source", table_name="journal_entries")
    op.drop_index("uq_default_variant_per_product", table_name="product_variants")
    op.drop_constraint("ck_products_type", "products", type_="check")
    op.drop_column("product_variants", "is_default")
    op.drop_column("products", "base_sale_price")
    op.drop_column("products", "product_type")
    op.drop_column("users", "session_version")
