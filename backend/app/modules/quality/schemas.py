from __future__ import annotations
from datetime import datetime
from typing import Any
from pydantic import BaseModel, ConfigDict, Field, model_validator
from app.modules.quality.constants import DefectSeverity, LabelType, QCRecordResult

class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

class QCRecordCreate(BaseModel):
    item_id: int
    result: QCRecordResult
    checked_by: int | None = None
    defect_type: str | None = Field(default=None, max_length=100)
    defect_severity: DefectSeverity | None = None
    failure_action: str | None = Field(default=None, pattern="^(rework|scrap)$")
    waste_class: str | None = Field(default=None, pattern="^(normal|abnormal)$")
    notes: str | None = None
    photos: list[dict[str, Any]] | list[str] | None = None
    event_at: datetime | None = None

    @model_validator(mode='after')
    def validate_failed_qc(self) -> 'QCRecordCreate':
        if self.result == QCRecordResult.PASSED:
            if self.defect_type or self.defect_severity or self.failure_action or self.waste_class:
                raise ValueError('Passed QC cannot contain defect/failure fields')
        else:
            if self.failure_action is None:
                self.failure_action = 'rework'
            if self.failure_action == 'scrap' and self.waste_class is None:
                raise ValueError('Scrapped QC failures require waste_class')
            if self.failure_action == 'rework':
                self.waste_class = None
        return self


class QCBatchCreate(BaseModel):
    variant_id: int
    quantity: int = Field(ge=1, le=200)
    failed_quantity: int = Field(default=0, ge=0, le=200)
    checked_by: int | None = None
    defect_type: str | None = Field(default=None, max_length=100)
    defect_severity: DefectSeverity | None = None
    failure_action: str | None = Field(default=None, pattern="^(rework|scrap)$")
    waste_class: str | None = Field(default=None, pattern="^(normal|abnormal)$")
    notes: str | None = None
    event_at: datetime | None = None

    @model_validator(mode="after")
    def validate_batch(self) -> "QCBatchCreate":
        if self.failed_quantity > self.quantity:
            raise ValueError("failed_quantity cannot be greater than quantity")
        if self.failed_quantity == 0:
            self.defect_type = None
            self.defect_severity = None
            self.failure_action = None
            self.waste_class = None
        else:
            if self.failure_action is None:
                self.failure_action = "rework"
            if self.failure_action == "scrap" and self.waste_class is None:
                raise ValueError("Scrapped QC failures require waste_class")
            if self.failure_action == "rework":
                self.waste_class = None
        return self


class QCBatchRead(BaseModel):
    item_ids: list[int]
    passed_item_ids: list[int]
    failed_item_ids: list[int]
    count: int
    passed_count: int
    failed_count: int


class QCPendingGroupRead(BaseModel):
    variant_id: int
    product_id: int
    product_name: str
    variant_name: str
    sku: str | None = None
    pending_count: int

class QCRecordRead(ORMModel):
    id: int
    item_id: int
    result: QCRecordResult
    checked_by: int | None = None
    checked_at: datetime
    defect_type: str | None
    defect_severity: DefectSeverity | None
    failure_action: str | None
    waste_class: str | None
    notes: str | None
    photos: list[dict[str, Any]] | list[str] | None
    created_at: datetime

class LabelCreate(BaseModel):
    item_id: int
    label_type: LabelType
    printed_by: int | None = None

class LabelRead(ORMModel):
    id: int
    item_id: int
    label_type: LabelType
    printed_by: int | None = None
    printed_at: datetime


class LabelBatchCreate(BaseModel):
    variant_id: int
    label_type: LabelType
    limit: int = Field(default=100, ge=1, le=200)


class LabelSelectedBatchCreate(BaseModel):
    item_ids: list[int] = Field(min_length=1, max_length=200)
    label_type: LabelType = LabelType.WARRANTY


class LabelBatchRead(BaseModel):
    item_ids: list[int]
    count: int
