"""Add explicit fee tracking for wallet/bank cash transfers.

Revision ID: a7c91e4d2f60
Revises: c8f4a1d29e70
"""
from alembic import op
import sqlalchemy as sa

revision = 'a7c91e4d2f60'
down_revision = 'c8f4a1d29e70'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'cash_transfers',
        sa.Column('fee_amount', sa.Numeric(18, 2), nullable=False, server_default='0'),
    )
    op.create_check_constraint(
        'ck_cash_transfer_fee_valid', 'cash_transfers',
        'fee_amount >= 0 AND fee_amount < amount',
    )


def downgrade() -> None:
    op.drop_constraint('ck_cash_transfer_fee_valid', 'cash_transfers', type_='check')
    op.drop_column('cash_transfers', 'fee_amount')
