import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { moneyFa, numberFa } from '../../lib/format';

export type ProductionCostComponent = {
  id?: string;
  name: string;
  quantity: number | string;
  unit: string;
  unit_price: number | string;
  total?: number | string;
};

export function newProductionCostComponent(): ProductionCostComponent {
  return { id: `cost-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, name: '', quantity: 1, unit: 'عدد', unit_price: 0 };
}

export function productionCostTotal(items: ProductionCostComponent[] | null | undefined) {
  return (items || []).reduce((sum, item) => {
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unit_price || 0);
    const line = Number.isFinite(quantity) && Number.isFinite(unitPrice) ? quantity * unitPrice : 0;
    return sum + Math.round(line * 100) / 100;
  }, 0);
}

export function productionCostPayload(items: ProductionCostComponent[]) {
  return items.flatMap((item) => {
    const name = item.name.trim();
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unit_price || 0);
    const unit = (item.unit || 'عدد').trim() || 'عدد';
    const untouched = !name && unitPrice === 0 && quantity === 1 && unit === 'عدد';
    if (untouched) return [];
    if (!name) throw new Error('برای هر ردیف هزینه، نام هزینه را وارد کنید.');
    if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new Error(`مقدار یا قیمت ردیف «${name}» معتبر نیست.`);
    }
    return [{ id: item.id, name, quantity, unit, unit_price: unitPrice }];
  });
}

export function ProductionCostBreakdownSummary({ items, total }: { items: ProductionCostComponent[] | null | undefined; total?: number | string | null }) {
  const rows = items || [];
  const calculated = total == null ? productionCostTotal(rows) : Number(total);
  return (
    <div className="space-y-2">
      {rows.length ? rows.map((item, index) => {
        const rawLineTotal = Number(item.total ?? (Number(item.quantity || 0) * Number(item.unit_price || 0)));
        const lineTotal = Math.round(rawLineTotal * 100) / 100;
        return (
          <div key={item.id || `${item.name}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--dario-surface-2)] px-3 py-2 text-xs">
            <span className="min-w-0 font-semibold text-[var(--dario-text-secondary)]">{item.name} <span className="font-normal text-[var(--dario-muted)]">· {numberFa(Number(item.quantity || 0))} {item.unit} × {moneyFa(item.unit_price)} / {item.unit}</span></span>
            <b className="shrink-0 tabular-nums text-[var(--dario-text)]">{moneyFa(lineTotal)}</b>
          </div>
        );
      }) : <p className="rounded-lg bg-[var(--dario-surface-2)] px-3 py-3 text-xs text-[var(--dario-muted)]">برای این هزینه هنوز ریزاقلامی تعریف نشده است.</p>}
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
          <p className="mt-1 text-[11px] leading-5 text-[var(--dario-muted)]">برای هر قلم، مقدار مصرف در یک محصول و قیمت هر واحد مصرف را وارد کنید.</p>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...items, newProductionCostComponent()])}>
          <Plus className="h-4 w-4" /> افزودن ردیف
        </Button>
      </div>

      {!items.length && (
        <div className="rounded-xl border border-dashed border-[var(--dario-border-strong)] bg-[var(--dario-surface-2)] p-4 text-center text-xs leading-6 text-[var(--dario-muted)]">
          هنوز ردیفی ثبت نشده است. برای شروع، مثلاً «پارچه»، «نخ» یا «بسته‌بندی» را اضافه کنید.
        </div>
      )}

      {items.map((item, index) => {
        const lineTotal = Math.round(Number(item.quantity || 0) * Number(item.unit_price || 0) * 100) / 100;
        return (
          <div key={item.id || index} className="rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] p-3">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-xs font-black text-[var(--dario-text-secondary)]">ردیف {numberFa(index + 1)}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => remove(index)} aria-label={`حذف ردیف ${index + 1}`}>
                <Trash2 className="h-4 w-4 text-rose-600" /> حذف
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label="نام هزینه" required>
                <Input value={item.name} onChange={(event) => update(index, { name: event.target.value })} placeholder="مثلاً پارچه" maxLength={100} />
              </Field>
              <Field label="مقدار مصرف در هر محصول">
                <Input type="number" min={0} step="0.0001" value={item.quantity} onChange={(event) => update(index, { quantity: event.target.value })} />
              </Field>
              <Field label="واحد مصرف">
                <Input value={item.unit} onChange={(event) => update(index, { unit: event.target.value })} placeholder="متر، گرم، عدد..." maxLength={30} />
              </Field>
              <Field label="قیمت هر واحد مصرف">
                <Input type="number" min={0} step="0.01" value={item.unit_price} onChange={(event) => update(index, { unit_price: event.target.value })} />
              </Field>
            </div>
            <div className="mt-3 flex items-center justify-between rounded-lg bg-[var(--dario-surface-2)] px-3 py-2 text-xs">
              <span className="text-[var(--dario-muted)]">هزینه این ردیف</span>
              <b className="tabular-nums text-[var(--dario-text)]">{moneyFa(lineTotal)}</b>
            </div>
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--dario-info-border)] bg-[var(--dario-brand-soft)] px-4 py-3">
        <span className="text-sm font-bold text-[var(--dario-text)]">هزینه نهایی تولید هر واحد</span>
        <b className="text-lg font-black tabular-nums text-[var(--dario-text)]">{moneyFa(productionCostTotal(items))}</b>
      </div>
    </div>
  );
}
