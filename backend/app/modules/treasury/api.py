from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.session import get_db
from app.modules.accounting.model import Account
from app.modules.accounting.service import AccountingService
from app.modules.auth.dependencies import get_current_user, require_permission
from app.modules.treasury.model import CashAccount,Supplier,ExpenseCategory,BusinessExpense,SalesCollection,InvoiceInstallment,Customer,CashTransfer,SalesSettlementBatch,SalesSettlementAllocation,ChannelFeeRule
from app.modules.treasury.schemas import *
from app.modules.treasury.service import TreasuryService

router=APIRouter(prefix='/treasury',tags=['treasury'],dependencies=[Depends(get_current_user)])

async def execute(db,call):
    try:
        return await call
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409,'Duplicate reference or conflicting transaction') from exc

@router.get('/cash-accounts',dependencies=[Depends(require_permission('treasury.view'))])
async def banks(db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(CashAccount).order_by(CashAccount.id).limit(200))).all())

@router.get('/ledger-accounts',dependencies=[Depends(require_permission('treasury.view'))])
async def ledger_accounts(db:AsyncSession=Depends(get_db)):
    # Treasury pickers need valid posting ledger accounts, not manually typed codes.
    await AccountingService(db).ensure_defaults()
    await db.commit()
    query = select(Account).where(
        Account.account_type.in_(['asset', 'expense']),
        Account.is_active.is_(True),
        Account.allow_posting.is_(True),
    ).order_by(Account.code)
    return list((await db.scalars(query)).all())

@router.post('/cash-accounts',dependencies=[Depends(require_permission('treasury.manage'))])
async def bank_add(p:CashAccountIn,db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).cash_create(p))

@router.get('/customers',dependencies=[Depends(require_permission('treasury.view'))])
async def customers(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(Customer).order_by(Customer.name).limit(limit).offset(offset))).all())

@router.post('/customers',dependencies=[Depends(require_permission('treasury.manage'))])
async def customer_add(p:CustomerIn,db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).customer_create(p))

@router.get('/cash-balances',dependencies=[Depends(require_permission('treasury.view'))])
async def cash_balances(db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).cash_balances()

@router.get('/obligations',dependencies=[Depends(require_permission('treasury.view'))])
async def obligations(db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).obligations()

@router.get('/suppliers',dependencies=[Depends(require_permission('treasury.view'))])
async def suppliers(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(Supplier).order_by(Supplier.name).offset(offset).limit(limit))).all())

@router.post('/suppliers',dependencies=[Depends(require_permission('treasury.manage'))])
async def supplier_add(p:SupplierIn,db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).supplier_create(p))

@router.get('/expense-categories',dependencies=[Depends(require_permission('treasury.view'))])
async def categories(db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(ExpenseCategory).order_by(ExpenseCategory.code).limit(200))).all())

@router.post('/expense-categories',dependencies=[Depends(require_permission('treasury.manage'))])
async def category_add(p:ExpenseCategoryIn,db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).category_create(p))

@router.get('/expenses',dependencies=[Depends(require_permission('treasury.view'))])
async def expenses(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(BusinessExpense).order_by(BusinessExpense.id.desc()).offset(offset).limit(limit))).all())

@router.post('/expenses',dependencies=[Depends(require_permission('treasury.manage'))])
async def expense_add(p:ExpenseIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).expense_create(p,user.id))

@router.patch('/expenses/{expense_id}/due-date',dependencies=[Depends(require_permission('treasury.manage'))])
async def expense_due_date(expense_id:int,p:ExpenseDueDateIn,db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).expense_due_date_update(expense_id,p.due_on))

@router.post('/expenses/{expense_id}/payments',dependencies=[Depends(require_permission('treasury.pay'))])
async def expense_pay(expense_id:int,p:PaymentIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).expense_pay(expense_id,p,user.id))

@router.get('/platform-expense-batches',dependencies=[Depends(require_permission('treasury.view'))])
async def platform_expense_batches(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).platform_expense_batches(limit,offset)

