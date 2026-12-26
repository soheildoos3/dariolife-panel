"""Effective-dated contracts and attendance facts; payroll is an immutable accounting source."""
from __future__ import annotations
from datetime import date, datetime, time
from decimal import Decimal
from sqlalchemy import BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, Time, Numeric, String, Text, UniqueConstraint, Index, func
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base

class WorkScheduleVersion(Base):
    __tablename__ = 'work_schedule_versions'
    __table_args__ = (UniqueConstraint('user_id','effective_from',name='uq_work_schedule_effective'), CheckConstraint('grace_minutes >= 0 AND break_minutes >= 0',name='ck_schedule_minutes'))
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False,index=True)
    effective_from: Mapped[date] = mapped_column(Date,nullable=False)
    work_start: Mapped[time] = mapped_column(Time,nullable=False)
    work_end: Mapped[time] = mapped_column(Time,nullable=False)
    work_days: Mapped[str] = mapped_column(String(20),nullable=False)
    grace_minutes: Mapped[int] = mapped_column(Integer,nullable=False,default=0)
    break_minutes: Mapped[int] = mapped_column(Integer,nullable=False,default=0)
    created_by: Mapped[int | None] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())

class AttendanceSegment(Base):
    __tablename__ = 'attendance_segments'
    __table_args__ = (CheckConstraint('end_at IS NULL OR end_at > start_at',name='ck_attendance_segment_positive'),CheckConstraint("kind IN ('work','paid_leave','unpaid_leave','mission','break')",name='ck_attendance_segment_kind'),CheckConstraint("end_at IS NOT NULL OR kind = 'work'",name='ck_attendance_open_work_only'),Index('ix_attendance_segments_user_range','user_id','start_at','end_at'))
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    work_date: Mapped[date] = mapped_column(Date,nullable=False,index=True)
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False)
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True),nullable=True)
    kind: Mapped[str] = mapped_column(String(20),nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())

Index('uq_attendance_open_segment', AttendanceSegment.user_id, unique=True, postgresql_where=(AttendanceSegment.end_at.is_(None)))

class CompensationVersion(Base):
    __tablename__ = 'compensation_versions'
    __table_args__ = (UniqueConstraint('user_id','effective_from',name='uq_compensation_effective'),CheckConstraint('base_amount >= 0 AND standard_minutes > 0 AND overtime_multiplier >= 0',name='ck_compensation_valid'))
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False,index=True)
    effective_from: Mapped[date] = mapped_column(Date,nullable=False)
    basis: Mapped[str] = mapped_column(String(20),nullable=False)  # monthly | hourly | piece_external
    base_amount: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False)
    standard_minutes: Mapped[int] = mapped_column(Integer,nullable=False,default=480)
    overtime_multiplier: Mapped[Decimal] = mapped_column(Numeric(8,3),nullable=False,default=Decimal('1'))
    created_by: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())

class PersonnelIncident(Base):
    __tablename__ = 'personnel_incidents'
    __table_args__ = (CheckConstraint("status IN ('reported','confirmed','rejected')",name='ck_incident_status'),)
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False,index=True)
    event_date: Mapped[date] = mapped_column(Date,nullable=False,index=True)
    category: Mapped[str] = mapped_column(String(50),nullable=False)
    description: Mapped[str] = mapped_column(Text,nullable=False)
    status: Mapped[str] = mapped_column(String(20),nullable=False,server_default='reported')
    reported_by: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    decided_by: Mapped[int | None] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())

class PayrollRun(Base):
    __tablename__ = 'payroll_runs'
    __table_args__ = (UniqueConstraint('period_start','period_end',name='uq_payroll_period'),CheckConstraint('period_end >= period_start',name='ck_payroll_period_order'))
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    period_start: Mapped[date] = mapped_column(Date,nullable=False,index=True)
    period_end: Mapped[date] = mapped_column(Date,nullable=False,index=True)
    status: Mapped[str] = mapped_column(String(20),nullable=False,server_default='draft')
    created_by: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    approved_by: Mapped[int | None] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'))
    journal_entry_id: Mapped[int | None] = mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

class PayrollLine(Base):
    __tablename__ = 'payroll_lines'
    __table_args__ = (UniqueConstraint('run_id','user_id',name='uq_payroll_employee_per_run'),CheckConstraint('gross >= 0 AND net >= 0 AND paid_amount >= 0',name='ck_payroll_nonnegative'))
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    run_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('payroll_runs.id',ondelete='RESTRICT'),nullable=False,index=True)
    user_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False,index=True)
    contract_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('compensation_versions.id',ondelete='RESTRICT'),nullable=False)
    worked_minutes: Mapped[int] = mapped_column(Integer,nullable=False)
    paid_leave_minutes: Mapped[int] = mapped_column(Integer,nullable=False,server_default='0')
    expected_minutes: Mapped[int] = mapped_column(Integer,nullable=False)
    overtime_minutes: Mapped[int] = mapped_column(Integer,nullable=False,server_default='0')
    base_earned: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False)
    overtime_pay: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    bonus: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    allowance: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    tax_withheld: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    insurance_withheld: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    other_deduction: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    gross: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False)
    net: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False)
    paid_amount: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False,server_default='0')
    snapshot: Mapped[str] = mapped_column(Text,nullable=False)

class PayrollPayment(Base):
    __tablename__ = 'payroll_payments'
    __table_args__ = (CheckConstraint('amount > 0',name='ck_payroll_payment_positive'),UniqueConstraint('external_reference',name='uq_payroll_payment_reference'))
    id: Mapped[int] = mapped_column(BigInteger,primary_key=True,autoincrement=True)
    line_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('payroll_lines.id',ondelete='RESTRICT'),nullable=False,index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(18,2),nullable=False)
    paid_on: Mapped[date] = mapped_column(Date,nullable=False)
    bank_account_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('cash_accounts.id',ondelete='RESTRICT'),nullable=False)
    external_reference: Mapped[str] = mapped_column(String(100),nullable=False)
    journal_entry_id: Mapped[int] = mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'),nullable=False)
    created_by: Mapped[int] = mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())

class PayrollAdjustment(Base):
    __tablename__='payroll_adjustments'
    __table_args__=(CheckConstraint('amount >= 0 AND minutes >= 0',name='ck_payroll_adjustment_positive'),)
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    user_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False,index=True)
    effective_date:Mapped[date]=mapped_column(Date,nullable=False,index=True)
    kind:Mapped[str]=mapped_column(String(30),nullable=False) # bonus/allowance/overtime_minutes/tax/insurance/withheld
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    minutes:Mapped[int]=mapped_column(Integer,nullable=False,server_default='0')
    reason:Mapped[str]=mapped_column(Text,nullable=False)
    status:Mapped[str]=mapped_column(String(20),nullable=False,server_default='pending')
    created_by:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    approved_by:Mapped[int|None]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'))
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),nullable=False,server_default=func.now())
