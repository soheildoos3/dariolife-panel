"""Add configurable user categories while preserving operational base types.

Revision ID: 6c2d8a4f901b
Revises: ad34ef56bc78
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "6c2d8a4f901b"
down_revision: Union[str, Sequence[str], None] = "ad34ef56bc78"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_categories",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("base_type", sa.String(length=20), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_user_categories_code", "user_categories", ["code"], unique=True)
    op.create_index("ix_user_categories_base_type", "user_categories", ["base_type"])
    op.add_column("users", sa.Column("user_category_id", sa.BigInteger(), nullable=True))
    op.create_index("ix_users_user_category_id", "users", ["user_category_id"])
    op.create_foreign_key(
        "fk_users_user_category_id_user_categories",
        "users", "user_categories", ["user_category_id"], ["id"], ondelete="SET NULL",
    )

    categories = sa.table(
        "user_categories",
        sa.column("code", sa.String), sa.column("name", sa.String),
        sa.column("base_type", sa.String), sa.column("is_system", sa.Boolean),
        sa.column("is_active", sa.Boolean),
    )
    op.bulk_insert(categories, [
        {"code": "customer", "name": "مشتری", "base_type": "customer", "is_system": True, "is_active": True},
        {"code": "employee", "name": "کارمند", "base_type": "employee", "is_system": True, "is_active": True},
        {"code": "tailor", "name": "خیاط", "base_type": "tailor", "is_system": True, "is_active": True},
    ])
    op.execute(sa.text("""
        UPDATE users AS u
        SET user_category_id = c.id
        FROM user_categories AS c
        WHERE u.user_type = c.base_type AND c.is_system = TRUE
    """))


def downgrade() -> None:
    op.drop_constraint("fk_users_user_category_id_user_categories", "users", type_="foreignkey")
    op.drop_index("ix_users_user_category_id", table_name="users")
    op.drop_column("users", "user_category_id")
    op.drop_index("ix_user_categories_base_type", table_name="user_categories")
    op.drop_index("ix_user_categories_code", table_name="user_categories")
    op.drop_table("user_categories")
