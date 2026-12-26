from datetime import date,datetime,time
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel,Field,model_validator

class ScheduleIn(BaseModel):
    effective_from:date
    work_start:time
    work_end:time
    work_days:list[int]=Field(min_length=1,max_length=7)
    grace_minutes:int=Field(default=10,ge=0,le=240)
    break_minutes:int=Field(default=0,ge=0,le=480)
    @model_validator(mode='after')
    def valid(self):
        if len(set(self.work_days))!=len(self.work_days) or any(d<0 or d>6 for d in self.work_days):raise ValueError('Work days must be unique weekdays in 0..6')
        if self.work_start==self.work_end:raise ValueError('Shift start and end cannot be identical')
        total=((self.work_end.hour*60+self.work_end.minute)-(self.work_start.hour*60+self.work_start.minute))%1440
        if self.break_minutes>=total:raise ValueError('Daily scheduled break cannot cover the entire shift')
        return self

class SegmentIn(BaseModel):
    work_date:date
    start_at:datetime
    end_at:datetime
    kind:Literal['work','paid_leave','unpaid_leave','mission','break']
    notes:str|None=Field(None,max_length=2000)
    @model_validator(mode='after')
    def check(self):
        if self.start_at.tzinfo is None or self.end_at.tzinfo is None:raise ValueError('Timezone-aware ISO timestamps required')
        if self.end_at<=self.start_at:raise ValueError('End must be after start')
        if (self.end_at-self.start_at).total_seconds()>24*3600:raise ValueError('One segment cannot exceed 24 hours')
        return self

class CompensationIn(BaseModel):
    effective_from:date
    basis:Literal['monthly','hourly','piece_external']='monthly'
    base_amount:Decimal=Field(ge=0,decimal_places=2)
    standard_minutes:int=Field(default=480,ge=60,le=1440)
    overtime_multiplier:Decimal=Field(default=Decimal('1.4'),ge=0,le=5,decimal_places=3)

class IncidentIn(BaseModel):
    user_id:int
    event_date:date
    category:str=Field(min_length=2,max_length=50)
    description:str=Field(min_length=5,max_length=4000)

class AdjustmentIn(BaseModel):
    user_id:int
    effective_date:date
    kind:Literal['bonus','allowance','overtime_minutes','tax_withheld','insurance_withheld','other_withheld']
    amount:Decimal=Field(default=Decimal('0'),ge=0,decimal_places=2)
    minutes:int=Field(default=0,ge=0,le=100000)
    reason:str=Field(min_length=4,max_length=1000)
    @model_validator(mode='after')
    def valid(self):
        if self.kind=='overtime_minutes' and (self.minutes<=0 or self.amount!=0):raise ValueError('Overtime adjustment requires minutes only')
        if self.kind!='overtime_minutes' and (self.amount<=0 or self.minutes!=0):raise ValueError('Monetary adjustment requires amount only')
        return self

class PayrollRunIn(BaseModel):
    period_start:date
    period_end:date
    @model_validator(mode='after')
    def valid(self):
        if self.period_end<self.period_start or (self.period_end-self.period_start).days>62:raise ValueError('Period must be at most 63 days')
        return self

class PayrollPaymentIn(BaseModel):
    amount:Decimal=Field(gt=0,decimal_places=2)
    paid_on:date
    bank_account_id:int
    external_reference:str=Field(min_length=4,max_length=100)

class SegmentClockIn(BaseModel):
    work_date: date
    start_time: time
    end_time: time
    kind: Literal['work','paid_leave','unpaid_leave','mission','break']
    notes: str | None = Field(None,max_length=2000)

class SegmentClockCorrection(BaseModel):
    start_time: time
    end_time: time
    kind: Literal['work','paid_leave','unpaid_leave','mission','break']
    notes: str | None = Field(default=None,max_length=2000)
    reason: str = Field(min_length=8,max_length=1000)
    @model_validator(mode='after')
    def valid(self):
        if self.start_time==self.end_time:
            raise ValueError('Correction must have a positive nonzero interval')
        return self


class SegmentVoidReason(BaseModel):
    reason: str = Field(min_length=8, max_length=1000)
