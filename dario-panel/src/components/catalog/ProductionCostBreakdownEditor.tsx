import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { moneyFa, numberFa } from '../../lib/format';

export type ProductionCostComponent = {
  id?: string;
  name: string;
  // The API keeps these legacy fields for backwards compatibility. The editor
  // always normalizes them to quantity=1 and unit="واحد".
  quantity: number | string;
  unit: string;
  unit_price: number | string;
  total?: number | string;
};

export function productionCostLineAmount(item: ProductionCostComponent): number {
  const legacyTotal = item.total == null ? null : Number(item.total);
  const legacyCalculated = Number(item.quantity || 0) * Number(item.unit_price || 0);
  const amount = legacyTotal != null && Number.isFinite(legacyTotal) ? legacyTotal : legacyCalculated;
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

/**
 * Convert historical quantity × unit-price rows into the new simple model:
 * one named cost with one final amount. No database migration is required.
 */
export function toEditableProductionCostItems(
  items: ProductionCostComponent[] | null | undefined,
): ProductionCostComponent[] {
  return (items || []).map((item) => ({
    id: item.id,
    name: item.name,
    quantity: 1,
    unit: 'واحد',
    unit_price: productionCostLineAmount(item),
  }));
}

export function newProductionCostComponent(): ProductionCostComponent {
  return {
    id: `cost-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    quantity: 1,
    unit: 'واحد',
    unit_price: 0,
  };
}

export function productionCostTotal(items: ProductionCostComponent[] | null | undefined) {
  return (items || []).reduce((sum, item) => sum + productionCostLineAmount(item), 0);
}

export function productionCostPayload(items: ProductionCostComponent[]) {
  return items.flatMap((item) => {
    const name = item.name.trim();
    const amount = productionCostLineAmount(item);
    const untouched = !name && amount === 0;
    if (untouched) return [];
    if (!name) throw new Error('برای هر ردیف، نام هزینه را وارد کنید.');
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`قیمت هزینه «${name}» معتبر نیست.`);
    }

    // Keep the current backend contract compatible while the UI works with
    // a single final amount per cost row.
    return [{
      id: item.id,
      name,
      quantity: 1,
      unit: 'واحد',
      unit_price: Math.round(amount * 100) / 100,
    }];
  });
}

export function ProductionCostBreakdownSummary({
  items,
  total,
}: {
  items: ProductionCostComponent[] | null | undefined;
  total?: number | string | null;
}) {
  const rows = items || [];
  const calculated = total == null
    ? rows.reduce((sum, item) => sum + productionCostLineAmount(item), 0)
    : Number(total);

  return (
    <div className="space-y-2">
      {rows.length ? rows.map((item, index) => (
        <div
          key={item.id || `${item.name}-${index}`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--dario-surface-2)] px-3 py-2 text-xs"
        >
          <span className="min-w-0 font-semibold text-[var(--dario-text-secondary)]">{item.name}</span>
          <b className="shrink-0 tabular-nums text-[var(--dario-text)]">
            {moneyFa(productionCostLineAmount(item))}
          </b>
        </div>
      )) : (
        <p className="rounded-lg bg-[var(--dario-surface-2)] px-3 py-3 text-xs text-[var(--dario-muted)]">
          برای این هزینه هنوز ردیفی تعریف نشده است.
        </p>
      )}
      <div className="flex items-center justify-between border-t border-[var(--dario-border)] pt-2 text-sm">
        <span className="font-bold text-[var(--dario-text-secondary)]">جمع هزینه تولید هر واحد</span>
        <b className="text-base font-black tabular-nums text-[var(--dario-text)]">{moneyFa(calculated)}</b>
      </div>
    </div>
  );
}

export function ProductionCostBreakdownEditor({
  items,
  onChange,
}: {
  items: ProductionCostComponent[];
  onChange: (items: ProductionCostComponent[]) => void;
}) {
  const update = (index: number, patch: Partial<ProductionCostComponent>) => {
    onChange(items.map((item, current) => current === index ? { ...item, ...patch } : item));
  };
  const remove = (index: number) => onChange(items.filter((_, current) => current !== index));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-black text-[var(--dario-text)]">ریز هزینه‌های تولید</p>
          <p className="mt-1 text-[11px] leading-5 text-[var(--dario-muted)]">
            برای هر هزینه فقط نام و قیمت نهایی آن را وارد کنید؛ جمع ردیف‌ها هزینه تولید هر واحد است.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => onChange([...items, newProductionCostComponent()])}
        >
          <Plus className="h-4 w-4" /> افزودن هزینه
        </Button>
      </div>

      {!items.length && (
        <div className="rounded-xl border border-dashed border-[var(--dario-border-strong)] bg-[var(--dario-surface-2)] p-4 text-center text-xs leading-6 text-[var(--dario-muted)]">
          هنوز هزینه‌ای ثبت نشده است. برای شروع، مثلاً «پارچه»، «نخ»، «دوخت» یا «بسته‌بندی» را اضافه کنید.
        </div>
      )}

      {items.map((item, index) => (
        <div key={item.id || index} className="rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-xs font-black text-[var(--dario-text-secondary)]">هزینه {numberFa(index + 1)}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => remove(index)}
              aria-label={`حذف هزینه ${index + 1}`}
            >
              <Trash2 className="h-4 w-4 text-rose-600" /> حذف
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="نام هزینه" required>
              <Input
                value={item.name}
                onChange={(event) => update(index, { name: event.target.value })}
                placeholder="مثلاً پارچه، نخ، دوخت، بسته‌بندی"
                maxLength={100}
                required
              />
            </Field>
            <Field label="قیمت هزینه" required>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={item.unit_price}
                required
                onChange={(event) => update(index, {
                  quantity: 1,
                  unit: 'واحد',
                  total: undefined,
                  unit_price: event.target.value,
                })}
                placeholder="مبلغ هزینه برای یک محصول"
              />
            </Field>
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--dario-info-border)] bg-[var(--dario-brand-soft)] px-4 py-3">
        <span className="text-sm font-bold text-[var(--dario-text)]">هزینه نهایی تولید هر واحد</span>
        <b className="text-lg font-black tabular-nums text-[var(--dario-text)]">{moneyFa(productionCostTotal(items))}</b>
      </div>
    </div>
  );
}