@router.post('/platform-expense-batches',dependencies=[Depends(require_permission('treasury.manage'))])
async def platform_expense_batch_add(p:PlatformExpenseBatchIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).platform_expense_batch_create(p,user.id))

@router.post('/platform-expense-batches/{batch_id}/payments',dependencies=[Depends(require_permission('treasury.pay'))])
async def platform_expense_batch_pay(batch_id:int,p:PlatformExpenseBatchPaymentIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).platform_expense_batch_pay(batch_id,p,user.id))

@router.get('/wallet-reconciliations',dependencies=[Depends(require_permission('treasury.view'))])
async def wallet_reconciliations(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).platform_wallet_reconciliations(limit,offset)

@router.post('/wallet-reconciliations',dependencies=[Depends(require_permission('treasury.manage'))])
async def wallet_reconciliation_add(p:PlatformWalletReconciliationIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).platform_wallet_reconciliation_create(p,user.id))

@router.get('/collections',dependencies=[Depends(require_permission('treasury.view'))])
async def collections(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(SalesCollection).order_by(SalesCollection.id.desc()).offset(offset).limit(limit))).all())

@router.get('/channel-fee-rules',dependencies=[Depends(require_permission('treasury.view'))])
async def channel_fee_rules(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=500),db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).fee_rules(limit,offset)

@router.post('/channel-fee-rules',dependencies=[Depends(require_permission('treasury.manage'))])
async def channel_fee_rule_add(p:ChannelFeeRuleIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).fee_rule_create(p,user.id))

@router.get('/settlement-allocations',dependencies=[Depends(require_permission('treasury.view'))])
async def settlement_allocations(offset:int=Query(0,ge=0),limit:int=Query(500,ge=1,le=2000),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(SalesSettlementAllocation).order_by(SalesSettlementAllocation.id.desc()).offset(offset).limit(limit))).all())

@router.get('/settlement-batches',dependencies=[Depends(require_permission('treasury.view'))])
async def settlement_batches(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).settlement_batches(limit,offset)

@router.post('/settlement-batches',dependencies=[Depends(require_permission('treasury.pay'))])
async def settlement_batch_add(p:SettlementBatchIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).settle_batch(p,user.id))

@router.get('/receivables',dependencies=[Depends(require_permission('treasury.view'))])
async def receivables(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return await TreasuryService(db).receivables(limit,offset)

@router.get('/invoices/{invoice_id}/installments',dependencies=[Depends(require_permission('treasury.view'))])
async def installments(invoice_id:int,db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(InvoiceInstallment).where(InvoiceInstallment.invoice_id==invoice_id).order_by(InvoiceInstallment.sequence))).all())

@router.post('/invoices/{invoice_id}/installments',dependencies=[Depends(require_permission('treasury.manage'))])
async def installment_plan(invoice_id:int,p:InstallmentPlanIn,db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).installment_plan(invoice_id,p))

@router.post('/platform-payout-plans',dependencies=[Depends(require_permission('treasury.manage'))])
async def platform_payout_plan(p:PlatformPayoutPlanIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).platform_payout_plan(p,user.id))

@router.post('/collections',dependencies=[Depends(require_permission('treasury.manage'))])
async def collect(p:CollectionIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).collect(p,user.id))

@router.post('/collections/{collection_id}/settle',dependencies=[Depends(require_permission('treasury.pay'))])
async def settle(collection_id:int,p:SettleIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).settle(collection_id,p,user.id))

@router.post('/returns/{return_id}/refunds',dependencies=[Depends(require_permission('treasury.pay'))])
async def refund_customer(return_id:int,p:RefundIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).refund_customer(return_id,p,user.id))

@router.get('/cash-transfers',dependencies=[Depends(require_permission('treasury.view'))])
async def transfers(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(CashTransfer).order_by(CashTransfer.id.desc()).offset(offset).limit(limit))).all())

@router.post('/cash-transfers',dependencies=[Depends(require_permission('treasury.pay'))])
async def transfer(p:CashTransferIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await execute(db,TreasuryService(db).transfer(p,user.id))
