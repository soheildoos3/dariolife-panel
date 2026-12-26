"""Add editable product cost breakdowns and immutable physical-unit cost snapshots.

Revision ID: c3e7a9b1d540
Revises: f9a2c4d6e810
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "c3e7a9b1d540"
down_revision = "f9a2c4d6e810"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column("production_cost_items", postgresql.JSONB(astext_type=sa.Text()), nullable=False,
                  server_default=sa.text("'[]'::jsonb")),
    )
    op.add_column(
        "product_variants",
        sa.Column("production_cost_items", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "product_items",
        sa.Column("unit_cost_breakdown", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )

    # Preserve every existing numeric catalog cost as an editable one-line breakdown.
    op.execute(sa.text("""
        UPDATE products
        SET production_cost_items = jsonb_build_array(jsonb_build_object(
            'id', 'legacy-product-' || id::text,
            'name', 'هزینه تولید ثبت‌شده قبلی',
            'quantity', '1.0000', 'unit', 'واحد',
            'unit_price', production_cost::text, 'total', production_cost::text
        ))
        WHERE production_cost > 0
    """))
    op.execute(sa.text("""
        UPDATE product_variants
        SET production_cost_items = jsonb_build_array(jsonb_build_object(
            'id', 'legacy-variant-' || id::text,
            'name', 'هزینه تولید اختصاصی ثبت‌شده قبلی',
            'quantity', '1.0000', 'unit', 'واحد',
            'unit_price', production_cost::text, 'total', production_cost::text
        ))
        WHERE production_cost IS NOT NULL AND production_cost > 0
    """))

    # Existing physical-unit snapshots stay unchanged. Only their explanatory
    # breakdown is backfilled; units without a snapshot remain eligible for the
    # legacy first-QC/outbound fallback.
    op.execute(sa.text("""
        UPDATE product_items
        SET unit_cost_breakdown = CASE
            WHEN unit_cost_snapshot > 0 THEN jsonb_build_array(jsonb_build_object(
                'id', 'legacy-item-' || id::text,
                'name', 'بهای ثبت‌شده قبلی',
                'quantity', '1.0000', 'unit', 'واحد',
                'unit_price', unit_cost_snapshot::text, 'total', unit_cost_snapshot::text
            ))
            ELSE '[]'::jsonb
        END
        WHERE unit_cost_snapshot IS NOT NULL
    """))

    # Freeze the effective catalog value for already-existing physical units that
    # predate the receiving-time snapshot feature. This is a one-time baseline at
    # migration time; future catalog edits never rewrite these rows.
    op.execute(sa.text("""
        UPDATE product_items AS item
        SET unit_cost_snapshot = COALESCE(variant.production_cost, product.production_cost, 0),
            unit_cost_breakdown = CASE
                WHEN variant.production_cost_items IS NOT NULL THEN variant.production_cost_items
                WHEN variant.production_cost IS NOT NULL THEN CASE
                    WHEN variant.production_cost > 0 THEN jsonb_build_array(jsonb_build_object(
                        'id', 'legacy-variant-item-' || item.id::text,
                        'name', 'هزینه تولید اختصاصی ثبت‌شده قبلی',
                        'quantity', '1.0000', 'unit', 'واحد',
                        'unit_price', variant.production_cost::text,
                        'total', variant.production_cost::text
                    ))
                    ELSE '[]'::jsonb
                END
                ELSE COALESCE(product.production_cost_items, '[]'::jsonb)
            END
        FROM product_variants AS variant
        JOIN products AS product ON product.id = variant.product_id
        WHERE item.variant_id = variant.id AND item.unit_cost_snapshot IS NULL
    """))


def downgrade() -> None:
    op.drop_column("product_items", "unit_cost_breakdown")
    op.drop_column("product_variants", "production_cost_items")
    op.drop_column("products", "production_cost_items")
