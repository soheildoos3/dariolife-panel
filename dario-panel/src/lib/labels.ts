export const labels = {
  productStatus: { draft: 'پیش‌نویس', active: 'فعال', archived: 'بایگانی' },
  locationType: { zone: 'منطقه', aisle: 'راهرو', rack: 'رک', shelf: 'قفسه', bin: 'باکس' },
  qcStatus: { pending: 'در انتظار', passed: 'تأیید شده', failed: 'رد شده' },
  itemStatus: {
    pending_qc: 'در انتظار QC', in_stock: 'موجود', reserved: 'رزرو', sold: 'فروخته شده',
    returned: 'مرجوعی', damaged: 'آسیب‌دیده', lost: 'مفقود',
  },
  movementType: {
    in: 'ورود', out: 'خروج', transfer: 'انتقال', adjust: 'اصلاح', qc_pass: 'قبولی QC',
    qc_fail: 'رد QC', reserve: 'رزرو', release: 'آزادسازی',
  },
  reservationStatus: { active: 'فعال', released: 'آزاد شده', fulfilled: 'تکمیل شده' },
  transferStatus: { pending: 'در انتظار تأیید', in_transit: 'در حال انتقال', completed: 'تأیید و منتقل‌شده', cancelled: 'لغوشده' },
  outboundDisposition: { sale: 'فروش', damage: 'ضایعات / آسیب', loss: 'مفقودی', return: 'مرجوع به بیرون', other: 'سایر' },
  adjustmentType: { increase: 'افزایش', decrease: 'کاهش' },
  adjustmentReason: {
    cycle_count: 'انبارگردانی', damage: 'آسیب', loss: 'مفقودی', return: 'مرجوعی',
    correction: 'اصلاح', other: 'سایر',
  },
  cycleStatus: { draft: 'پیش‌نویس', in_progress: 'در حال شمارش', completed: 'تکمیل', cancelled: 'لغو' },
  cycleLineStatus: { pending: 'در انتظار', counted: 'شمارش شده', adjusted: 'اصلاح شده' },
  qcResult: { passed: 'تأیید', failed: 'رد' },
  severity: { minor: 'جزئی', major: 'عمده', critical: 'بحرانی' },
  labelType: { qc: 'کنترل کیفیت', warranty: 'گارانتی' },
  userRole: { admin: 'مدیر سیستم', manager: 'مدیر', warehouse: 'انباردار', qc: 'بازرس QC', staff: 'کارمند' },
  userStatus: { active: 'فعال', inactive: 'غیرفعال', suspended: 'تعلیق' },
} as const;
