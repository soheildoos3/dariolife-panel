"""Allow free-text product labels in independent tailor notes."""
from alembic import op
import sqlalchemy as sa
revision = "ac23de45fa67"
down_revision = "ab12cd34ef56"
branch_labels = None
depends_on = None
def upgrade():
    op.add_column("tailor_works", sa.Column("manual_product_name", sa.String(255), nullable=True))
def downgrade():
    op.drop_column("tailor_works", "manual_product_name")
