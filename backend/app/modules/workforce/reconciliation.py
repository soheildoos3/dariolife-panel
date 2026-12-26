"""Read-only checks for payroll accounting origins.

This does not change the ledger or claim full trial balance reconciliation.
"""
from sqlalchemy import func, select, exists
from sqlalchemy.ext.asyncio import AsyncSession
from app.modules.accounting.model import JournalEntry
from app.modules.workforce.model import PayrollRun, PayrollLine, PayrollPayment


def has_active_journal(source_type, source_id):
    return exists(select(JournalEntry.id).where(
        JournalEntry.source_type == source_type,
        JournalEntry.source_id == source_id,
        JournalEntry.status == "posted",
        JournalEntry.reversed_by_entry_id.is_(None),
    ))


async def finance_controls(db: AsyncSession):
    missing_run = select(PayrollRun.id).where(
        PayrollRun.status == "approved", ~has_active_journal("payroll_run", PayrollRun.id)
    )
    missing_pay = select(PayrollPayment.id).where(
        ~has_active_journal("payroll_payment", PayrollPayment.id)
    )
    salary_mismatch = (
        select(PayrollLine.id)
        .outerjoin(PayrollPayment, PayrollPayment.line_id == PayrollLine.id)
        .group_by(PayrollLine.id)
        .having(func.coalesce(func.sum(PayrollPayment.amount), 0) != PayrollLine.paid_amount)
    )
    checks = {
        "approved_payroll_without_active_journal": missing_run,
        "salary_payment_without_active_journal": missing_pay,
        "salary_paid_amount_mismatch": salary_mismatch,
    }
    output = {}
    for name, query in checks.items():
        subquery = query.subquery()
        count = int(await db.scalar(select(func.count()).select_from(subquery)) or 0)
        samples = (await db.scalars(query.limit(20))).all() if count else []
        output[name] = {"count": count, "sample_ids": list(samples)}
    return {
        "checks": output,
        "all_clear": all(not item["count"] for item in output.values()),
        "note": "Read-only payroll accounting origin checks; does not replace detailed ledger/bank reconciliation.",
    }
