"""Remove the manufacturing and raw-material subsystem.

Revision ID: f8a1c2d3e4b5
Revises: 6c2d8a4f901b

Operational manufacturing/raw-material tables and their data are intentionally
removed. Shared inventory, QC, catalog costing, supplier master data, payroll,
and posted accounting/audit history remain intact.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "f8a1c2d3e4b5"
down_revision: Union[str, Sequence[str], None] = "6c2d8a4f901b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Production-generated tailor jobs are not independent tailor work. Remove
    # those jobs (their event history cascades) but retain all manual tailor work.
    op.execute(sa.text("DELETE FROM tailor_works WHERE production_order_id IS NOT NULL"))

    # Remove links from retained physical stock and manual tailor work before
    # dropping the production-order table.
    op.drop_index("ix_tailor_works_production_order_id", table_name="tailor_works")
    op.drop_constraint("fk_tailor_works_production_order_id", "tailor_works", type_="foreignkey")
    op.drop_column("tailor_works", "production_order_id")

    op.drop_index("ix_product_items_production_order_id", table_name="product_items")
    op.drop_constraint("fk_product_items_production_order", "product_items", type_="foreignkey")
    op.drop_column("product_items", "production_order_id")

    # This switch existed solely to filter products in the removed production UI.
    op.drop_column("products", "is_manufacturable")

    # Drop child tables first so their foreign keys do not block the parent drops.
    for table_name in (
        "supplier_payments",
        "procurement_receipts",
        "material_purchase_lines",
        "material_purchase_orders",
        "labor_payouts",
        "production_material_settlements",
        "labor_entries",
        "material_movements",
        "material_stock",
        "bom_items",
        "overhead_rates",
        "production_orders",
        "boms",
        "materials",
    ):
        op.drop_table(table_name)

    # Remove now-unused chart entries only when no posted or draft journal line
    # references them. Financial history is never deleted by this cleanup.
    op.execute(sa.text("""
        DELETE FROM accounts AS account
        WHERE account.code IN ('1300', '5300', '5310', '5320')
          AND NOT EXISTS (
              SELECT 1 FROM journal_lines AS line WHERE line.account_id = account.id
          )
    """))
    # Retire the legacy tailor-payable control account and per-tailor children.
    # Delete only accounts with no journal history; preserve and deactivate any
    # account that still carries historical balances.
    op.execute(sa.text("""
        DELETE FROM accounts AS account
        WHERE account.code LIKE '2120-%'
          AND NOT EXISTS (
              SELECT 1 FROM journal_lines AS line WHERE line.account_id = account.id
          )
    """))
    op.execute(sa.text("""
        DELETE FROM accounts AS account
        WHERE account.code = '2120'
          AND NOT EXISTS (
              SELECT 1 FROM journal_lines AS line WHERE line.account_id = account.id
          )
          AND NOT EXISTS (
              SELECT 1 FROM accounts AS child WHERE child.parent_id = account.id
          )
    """))
    op.execute(sa.text("""
        UPDATE accounts AS account
        SET is_active = FALSE, name = account.name || ' (سابق)'
        WHERE (account.code = '2120' OR account.code LIKE '2120-%')
          AND account.is_active = TRUE
          AND (
              EXISTS (SELECT 1 FROM journal_lines AS line WHERE line.account_id = account.id)
              OR EXISTS (SELECT 1 FROM accounts AS child WHERE child.parent_id = account.id)
          )
    """))

    op.execute(sa.text("""
        DELETE FROM cost_centers AS center
        WHERE center.code = 'RAW'
          AND NOT EXISTS (
              SELECT 1 FROM journal_lines AS line WHERE line.cost_center_id = center.id
          )
    """))
    op.execute(sa.text("""
        UPDATE accounts AS account
        SET is_active = FALSE, name = account.name || ' (سابق)'
        WHERE account.code IN ('1300', '5300', '5310', '5320')
          AND EXISTS (
              SELECT 1 FROM journal_lines AS line WHERE line.account_id = account.id
          )
          AND account.is_active = TRUE
    """))
    op.execute(sa.text("""
        UPDATE cost_centers AS center
        SET is_active = FALSE, name = center.name || ' (سابق)'
        WHERE center.code = 'RAW'
          AND EXISTS (
              SELECT 1 FROM journal_lines AS line WHERE line.cost_center_id = center.id
          )
          AND center.is_active = TRUE
    """))
    op.execute(sa.text("""
        UPDATE cost_centers
        SET name = 'کنترل کیفیت و کالای در جریان', center_type = 'operations'
        WHERE code = 'PROD'
    """))

    # Remove permissions that no longer map to any active route or screen.
    # FK ON DELETE CASCADE clears role assignments and per-user overrides.
    op.execute(sa.text("""
        DELETE FROM permissions
        WHERE code IN (
            'manufacturing.view', 'manufacturing.manage',
            'labor.manage', 'labor.approve',
            'treasury.approve', 'treasury.receive'
        )
    """))
    op.execute(sa.text("""
        DO $$
        DECLARE old_role_id BIGINT;
        DECLARE new_role_id BIGINT;
        BEGIN
            SELECT id INTO old_role_id FROM roles
            WHERE code = 'production_manager' AND is_system = TRUE;
            SELECT id INTO new_role_id FROM roles
            WHERE code = 'tailor_manager';

            IF old_role_id IS NOT NULL AND new_role_id IS NULL THEN
                UPDATE roles SET code = 'tailor_manager', name = 'مدیر خیاطی'
                WHERE id = old_role_id;
            ELSIF old_role_id IS NOT NULL AND new_role_id IS NOT NULL THEN
                INSERT INTO role_permissions (role_id, permission_id)
                SELECT new_role_id, permission_id FROM role_permissions
                WHERE role_id = old_role_id
                ON CONFLICT DO NOTHING;
                UPDATE users SET role_id = new_role_id WHERE role_id = old_role_id;
                DELETE FROM role_permissions WHERE role_id = old_role_id;
                DELETE FROM roles WHERE id = old_role_id;
            END IF;
        END $$;
    """))
    op.execute(sa.text("""
        UPDATE roles SET name = 'مدیر خیاطی'
        WHERE code = 'tailor_manager' AND is_system = TRUE
    """))


def downgrade() -> None:
    raise RuntimeError(
        "This migration permanently removes manufacturing/raw-material tables and their data. "
        "Restore a verified pre-migration database backup instead of downgrading."
    )
