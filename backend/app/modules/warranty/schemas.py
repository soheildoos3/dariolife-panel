from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

WarrantyStatus = Literal["inactive", "grace", "active", "expired", "void", "returned", "not_applicable"]
WarrantyType = Literal["store", "company", "none"]


def _validate_url(value: str | None, field_name: str, *, allow_template: bool = False):
    if value is None:
        return value
    value = value.strip().rstrip("/") if not allow_template else value.strip()
    if not value:
        return None
    if not value.startswith(("http://", "https://")):
        raise ValueError(f"{field_name} must start with http:// or https://")
    return value


class SettingCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=8, max_length=500)
    qr_base_url: str | None = Field(default=None, max_length=500)
    qr_destination_template: str | None = Field(default=None, max_length=1000)
    grace_period_months: int = Field(default=6, ge=0, le=36)
    is_default: bool = False

    @field_validator("base_url")
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        return _validate_url(value, "base_url")

    @field_validator("qr_base_url")
    @classmethod
    def validate_qr_base_url(cls, value: str | None):
        return _validate_url(value, "qr_base_url")

    @field_validator("qr_destination_template")
    @classmethod
    def validate_destination(cls, value: str | None):
        return _validate_url(value, "qr_destination_template", allow_template=True)


class SettingUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    base_url: str | None = Field(default=None, min_length=8, max_length=500)
    qr_base_url: str | None = Field(default=None, max_length=500)
    qr_destination_template: str | None = Field(default=None, max_length=1000)
    grace_period_months: int | None = Field(default=None, ge=0, le=36)
    is_default: bool | None = None

    @field_validator("base_url")
    @classmethod
    def validate_base_url(cls, value: str | None):
        return _validate_url(value, "base_url")

    @field_validator("qr_base_url")
    @classmethod
    def validate_qr_base_url(cls, value: str | None):
        return _validate_url(value, "qr_base_url")

    @field_validator("qr_destination_template")
    @classmethod
    def validate_destination(cls, value: str | None):
        return _validate_url(value, "qr_destination_template", allow_template=True)


class SettingRead(SettingCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    created_at: datetime


class WarrantyCreate(BaseModel):
    item_id: int
    warranty_type: WarrantyType | None = None
    warranty_months: int | None = Field(default=None, ge=1, le=120)
    warranty_provider: str | None = Field(default=None, max_length=150)
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=20)
    notes: str | None = None

    @model_validator(mode="after")
    def validate_warranty_type(self):
        provider = (self.warranty_provider or "").strip()
        if self.warranty_type is None:
            if provider or self.warranty_months is not None:
                raise ValueError("برای استفاده از پیش‌فرض کاتالوگ، اطلاعات گارانتی را خالی بگذارید")
            return self
        if self.warranty_type == "company" and not provider:
            raise ValueError("برای گارانتی شرکتی، نام شرکت الزامی است")
        if self.warranty_type != "company" and provider:
            raise ValueError("نام شرکت فقط برای گارانتی شرکتی قابل ثبت است")
        if self.warranty_type == "none" and self.warranty_months is not None:
            raise ValueError("برای کالای بدون گارانتی، مدت وارد نمی‌شود")
        self.warranty_provider = provider or None
        return self


class WarrantyUpdate(BaseModel):
    status: WarrantyStatus | None = None
    warranty_type: WarrantyType | None = None
    warranty_provider: str | None = Field(default=None, max_length=150)
    warranty_months: int | None = Field(default=None, ge=1, le=120)
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=20)
    activated_at: datetime | None = None
    expires_at: datetime | None = None
    qr_redirect_url: str | None = Field(default=None, max_length=1000)
    notes: str | None = None

    @field_validator("qr_redirect_url")
    @classmethod
    def validate_qr_redirect_url(cls, value: str | None):
        return _validate_url(value, "qr_redirect_url")

    @model_validator(mode="after")
    def validate_warranty_type(self):
        if self.warranty_type == "company" and not (self.warranty_provider or "").strip():
            # Existing provider may be retained by the update handler, so only
            # enforce presence when a provider field was explicitly supplied.
            if "warranty_provider" in self.model_fields_set:
                raise ValueError("برای گارانتی شرکتی، نام شرکت الزامی است")
        if self.warranty_type != "company" and self.warranty_provider:
            raise ValueError("نام شرکت فقط برای گارانتی شرکتی قابل ثبت است")
        return self

    @model_validator(mode="after")
    def validate_dates(self):
        if self.activated_at and self.expires_at and self.expires_at <= self.activated_at:
            raise ValueError("expires_at must be after activated_at")
        return self


class WarrantyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    item_id: int
    serial: str
    status: str
    warranty_type: WarrantyType
    warranty_provider: str | None
    warranty_months: int
    customer_name: str | None
    customer_phone: str | None
    outbound_at: datetime | None
    auto_activate_at: datetime | None
    activated_at: datetime | None
    expires_at: datetime | None
    activation_source: str | None
    qr_redirect_url: str | None
    notes: str | None
    created_at: datetime


class PublicWarrantyRead(BaseModel):
    serial: str
    status: str
    product_name: str
    product_description: str | None = None
    product_sku: str | None = None
    variant_sku: str | None = None
    variant_attributes: list[dict[str, str]] = Field(default_factory=list)
    images: list[str] = Field(default_factory=list)
    warranty_type: WarrantyType
    warranty_provider: str | None = None
    warranty_months: int
    outbound_at: datetime | None
    auto_activate_at: datetime | None
    activated_at: datetime | None
    expires_at: datetime | None
    activation_source: str | None
    can_activate: bool


class PublicWarrantyActivate(BaseModel):
    activation_code: str = Field(min_length=16, max_length=24)
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=20)
