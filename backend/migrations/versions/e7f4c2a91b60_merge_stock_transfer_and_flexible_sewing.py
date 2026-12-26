"""Merge stock-transfer safety and flexible sewing migration branches.

Revision ID: e7f4c2a91b60
Revises: c4d9e2f7a631, d3a9e5b1c720

This is an Alembic merge revision only. It does not change application tables
or data; it joins two independent migration branches into one graph head.
"""

from typing import Sequence, Union

revision: str = "e7f4c2a91b60"
down_revision: Union[str, Sequence[str], None] = (
    "c4d9e2f7a631",
    "d3a9e5b1c720",
)
branch_labels = None
depends_on = None


def upgrade() -> None:
    # No schema operation: both parent revisions are applied before this merge.
    pass


def downgrade() -> None:
    # Removing this merge marker does not reverse either parent migration.
    pass
