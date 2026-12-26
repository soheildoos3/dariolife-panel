"""merge platform wallet and installment branches

Revision ID: 42f478096c89
Revises: a7c91e4d2f60, a7c9e2f4b610
Create Date: 2026-11-11 10:03:11.787331

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '42f478096c89'
down_revision: Union[str, Sequence[str], None] = ('a7c91e4d2f60', 'a7c9e2f4b610')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
