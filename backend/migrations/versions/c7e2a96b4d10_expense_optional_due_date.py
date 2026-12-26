"""Optional payment due date for business expenses.

Revision ID: c7e2a96b4d10
Revises: ab73d91e4c20
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = 'c7e2a96b4d10'
down_revision: Union[str, Sequence[str], None] = 'ab73d91e4c20'
branch_labels = None
depends_on = None

def upgrade() -> None:
    # Existing expenses keep NULL; all historical amounts and journal entries stay untouched.
    op.add_column('business_expenses', sa.Column('due_on', sa.Date(), nullable=True))
    op.create_index('ix_business_expenses_due_on', 'business_expenses', ['due_on'], unique=False)

def downgrade() -> None:
    op.drop_index('ix_business_expenses_due_on', table_name='business_expenses')
    op.drop_column('business_expenses', 'due_on')
