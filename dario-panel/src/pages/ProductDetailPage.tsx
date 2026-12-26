import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ImagePlus,
  Images,
  Package,
  PackagePlus,
  Warehouse,
  RefreshCw,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Tags,
  Trash2,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { adminApi } from '../api/admin';
import { catalogApi } from '../api/catalog';
import { inventoryApi } from '../api/inventory';
import type { AttributeDefinition, ProductVariant } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useToast } from '../components/feedback/ToastProvider';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Switch } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { mediaUrl, moneyFa } from '../lib/format';
import { ProductionCostBreakdownEditor, productionCostPayload, type ProductionCostComponent } from '../components/catalog/ProductionCostBreakdownEditor';

type PriceForm = {
  channel_id: number;
  list_price: number;
  discount_type: '' | 'percent' | 'fixed';
  discount_value: number;
  starts_at: string;
  ends_at: string;
  is_active: boolean;
};

const emptyPriceForm = (price = 0): PriceForm => ({
  channel_id: 0,
  list_price: price,
  discount_type: '',
  discount_value: 0,
  starts_at: '',
  ends_at: '',
  is_active: true,
});

function variantTitle(variant: ProductVariant) {
  return variant.resolved_attributes.map((item) => `${item.attribute_name}: ${item.value}`).join(' · ') || 'تنوع پایه';
}

function variantShortTitle(variant: ProductVariant) {
  return variant.resolved_attributes.map((item) => item.value).join(' / ') || variant.sku || 'تنوع پایه';
}

type AttributeSelectionMap = Record<number, number[]>;

function toAttributeSelections(selection: AttributeSelectionMap) {
  return Object.entries(selection)
    .filter(([, ids]) => ids.length > 0)
    .map(([attribute_id, value_ids], index) => ({
      attribute_id: Number(attribute_id),
      value_ids: [...value_ids].sort((a, b) => a - b),
      sort_order: index,
    }))
    .sort((a, b) => a.attribute_id - b.attribute_id);
}

function attributeSelectionSignature(rows: { attribute_id: number; value_ids: number[] }[]) {
  return JSON.stringify(rows
    .map((row) => ({ attribute_id: row.attribute_id, value_ids: [...row.value_ids].sort((a, b) => a - b) }))
    .sort((a, b) => a.attribute_id - b.attribute_id));
}

export function ProductDetailPage() {
  const { id } = useParams();
  const productId = Number(id);
  const nav = useNavigate();
  const toast = useToast();
  const client = useQueryClient();
  const { can } = useAuth();

  const manage = can('catalog.manage');
  const inventoryView = can('inventory.view');
  const warehouseView = can('warehouse.view');
  const pricingView = can('pricing.view');
  const pricingManage = pricingView && can('pricing.manage');

  const q = useQuery({
    queryKey: ['catalog', 'product', productId],
    queryFn: () => catalogApi.product(productId),
    enabled: Number.isFinite(productId),
  });
  const attrs = useQuery({ queryKey: ['catalog', 'attributes'], queryFn: catalogApi.attributes, enabled: manage });
  const channels = useQuery({ queryKey: ['channels'], queryFn: adminApi.channels, enabled: pricingView });
  const prices = useQuery({ queryKey: ['channel-prices'], queryFn: () => adminApi.prices(), enabled: pricingView });
  const stockSummary = useQuery({
    queryKey: ['inventory', 'product-stock-summary', productId],
    queryFn: () => inventoryApi.productStockSummary(productId),
    enabled: Number.isSafeInteger(productId) && productId > 0 && inventoryView && warehouseView,
    staleTime: 15_000,
  });

  const [variantFilter, setVariantFilter] = useState<number | null>(null);
  const [selectedImage, setSelectedImage] = useState<number | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [editVariant, setEditVariant] = useState<ProductVariant | null>(null);
  const [baseCostOpen, setBaseCostOpen] = useState(false);
  const [baseCostItems, setBaseCostItems] = useState<ProductionCostComponent[]>([]);
  const [priceVariant, setPriceVariant] = useState<ProductVariant | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mediaSourceMode, setMediaSourceMode] = useState<'upload' | 'url'>('upload');
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [priceForm, setPriceForm] = useState<PriceForm>(emptyPriceForm());
  const [mediaVariant, setMediaVariant] = useState<number | null>(null);
  const [primary, setPrimary] = useState(false);
  const [defaultPrice, setDefaultPrice] = useState(0);
  const [selection, setSelection] = useState<Record<number, number[]>>({});
  const [manualVariantValues, setManualVariantValues] = useState<Record<number, number | ''>>({});
  const [manualVariantSku, setManualVariantSku] = useState('');
  const [showAutoBuild, setShowAutoBuild] = useState(false);

  const p = q.data;
  const selectionPayload = useMemo(() => toAttributeSelections(selection), [selection]);
  const savedSelectionPayload = useMemo(
    () => (p?.attribute_config || []).map((row) => ({
      attribute_id: row.attribute.id,
      value_ids: row.values.map((value) => value.id),
    })),
    [p?.attribute_config],
  );
  const configIsDirty = attributeSelectionSignature(selectionPayload) !== attributeSelectionSignature(savedSelectionPayload);
  const variantAxes = useMemo(
    () => (attrs.data || []).filter((attribute) => attribute.is_variant_axis && (selection[attribute.id] || []).length > 0),
    [attrs.data, selection],
  );
  const selectedManualValueIds = variantAxes.map((attribute) => manualVariantValues[attribute.id]);
  const manualSelectionComplete = variantAxes.length > 0 && selectedManualValueIds.every((valueId) => typeof valueId === 'number');
  const selectedManualKey = manualSelectionComplete
    ? [...(selectedManualValueIds as number[])].sort((a, b) => a - b).join('|')
    : '';
  const manualCombinationExists = !!selectedManualKey && (p?.variants || []).some((variant) =>
    variant.resolved_attributes
      .filter((item) => variantAxes.some((axis) => axis.id === item.attribute_id))
      .map((item) => item.value_id)
      .sort((a, b) => a - b)
      .join('|') === selectedManualKey,
  );
  const manualCombinationLabel = variantAxes
    .map((attribute) => {
      const selectedId = manualVariantValues[attribute.id];
      const selectedValue = attribute.values.find((value) => value.id === selectedId);
      return selectedValue ? `${attribute.name}: ${selectedValue.value}` : null;
    })
    .filter(Boolean)
    .join('  ·  ');

  const gallery = useMemo(() => {
    if (!p) return [];
    const filtered = p.media.filter((media) => media.variant_id === variantFilter || media.variant_id === null);
    return filtered.length ? filtered : p.media;
  }, [p, variantFilter]);

  const activeImage = gallery.find((media) => media.id === selectedImage) || gallery.find((media) => media.is_primary) || gallery[0];

  function move(step: number) {
    if (!activeImage || gallery.length < 2) return;
    const index = gallery.findIndex((item) => item.id === activeImage.id);
    setSelectedImage(gallery[(index + step + gallery.length) % gallery.length].id);
  }

  function chooseVariant(variantId: number | null) {
    setVariantFilter(variantId);
    setSelectedImage(null);
  }

  function openConfig() {
    if (!p) return;
    const next: Record<number, number[]> = {};
    for (const row of p.attribute_config) next[row.attribute.id] = row.values.map((value) => value.id);
    setSelection(next);
    setManualVariantValues({});
    setManualVariantSku('');
    setShowAutoBuild(false);
    setConfigOpen(true);
  }

  function openPrice(variant: ProductVariant) {
    setPriceVariant(variant);
    setPriceForm(emptyPriceForm(Number(variant.sale_price)));
  }

  function openBaseCostEditor() {
    if (!p) return;
    setBaseCostItems((p.production_cost_items || []).map((item) => ({ ...item })));
    setBaseCostOpen(true);
  }

  function openVariantEditor(variant: ProductVariant) {
    setEditVariant({
      ...variant,
      production_cost_items: variant.production_cost_items == null
        ? null
        : variant.production_cost_items.map((item) => ({ ...item })),
    });
  }

  const saveBaseCost = useMutation({
    mutationFn: () => catalogApi.updateProduct(productId, { production_cost_items: productionCostPayload(baseCostItems) }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['catalog', 'product', productId] }),
        client.invalidateQueries({ queryKey: ['catalog', 'products'] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variant-lookup'] }),
        client.invalidateQueries({ queryKey: ['catalog', 'product-lookup'] }),
      ]);
      toast.success('هزینه اصلی تولید محصول ذخیره شد');
      setBaseCostOpen(false);
    },
    onError: (error) => toast.error('ذخیره هزینه اصلی ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const saveConfig = useMutation({
    mutationFn: () => catalogApi.setProductAttributes(productId, { selections: selectionPayload }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['catalog', 'product', productId] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variants'] }),
      ]);
      toast.success('مقادیر مجاز ویژگی‌ها ذخیره شد');
    },
    onError: (error) => toast.error('ذخیره ویژگی‌ها ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const generate = useMutation({
    mutationFn: () => catalogApi.generateVariants(productId, defaultPrice),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['catalog', 'product', productId] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variants'] }),
      ]);
      toast.success('ترکیب‌های تنوع ساخته شدند');
    },
    onError: (error) => toast.error('ساخت تنوع ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const createManualVariant = useMutation({
    mutationFn: async () => {
      if (!variantAxes.length) throw new Error('ابتدا ویژگی‌های تنوع‌ساز و مقادیر مجاز آن‌ها را انتخاب کنید');
      if (!manualSelectionComplete) throw new Error('از هر ویژگی تنوع‌ساز دقیقاً یک مقدار انتخاب کنید');
      if (manualCombinationExists) throw new Error('این ترکیب قبلاً برای محصول ساخته شده است');

      // Avoid rewriting product attributes on every click. Save only when changed.
      if (configIsDirty) {
        await catalogApi.setProductAttributes(productId, { selections: selectionPayload });
      }

      return catalogApi.createVariant({
        product_id: productId,
        sku: manualVariantSku.trim() || null,
        attribute_value_ids: selectedManualValueIds as number[],
        sale_price: defaultPrice,
        is_active: true,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['catalog', 'product', productId] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variants'] }),
      ]);
      toast.success('تنوع با موفقیت ساخته شد. حالا می‌توانی ترکیب بعدی را انتخاب کنی.');
      setManualVariantValues({});
      setManualVariantSku('');
    },
    onError: (error) => toast.error('ساخت تنوع ناموفق بود', error instanceof Error ? error.message : 'خطای نامشخص در سرور'),
  });

  const saveMedia = useMutation({
    mutationFn: () => {
      if (mediaSourceMode === 'url') {
        const value = mediaUrlInput.trim();
        if (!/^https?:\/\//i.test(value)) throw new Error('آدرس تصویر باید با http:// یا https:// شروع شود.');
        return catalogApi.createMediaFromUrl({ product_id: productId, variant_id: mediaVariant, url: value, is_primary: primary });
      }
      if (!file) throw new Error('تصویر را انتخاب کنید');
      return catalogApi.uploadMedia({ product_id: productId, variant_id: mediaVariant, file, is_primary: primary });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['catalog', 'product', productId] });
      toast.success(mediaSourceMode === 'url' ? 'آدرس تصویر ثبت شد' : 'تصویر آپلود شد');
      setMediaOpen(false);
      setFile(null);
      setMediaUrlInput('');
      setPrimary(false);
    },
    onError: (error) => toast.error('ثبت تصویر ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const removeMedia = useMutation({
    mutationFn: (mediaId: number) => catalogApi.deleteMedia(mediaId),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['catalog', 'product', productId] });
      toast.success('تصویر حذف شد');
    },
    onError: (error) => toast.error('حذف تصویر ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const updateVariant = useMutation({
    mutationFn: () =>
      editVariant
        ? catalogApi.updateVariant(editVariant.id, {
            sku: editVariant.sku,
            sale_price: Number(editVariant.sale_price),
            production_cost_items: editVariant.production_cost_items == null ? null : productionCostPayload(editVariant.production_cost_items),
            is_active: editVariant.is_active,
            attribute_value_ids: editVariant.resolved_attributes.map((item) => item.value_id),
          })
        : Promise.reject(),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['catalog', 'product', productId] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variants'] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variant-lookup'] }),
        client.invalidateQueries({ queryKey: ['catalog', 'product-lookup'] }),
      ]);
      toast.success('تنوع ویرایش شد');
      setEditVariant(null);
    },
    onError: (error) => toast.error('ویرایش تنوع ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const removeVariant = useMutation({
    mutationFn: (variantId: number) => catalogApi.deleteVariant(variantId),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['catalog', 'product', productId] }),
        client.invalidateQueries({ queryKey: ['catalog', 'variants'] }),
        client.invalidateQueries({ queryKey: ['channel-prices'] }),
      ]);
      toast.success('تنوع حذف یا در صورت داشتن سابقه غیرفعال شد');
    },
    onError: (error) => toast.error('حذف تنوع ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  const savePrice = useMutation({
    mutationFn: async () => {
      if (!priceVariant || !priceForm.channel_id) throw new Error('پلتفرم را انتخاب کنید');
      const existing = prices.data?.find(
        (price) => price.variant_id === priceVariant.id && price.channel_id === priceForm.channel_id,
      );
      const payload = {
        list_price: priceForm.list_price,
        discount_type: priceForm.discount_type || null,
        discount_value: priceForm.discount_value,
        starts_at: priceForm.starts_at ? new Date(priceForm.starts_at).toISOString() : null,
        ends_at: priceForm.ends_at ? new Date(priceForm.ends_at).toISOString() : null,
        is_active: priceForm.is_active,
      };
      return existing
        ? adminApi.updatePrice(existing.id, payload)
        : adminApi.createPrice({ ...payload, variant_id: priceVariant.id, channel_id: priceForm.channel_id });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['channel-prices'] });
      toast.success('قیمت پلتفرم ذخیره شد');
    },
    onError: (error) => toast.error('ذخیره قیمت ناموفق بود', error instanceof Error ? error.message : undefined),
  });

  if (q.isLoading) return <LoadingState />;
  if (q.isError || !p) return <ErrorState error={q.error} />;

  const skuText = p.sku || 'بدون SKU';
  const visibleVariants = p.product_type==='variable' ? p.variants : [];
  const defaultVariant = p.variants.find(v=>v.is_default);

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <PageHeader
        title={p.name}
        description={`${skuText} · ${p.product_type==='simple'?'محصول ساده':'محصول متغیر'} · ${p.category?.path || 'بدون دسته'}`}
        action={
          <>
            {manage && (
              <>
                {p.product_type==='variable'&&<Button className="max-sm:min-w-[calc(50%-0.25rem)]" variant="secondary" onClick={openConfig}>
                  <Save className="h-4 w-4" />
                  ویژگی‌ها و تنوع‌ها
                </Button>}
                <Button className="max-sm:min-w-[calc(50%-0.25rem)]" onClick={() => setMediaOpen(true)}>
                  <ImagePlus className="h-4 w-4" />
                  افزودن تصویر
                </Button>
              </>
            )}
            <Button className="max-sm:w-full" variant="secondary" onClick={() => nav('/catalog')}>
              <ArrowRight className="h-4 w-4" />
              بازگشت به کاتالوگ
            </Button>
          </>
        }
      />

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] xl:grid-cols-[430px_minmax(0,1fr)] xl:gap-6">
        <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          <Card>
            <div className="relative isolate overflow-hidden bg-slate-50">
              {activeImage ? (
                <img
                  src={mediaUrl(activeImage.url)}
                  className="aspect-square w-full bg-white object-contain"
                  alt={p.name}
                />
              ) : (
                <div className="grid aspect-square place-items-center bg-[var(--dario-surface-2)] text-slate-400">
                  <div className="text-center">
                    <Images className="mx-auto h-14 w-14 sm:h-16 sm:w-16" />
                    <p className="mt-3 text-sm font-bold">تصویری ثبت نشده است</p>
                  </div>
                </div>
              )}

              {gallery.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => move(-1)}
                    className="absolute right-2 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/80 bg-white/90 text-slate-700 shadow-lg backdrop-blur transition hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-100 sm:right-3 sm:h-11 sm:w-11"
                    aria-label="تصویر قبلی"
                  >
                    <ArrowRight className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(1)}
                    className="absolute left-2 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/80 bg-white/90 text-slate-700 shadow-lg backdrop-blur transition hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-100 sm:left-3 sm:h-11 sm:w-11"
                    aria-label="تصویر بعدی"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                </>
              )}

              {activeImage && gallery.length > 1 && (
                <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/70 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur">
                  {gallery.findIndex((item) => item.id === activeImage.id) + 1} / {gallery.length}
                </span>
              )}
            </div>

            <div className="space-y-3 p-3 sm:p-4">
              <div className="panel-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                <button
                  type="button"
                  onClick={() => chooseVariant(null)}
                  className={`min-h-10 shrink-0 rounded-xl border px-3 py-2 text-xs font-black transition ${
                    variantFilter === null
                      ? 'border-slate-950 bg-slate-950 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  همه تصاویر
                </button>
                {visibleVariants.map((variant) => (
                  <button
                    type="button"
                    key={variant.id}
                    onClick={() => chooseVariant(variant.id)}
                    className={`min-h-10 shrink-0 rounded-xl border px-3 py-2 text-xs font-black transition ${
                      variantFilter === variant.id
                        ? 'border-slate-950 bg-slate-950 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {variantShortTitle(variant)}
                  </button>
                ))}
              </div>

              {gallery.length > 0 && (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-4 xl:grid-cols-5">
                  {gallery.map((media) => (
                    <button
                      type="button"
                      key={media.id}
                      onClick={() => setSelectedImage(media.id)}
                      className={`group relative overflow-hidden rounded-xl border-2 bg-slate-50 transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-100 ${
                        activeImage?.id === media.id
                          ? 'border-sky-500 shadow-sm shadow-sky-100'
                          : 'border-transparent hover:border-slate-200'
                      }`}
                    >
                      <img src={mediaUrl(media.url)} className="aspect-square w-full object-cover" alt="" />
                      <span className="absolute bottom-1 right-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[9px] font-bold text-white sm:text-[10px]">
                        {media.variant_id ? 'تنوع' : 'عمومی'}
                      </span>
                      {manage && (
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (confirm('این تصویر حذف شود؟')) removeMedia.mutate(media.id);
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter' && event.key !== ' ') return;
                            event.preventDefault();
                            event.stopPropagation();
                            if (confirm('این تصویر حذف شود؟')) removeMedia.mutate(media.id);
                          }}
                          className="absolute left-1 top-1 grid h-7 w-7 place-items-center rounded-lg bg-white/95 text-rose-600 opacity-100 shadow-sm transition sm:opacity-0 sm:group-hover:opacity-100"
                          aria-label="حذف تصویر"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-4 sm:space-y-5">
          <Card className="p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600">
                <Package className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="font-black text-slate-950">اطلاعات محصول</h2>
                <p className="mt-0.5 text-xs text-slate-500">مشخصات و توضیحات ثبت‌شده برای این محصول</p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="min-w-0 rounded-xl bg-slate-50 p-3">
                <span className="block text-[11px] font-bold text-slate-400">وضعیت</span>
                <b className="mt-1 block truncate text-sm text-slate-800">{p.status === 'active' ? 'فعال' : p.status === 'draft' ? 'پیش‌نویس' : 'آرشیو'}</b>
              </div>
              <div className="min-w-0 rounded-xl bg-slate-50 p-3">
                <span className="block text-[11px] font-bold text-slate-400">تعداد تنوع</span>
                <b className="mt-1 block text-sm text-slate-800">{visibleVariants.length.toLocaleString('fa-IR')}</b>
              </div>
              <div className="min-w-0 rounded-xl bg-slate-50 p-3">
                <span className="block text-[11px] font-bold text-slate-400">گارانتی</span>
                <b className="mt-1 block text-sm text-slate-800">{p.warranty_months ? `${p.warranty_months.toLocaleString('fa-IR')} ماه` : 'ندارد'}</b>
              </div>
              <div className="min-w-0 rounded-xl bg-slate-50 p-3">
                <span className="block text-[11px] font-bold text-slate-400">SKU محصول</span>
                <b className="mt-1 block truncate text-sm text-slate-800" dir="ltr">{p.sku || '—'}</b>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-slate-100 bg-white p-3 sm:p-4">
              <p className="break-words whitespace-pre-line text-sm leading-7 text-slate-600 sm:text-[15px] sm:leading-8">
                {p.description || 'توضیحی ثبت نشده است.'}
              </p>
            </div>

            {p.attribute_config.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {p.attribute_config.map((attribute) => (
                  <span key={attribute.id} className="max-w-full rounded-xl bg-slate-100 px-3 py-2 text-xs leading-5 text-slate-700">
                    <b>{attribute.attribute.name}:</b>{' '}
                    <span className="break-words">{attribute.values.map((value) => value.value).join('، ') || 'بدون مقدار'}</span>
                  </span>
                ))}
              </div>
            )}
          </Card>

          {inventoryView && warehouseView && (
            <Card className="overflow-hidden">
              <CardHeader
                title="موجودی محصول در انبارها"
                description="جمع موجودی تأییدشده تمام تنوع‌های این محصول، به تفکیک انبار؛ بدون نمایش قفسه و محل نگهداری."
                action={<Button size="sm" variant="secondary" onClick={() => stockSummary.refetch()} loading={stockSummary.isFetching}><RefreshCw className="h-4 w-4" />به‌روزرسانی</Button>}
              />
              {stockSummary.isLoading ? (
                <div className="p-4"><LoadingState label="در حال محاسبه موجودی همه انبارها…" /></div>
              ) : stockSummary.isError ? (
                <div className="p-4"><ErrorState error={stockSummary.error} onRetry={() => stockSummary.refetch()} /></div>
              ) : stockSummary.data ? (
                <div className="space-y-4 p-4 sm:p-5">
                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    <div className="min-w-0 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-3">
                      <span className="block text-[10px] font-semibold text-[var(--dario-muted)] sm:text-xs">موجودی کل</span>
                      <b className="mt-1 block text-xl font-bold tabular-nums text-[var(--dario-text)] sm:text-2xl">{stockSummary.data.total_quantity.toLocaleString('fa-IR')}</b>
                    </div>
                    <div className="min-w-0 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-3">
                      <span className="block text-[10px] font-semibold text-[var(--dario-muted)] sm:text-xs">رزروشده</span>
                      <b className="mt-1 block text-xl font-bold tabular-nums text-amber-700 sm:text-2xl">{stockSummary.data.total_reserved.toLocaleString('fa-IR')}</b>
                    </div>
                    <div className="min-w-0 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-3">
                      <span className="block text-[10px] font-semibold text-[var(--dario-muted)] sm:text-xs">موجودی آزاد</span>
                      <b className="mt-1 block text-xl font-bold tabular-nums text-emerald-700 sm:text-2xl">{stockSummary.data.total_available.toLocaleString('fa-IR')}</b>
                    </div>
                  </div>

                  {stockSummary.data.warehouses.length === 0 ? (
                    <EmptyState title="انبار فعالی ثبت نشده است" description="پس از تعریف انبار و ثبت موجودی، تفکیک موجودی این محصول در این بخش نمایش داده می‌شود." />
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[var(--dario-border)]">
                      <table className="w-full min-w-[520px] text-sm">
                        <thead className="bg-[var(--dario-surface-2)] text-xs text-[var(--dario-text-secondary)]">
                          <tr>
                            <th className="p-3 text-right font-semibold">انبار</th>
                            <th className="p-3 text-center font-semibold">موجودی کل</th>
                            <th className="p-3 text-center font-semibold">رزروشده</th>
                            <th className="p-3 text-center font-semibold">موجودی آزاد</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stockSummary.data.warehouses.map((warehouse) => (
                            <tr key={warehouse.warehouse_id} className="border-t border-[var(--dario-divider)]">
                              <td className="p-3">
                                <div className="flex items-center gap-2">
                                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--dario-surface-2)] text-[var(--dario-text-secondary)]"><Warehouse className="h-4 w-4" /></span>
                                  <span className="min-w-0"><b className="block truncate text-[var(--dario-text)]">{warehouse.warehouse_name}</b><span className="mt-0.5 block text-[10px] text-[var(--dario-muted)]" dir="ltr">{warehouse.warehouse_code}{!warehouse.is_active ? ' · غیرفعال' : ''}</span></span>
                                </div>
                              </td>
                              <td className="p-3 text-center font-semibold tabular-nums">{warehouse.quantity.toLocaleString('fa-IR')}</td>
                              <td className="p-3 text-center tabular-nums text-amber-700">{warehouse.reserved.toLocaleString('fa-IR')}</td>
                              <td className="p-3 text-center font-bold tabular-nums text-emerald-700">{warehouse.available_quantity.toLocaleString('fa-IR')}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t-2 border-[var(--dario-border)] bg-[var(--dario-surface-2)] font-bold">
                          <tr>
                            <td className="p-3">جمع کل</td>
                            <td className="p-3 text-center tabular-nums">{stockSummary.data.total_quantity.toLocaleString('fa-IR')}</td>
                            <td className="p-3 text-center tabular-nums text-amber-700">{stockSummary.data.total_reserved.toLocaleString('fa-IR')}</td>
                            <td className="p-3 text-center tabular-nums text-emerald-700">{stockSummary.data.total_available.toLocaleString('fa-IR')}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              ) : null}
            </Card>
          )}

          <Card className="p-4 sm:p-5">
            <CardHeader
              title="هزینه تولید محصول"
              description="ریز هزینه‌های هر واحد را به‌صورت ردیفی تعریف کنید؛ جمع ردیف‌ها هزینه اصلی تولید را می‌سازد."
              action={manage ? <Button size="sm" variant="secondary" onClick={openBaseCostEditor}><Pencil className="h-4 w-4" />تعریف ریز هزینه‌ها</Button> : undefined}
            />
            <div className="rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div><span className="text-xs font-bold text-[var(--dario-text-secondary)]">هزینه اصلی تولید هر واحد</span><p className="mt-1 text-xl font-black text-[var(--dario-text)]">{moneyFa(p.production_cost || 0)}</p></div>
                <span className="rounded-lg bg-[var(--dario-brand-soft)] px-3 py-2 text-xs font-bold text-[var(--dario-text)]">{p.production_cost_items?.length || 0} ردیف هزینه</span>
              </div>
              <div className="space-y-2">{(p.production_cost_items || []).length ? (p.production_cost_items || []).map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--dario-surface)] px-3 py-2 text-xs"><span className="font-semibold text-[var(--dario-text-secondary)]">{item.name} · {Number(item.quantity).toLocaleString('fa-IR')} {item.unit} × {moneyFa(item.unit_price)}</span><b className="text-[var(--dario-text)]">{moneyFa(item.total)}</b></div>) : <p className="text-xs text-[var(--dario-muted)]">هنوز ریز هزینه‌ای تعریف نشده است.</p>}</div>
            </div>
            {p.product_type === 'variable' && <p className="mt-3 rounded-xl border border-[var(--dario-info-border)] bg-[var(--dario-info-bg)] p-3 text-xs leading-6 text-[var(--dario-info-text)]">هر تنوع به‌صورت پیش‌فرض از همین ریز هزینه‌ها استفاده می‌کند. اگر هزینه یک تنوع فرق دارد، برای همان تنوع هزینه اختصاصی تعریف کنید؛ ردیف‌های اصلی به‌عنوان الگو کپی می‌شوند و مستقل قابل تغییرند.</p>}
          </Card>

          {p.product_type==='simple' && <Card className="p-4 sm:p-5">
            <CardHeader title="محصول پایه" description="این محصول هیچ تنوع اجباری ندارد؛ قیمت و SKU از خود محصول تعیین می‌شوند."/>
            <div className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div><span className="text-xs text-slate-500">قیمت فروش پایه</span><p className="text-lg font-black text-slate-900">{moneyFa(p.base_sale_price)}</p></div>
              {pricingManage && defaultVariant && <Button variant="secondary" onClick={()=>openPrice(defaultVariant)}>قیمت کانال‌های فروش</Button>}
            </div>
            {pricingView && defaultVariant && <div className="flex flex-wrap gap-2 px-3 pb-3">{prices.data?.filter(x=>x.variant_id===defaultVariant.id).map(x=><span key={x.id} className="rounded-lg bg-slate-100 px-3 py-2 text-xs">{channels.data?.find(c=>c.id===x.channel_id)?.name || 'کانال'}: {moneyFa(x.effective_price)}</span>)}</div>}
          </Card>}
          {p.product_type==='variable' && <Card>
            <CardHeader
              title="تنوع‌ها، قیمت‌ها و هزینه‌ها"
              description="برای هر تنوع می‌توانید قیمت فروش و در صورت نیاز هزینه تولید اختصاصی ثبت کنید؛ در غیر این صورت هزینه اصلی محصول اعمال می‌شود."
            />

            {p.variants.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState
                  title="تنوعی ثبت نشده"
                  description="از بخش «ویژگی‌ها و تنوع‌ها» ویژگی‌های تنوع‌ساز را انتخاب و ترکیب‌ها را بسازید."
                />
              </div>
            ) : (
              <>
                <div className="space-y-3 p-3 sm:p-4 lg:hidden">
                  {p.variants.map((variant) => {
                    const variantPrices = prices.data?.filter((price) => price.variant_id === variant.id) || [];
                    return (
                      <article key={variant.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm shadow-slate-100">
                        <button
                          type="button"
                          onClick={() => chooseVariant(variant.id)}
                          className="flex w-full items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/70 p-3 text-right transition hover:bg-slate-50"
                        >
                          <span className="min-w-0 break-words text-sm font-black leading-6 text-sky-700">{variantTitle(variant)}</span>
                          <span className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-black ${variant.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-500'}`}>
                            {variant.is_active ? 'فعال' : 'غیرفعال'}
                          </span>
                        </button>

                        <div className="p-3">
                          <div className="grid grid-cols-2 gap-2">
                            <div className="min-w-0 rounded-xl bg-slate-50 p-2.5">
                              <span className="block text-[10px] font-bold text-slate-400">SKU</span>
                              <b className="mt-1 block truncate text-xs text-slate-800" dir="ltr">{variant.sku || '—'}</b>
                            </div>
                            <div className="min-w-0 rounded-xl bg-slate-50 p-2.5">
                              <span className="block text-[10px] font-bold text-slate-400">قیمت پایه</span>
                              <b className="mt-1 block text-xs text-slate-800">{moneyFa(variant.sale_price)}</b>
                            </div>
                          </div>

                          <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 px-3 py-2">
                            <span className="text-[10px] font-bold text-emerald-800">هزینه تولید هر واحد</span>
                            <span className="text-left"><b className="block text-xs text-emerald-900">{moneyFa(variant.production_cost ?? p.production_cost)}</b><small className="text-[10px] text-emerald-700">{variant.production_cost == null ? 'هزینه اصلی محصول' : 'هزینه اختصاصی تنوع'}</small></span>
                          </div>

                          {pricingView && (
                            <div className="mt-3">
                              <p className="mb-2 text-[10px] font-black text-slate-400">قیمت پلتفرم‌ها</p>
                              {variantPrices.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {variantPrices.map((price) => (
                                    <span key={price.id} className="max-w-full rounded-lg bg-slate-100 px-2 py-1.5 text-[11px] leading-5 text-slate-700">
                                      {channels.data?.find((channel) => channel.id === price.channel_id)?.name || 'پلتفرم'}:{' '}
                                      <b>{moneyFa(price.effective_price)}</b>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">قیمتی ثبت نشده است.</span>
                              )}
                            </div>
                          )}

                          {(pricingManage || manage) && (
                            <div className="mt-3 grid grid-cols-2 gap-2">
                              {pricingManage && (
                                <Button className="w-full" size="sm" variant="secondary" onClick={() => openPrice(variant)}>
                                  <Tags className="h-4 w-4" />
                                  قیمت‌ها
                                </Button>
                              )}
                              {manage && (
                                <Button className="w-full" size="sm" variant="secondary" onClick={() => openVariantEditor(variant)}>
                                  <Pencil className="h-4 w-4" />
                                  ویرایش
                                </Button>
                              )}
                              {manage && (
                                <Button
                                  className="col-span-2 w-full"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    if (confirm('اگر این تنوع سابقه عملیاتی نداشته باشد حذف می‌شود؛ در غیر این صورت فقط غیرفعال خواهد شد. ادامه؟')) {
                                      removeVariant.mutate(variant.id);
                                    }
                                  }}
                                >
                                  <Trash2 className="h-4 w-4 text-rose-600" />
                                  <span className="text-rose-600">حذف / غیرفعال‌سازی</span>
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full min-w-[780px] text-sm">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="p-3.5 text-right">تنوع</th>
                        <th className="p-3.5 text-right">SKU</th>
                        <th className="p-3.5 text-right">قیمت پایه</th>
                        <th className="p-3.5 text-right">هزینه تولید</th>
                        {pricingView && <th className="p-3.5 text-right">قیمت پلتفرم‌ها</th>}
                        <th className="p-3.5 text-center">وضعیت</th>
                        {(manage || pricingManage) && <th className="p-3.5 text-center">عملیات</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {p.variants.map((variant) => {
                        const variantPrices = prices.data?.filter((price) => price.variant_id === variant.id) || [];
                        return (
                          <tr key={variant.id} className="border-t border-slate-100">
                            <td className="max-w-[300px] p-3.5">
                              <button type="button" onClick={() => chooseVariant(variant.id)} className="whitespace-normal text-right font-black leading-6 text-sky-700 hover:text-sky-800">
                                {variantTitle(variant)}
                              </button>
                            </td>
                            <td className="p-3.5 font-medium text-slate-700" dir="ltr">{variant.sku || '—'}</td>
                            <td className="p-3.5 font-black text-slate-900">{moneyFa(variant.sale_price)}</td>
                            <td className="p-3.5"><b className="block text-emerald-800">{moneyFa(variant.production_cost ?? p.production_cost)}</b><span className="text-[10px] text-slate-500">{variant.production_cost == null ? 'هزینه اصلی محصول' : 'اختصاصی'}</span></td>
                            {pricingView && (
                              <td className="max-w-[390px] p-3.5">
                                <div className="flex flex-wrap gap-1.5">
                                  {variantPrices.map((price) => (
                                    <span key={price.id} className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">
                                      {channels.data?.find((channel) => channel.id === price.channel_id)?.name || 'پلتفرم'}:{' '}
                                      <b>{moneyFa(price.effective_price)}</b>
                                    </span>
                                  ))}
                                  {variantPrices.length === 0 && <span className="text-xs text-slate-400">—</span>}
                                </div>
                              </td>
                            )}
                            <td className="p-3.5 text-center">
                              <span className={`rounded-lg px-2 py-1 text-xs font-bold ${variant.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                                {variant.is_active ? 'فعال' : 'غیرفعال'}
                              </span>
                            </td>
                            {(manage || pricingManage) && (
                              <td className="p-3.5">
                                <div className="flex justify-center gap-1">
                                  {pricingManage && (
                                    <Button size="sm" variant="ghost" onClick={() => openPrice(variant)}>
                                      <Tags className="h-4 w-4" />
                                      قیمت
                                    </Button>
                                  )}
                                  {manage && (
                                    <Button size="sm" variant="secondary" onClick={() => openVariantEditor(variant)}>
                                      <Pencil className="h-4 w-4" />
                                      ویرایش
                                    </Button>
                                  )}
                                  {manage && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        if (confirm('اگر این تنوع سابقه عملیاتی نداشته باشد حذف می‌شود؛ در غیر این صورت فقط غیرفعال خواهد شد. ادامه؟')) {
                                          removeVariant.mutate(variant.id);
                                        }
                                      }}
                                      aria-label="حذف تنوع"
                                    >
                                      <Trash2 className="h-4 w-4 text-rose-600" />
                                    </Button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>}
        </div>
      </div>

      <Modal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        title="مدیریت ویژگی‌ها و تنوع محصول"
        description="ویژگی‌های مجاز را مشخص کن و سپس فقط ترکیب‌هایی را بساز که واقعاً در انبار داری."
        size="xl"
      >
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-2">
            {[
              { number: '۱', title: 'ویژگی‌ها', detail: 'مقادیر مجاز' },
              { number: '۲', title: 'ترکیب دلخواه', detail: 'انتخاب یک‌به‌یک' },
              { number: '۳', title: 'ثبت تنوع', detail: 'SKU و قیمت' },
            ].map((step, index) => (
              <div key={step.number} className={`rounded-2xl border p-3 ${index === 1 ? 'border-sky-200 bg-sky-50' : 'border-slate-200 bg-white'}`}>
                <div className="flex items-center gap-2">
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black ${index === 1 ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{step.number}</span>
                  <span className="text-xs font-black text-slate-800 sm:text-sm">{step.title}</span>
                </div>
                <p className="mt-1 hidden text-[11px] text-slate-500 sm:block">{step.detail}</p>
              </div>
            ))}
          </div>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-4 py-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">۱. انتخاب مقادیر مجاز</h3>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">مقادیر قابل استفاده برای این محصول را انتخاب کن؛ این مرحله به‌تنهایی تنوعی ایجاد نمی‌کند.</p>
              </div>
              <span className="shrink-0 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">{selectionPayload.length.toLocaleString('fa-IR')} ویژگی</span>
            </div>

            <div className="divide-y divide-slate-100">
              {attrs.data?.map((attribute: AttributeDefinition) => {
                const chosen = selection[attribute.id] || [];
                return (
                  <div key={attribute.id} className="p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-black text-slate-900">{attribute.name}</p>
                        <p className="mt-0.5 text-[10px] text-slate-400" dir="ltr">{attribute.code}</p>
                      </div>
                      <span className={`rounded-lg px-2.5 py-1 text-[10px] font-black ${attribute.is_variant_axis ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-600'}`}>{attribute.is_variant_axis ? 'ویژگی تنوع‌ساز' : 'ویژگی اطلاعاتی'}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {attribute.values.map((value) => {
                        const active = chosen.includes(value.id);
                        return (
                          <button
                            type="button"
                            key={value.id}
                            aria-pressed={active}
                            onClick={() => {
                              setSelection((current) => ({
                                ...current,
                                [attribute.id]: active ? (current[attribute.id] || []).filter((id) => id !== value.id) : [...(current[attribute.id] || []), value.id],
                              }));
                              if (manualVariantValues[attribute.id] === value.id) setManualVariantValues((current) => ({ ...current, [attribute.id]: '' }));
                            }}
                            className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${active ? 'border-sky-500 bg-sky-50 text-sky-800 shadow-sm shadow-sky-100' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                          >
                            {active && <CheckCircle2 className="h-3.5 w-3.5" />}
                            {value.value}
                          </button>
                        );
                      })}
                      {attribute.values.length === 0 && <span className="text-xs text-slate-400">برای این ویژگی هنوز مقداری تعریف نشده است.</span>}
                    </div>
                    <p className="mt-2 text-[10px] text-slate-400">{chosen.length.toLocaleString('fa-IR')} مقدار انتخاب شده</p>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
              <p className={`text-xs font-medium ${configIsDirty ? 'text-amber-700' : 'text-emerald-700'}`}>{configIsDirty ? 'تغییرات ذخیره‌نشده داری؛ هنگام ساخت تنوع ذخیره می‌شوند.' : 'مقادیر مجاز با تنظیمات ذخیره‌شده محصول هماهنگ است.'}</p>
              <Button size="sm" variant="secondary" loading={saveConfig.isPending} disabled={!configIsDirty || saveConfig.isPending || createManualVariant.isPending} onClick={() => saveConfig.mutate()}>
                <Save className="h-4 w-4" /> ذخیره ویژگی‌ها
              </Button>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-sky-200 bg-white shadow-sm shadow-sky-100/60">
            <div className="border-b border-sky-100 bg-[var(--dario-brand-soft)] px-4 py-4">
              <div className="flex items-center gap-2">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-sky-600 text-white shadow-sm"><Plus className="h-4 w-4" /></div>
                <div>
                  <h3 className="text-sm font-black text-slate-950">۲. ساخت ترکیب دلخواه</h3>
                  <p className="mt-1 text-[11px] text-slate-500">از هر ویژگی تنوع‌ساز، فقط یک مقدار انتخاب کن.</p>
                </div>
              </div>
            </div>

            <div className="space-y-4 p-4">
              {variantAxes.length > 0 ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {variantAxes.map((attribute) => (
                    <div key={attribute.id} className="rounded-2xl border border-slate-200 p-3">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-slate-800">{attribute.name}</span>
                        <span className="text-[10px] text-slate-400">انتخاب یک مورد</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {attribute.values.filter((value) => (selection[attribute.id] || []).includes(value.id)).map((value) => {
                          const active = manualVariantValues[attribute.id] === value.id;
                          return (
                            <button key={value.id} type="button" aria-pressed={active}
                              onClick={() => setManualVariantValues((current) => ({ ...current, [attribute.id]: active ? '' : value.id }))}
                              className={`min-h-10 rounded-xl border px-3 py-2 text-xs font-bold transition ${active ? 'border-sky-600 bg-sky-600 text-white shadow-md shadow-sky-200' : 'border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50'}`}>
                              {value.value}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-800">هنوز ویژگی تنوع‌ساز و مقدار مجازی برای این محصول انتخاب نشده است. ابتدا بخش اول را تکمیل کن.</div>
              )}

              <div className="rounded-2xl bg-slate-50 p-3 sm:p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-700">پیش‌نمایش ترکیب انتخاب‌شده</span>
                  {manualSelectionComplete && !manualCombinationExists && <span className="rounded-lg bg-emerald-100 px-2 py-1 text-[10px] font-bold text-emerald-700">آماده ثبت</span>}
                </div>
                <p className="min-h-6 break-words text-sm font-black leading-7 text-slate-900">{manualCombinationLabel || 'هنوز ترکیبی انتخاب نشده است'}</p>
                {manualCombinationExists && <p className="mt-1 text-[11px] font-medium text-rose-600">این ترکیب قبلاً ساخته شده است؛ ترکیب دیگری انتخاب کن.</p>}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="SKU تنوع (اختیاری)" hint="اگر خالی بماند، بعداً هم می‌توانی آن را ویرایش کنی.">
                  <Input dir="ltr" maxLength={50} value={manualVariantSku} onChange={(event) => setManualVariantSku(event.target.value)} placeholder="مثلاً BKK-PRM-GRY" />
                </Field>
                <Field label="قیمت فروش این تنوع">
                  <Input type="number" min={0} value={defaultPrice} onChange={(event) => setDefaultPrice(Number(event.target.value))} />
                </Field>
              </div>

              <Button className="w-full" size="lg" loading={createManualVariant.isPending}
                disabled={!manualSelectionComplete || manualCombinationExists || saveConfig.isPending}
                onClick={() => createManualVariant.mutate()}>
                <Plus className="h-4 w-4" /> ثبت همین یک تنوع
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2">
                <div className="grid h-8 w-8 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><CheckCircle2 className="h-4 w-4" /></div>
                <div><h3 className="text-xs font-black text-slate-900">تنوع‌های ثبت‌شده</h3><p className="mt-0.5 text-[10px] text-slate-500">برای جلوگیری از ثبت ترکیب تکراری</p></div>
              </div>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-black text-slate-700">{(p?.variants || []).length.toLocaleString('fa-IR')}</span>
            </div>
            {(p?.variants || []).length > 0 ? (
              <div className="flex flex-wrap gap-2 border-t border-slate-100 px-4 py-3">
                {p?.variants.map((variant) => <span key={variant.id} className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2 text-[11px] font-bold text-emerald-800"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /><span className="break-words">{variantShortTitle(variant)}</span></span>)}
              </div>
            ) : <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-400">هنوز تنوعی برای این محصول ثبت نشده است.</p>}
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/60">
            <button type="button" onClick={() => setShowAutoBuild((value) => !value)} aria-expanded={showAutoBuild} className="flex w-full items-center justify-between gap-3 p-4 text-right">
              <span className="flex min-w-0 items-center gap-2">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-slate-600 shadow-sm"><Sparkles className="h-4 w-4" /></span>
                <span className="min-w-0"><span className="block text-xs font-black text-slate-800">ساخت خودکار همه ترکیب‌ها</span><span className="mt-1 block text-[10px] text-slate-500">فقط زمانی استفاده کن که واقعاً همه حالت‌ها وجود دارند.</span></span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition ${showAutoBuild ? 'rotate-180' : ''}`} />
            </button>
            {showAutoBuild && (
              <div className="border-t border-slate-200 p-4">
                <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-6 text-amber-800">توجه: این گزینه تمام ترکیب‌های ممکن از مقادیر انتخاب‌شده را ایجاد می‌کند. اگر فقط بعضی ترکیب‌ها موجود هستند، از روش ساخت دلخواه بالا استفاده کن.</p>
                <Button className="w-full" variant="secondary" loading={generate.isPending || saveConfig.isPending} disabled={variantAxes.length === 0}
                  onClick={async () => { try { if (configIsDirty) await saveConfig.mutateAsync(); await generate.mutateAsync(); } catch { /* Mutation handlers display errors. */ } }}>
                  <PackagePlus className="h-4 w-4" /> ساخت همه ترکیب‌ها
                </Button>
              </div>
            )}
          </section>
        </div>
      </Modal>

      <Modal
        open={mediaOpen}
        onClose={() => { setMediaOpen(false); setFile(null); setMediaUrlInput(''); }}
        title="افزودن تصویر"
        description="تصویر را از دستگاه آپلود کنید یا آدرس مستقیم تصویر را وارد کنید."
      >
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            saveMedia.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--dario-surface-muted)] p-1">
            <button type="button" aria-pressed={mediaSourceMode === 'upload'} onClick={() => setMediaSourceMode('upload')} className={`min-h-10 rounded-lg px-3 text-sm font-semibold transition-colors ${mediaSourceMode === 'upload' ? 'bg-[var(--dario-surface)] text-[var(--dario-text)] shadow-sm' : 'text-[var(--dario-text-secondary)]'}`}>آپلود از دستگاه</button>
            <button type="button" aria-pressed={mediaSourceMode === 'url'} onClick={() => setMediaSourceMode('url')} className={`min-h-10 rounded-lg px-3 text-sm font-semibold transition-colors ${mediaSourceMode === 'url' ? 'bg-[var(--dario-surface)] text-[var(--dario-text)] shadow-sm' : 'text-[var(--dario-text-secondary)]'}`}>استفاده از URL</button>
          </div>
          {mediaSourceMode === 'upload' ? (
            <Field label="انتخاب فایل تصویر" required hint="فرمت‌های JPG، PNG و WebP پشتیبانی می‌شوند.">
              <Input type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setFile(event.target.files?.[0] || null)} />
            </Field>
          ) : (
            <div className="space-y-2">
              <Field label="آدرس مستقیم تصویر" required hint="لینک باید عمومی و با http یا https شروع شود.">
                <Input dir="ltr" inputMode="url" type="url" placeholder="https://example.com/product-image.webp" required value={mediaUrlInput} onChange={(event) => setMediaUrlInput(event.target.value)} />
              </Field>
              {/^https?:\/\//i.test(mediaUrlInput.trim()) && (
                <div className="overflow-hidden rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-muted)] p-2">
                  <img src={mediaUrlInput.trim()} alt="پیش‌نمایش تصویر" className="mx-auto max-h-44 max-w-full rounded-lg object-contain" />
                </div>
              )}
            </div>
          )}
          <Field label="تصویر مربوط به">
            <Select value={mediaVariant ?? ''} onChange={(event) => setMediaVariant(event.target.value ? Number(event.target.value) : null)}>
              <option value="">خود محصول (عمومی)</option>
              {p.variants.map((variant) => (
                <option value={variant.id} key={variant.id}>{variantShortTitle(variant)}</option>
              ))}
            </Select>
          </Field>
          <Switch checked={primary} onChange={setPrimary} label="تصویر اصلی برای این محصول/تنوع" />
          <Button className="w-full" loading={saveMedia.isPending}>
            <ImagePlus className="h-4 w-4" />
            {mediaSourceMode === 'url' ? 'ثبت آدرس تصویر' : 'آپلود تصویر'}
          </Button>
        </form>
      </Modal>

      <Modal
        open={baseCostOpen}
        onClose={() => setBaseCostOpen(false)}
        title="تعریف ریز هزینه‌های اصلی محصول"
        description="هزینه مصرف‌شده برای ساخت یک واحد را ردیف‌به‌ردیف وارد کنید. مبلغ نهایی به‌صورت خودکار محاسبه می‌شود."
        size="xl"
      >
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveBaseCost.mutate(); }} className="space-y-5">
          <ProductionCostBreakdownEditor items={baseCostItems} onChange={setBaseCostItems} />
          <Button className="w-full" loading={saveBaseCost.isPending}><Save className="h-4 w-4" />ذخیره ریز هزینه‌های اصلی</Button>
        </form>
      </Modal>

      <Modal open={!!editVariant} onClose={() => setEditVariant(null)} title="ویرایش تنوع" size="xl">
        {editVariant && (
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              updateVariant.mutate();
            }}
            className="space-y-4"
          >
            <div className="break-words rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-700">{variantTitle(editVariant)}</div>
            <Field label="SKU" hint="اختیاری است.">
              <Input dir="ltr" value={editVariant.sku || ''} onChange={(event) => setEditVariant({ ...editVariant, sku: event.target.value || null })} />
            </Field>
            <Field label="قیمت فروش">
              <Input type="number" min={0} value={Number(editVariant.sale_price)} onChange={(event) => setEditVariant({ ...editVariant, sale_price: Number(event.target.value) })} />
            </Field>
            <div className="space-y-3 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-3">
              <Switch
                checked={editVariant.production_cost_items != null}
                onChange={(enabled) => setEditVariant({
                  ...editVariant,
                  production_cost_items: enabled ? (p.production_cost_items || []).map((item) => ({ ...item })) : null,
                })}
                label="تعریف ریز هزینه اختصاصی برای این تنوع"
              />
              {editVariant.production_cost_items != null ? (
                <>
                  <p className="text-xs leading-6 text-[var(--dario-text-secondary)]">ردیف‌های هزینه اصلی برای شروع کپی شده‌اند؛ می‌توانید مقدار مصرف، قیمت یا تعداد ردیف‌ها را فقط برای این تنوع تغییر دهید.</p>
                  <ProductionCostBreakdownEditor items={editVariant.production_cost_items} onChange={(items) => setEditVariant({ ...editVariant, production_cost_items: items })} />
                </>
              ) : (
                <p className="text-xs leading-6 text-[var(--dario-text-secondary)]">این تنوع از ریز هزینه‌های اصلی محصول استفاده می‌کند: <b>{moneyFa(p.production_cost || 0)}</b></p>
              )}
            </div>
            <Switch checked={editVariant.is_active} onChange={(value) => setEditVariant({ ...editVariant, is_active: value })} label="فعال" />
            <Button className="w-full" loading={updateVariant.isPending}>ذخیره</Button>
          </form>
        )}
      </Modal>

      <Modal
        open={!!priceVariant}
        onClose={() => setPriceVariant(null)}
        title="قیمت و تخفیف پلتفرم"
        description="برای هر تنوع می‌توانی قیمت مستقل سایت، دیجی‌کالا، باسلام و هر کانال دیگری تعریف کنی."
        size="lg"
      >
        {priceVariant && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-700">
              <b className="block text-slate-900">{variantTitle(priceVariant)}</b>
              {priceVariant.sku && <span className="mt-1 block text-xs text-slate-500" dir="ltr">SKU: {priceVariant.sku}</span>}
            </div>

            <Field label="پلتفرم">
              <Select
                value={priceForm.channel_id || ''}
                onChange={(event) => {
                  const channelId = Number(event.target.value);
                  const existing = prices.data?.find(
                    (price) => price.variant_id === priceVariant.id && price.channel_id === channelId,
                  );
                  setPriceForm(
                    existing
                      ? {
                          channel_id: channelId,
                          list_price: Number(existing.list_price),
                          discount_type: (existing.discount_type || '') as PriceForm['discount_type'],
                          discount_value: Number(existing.discount_value),
                          starts_at: existing.starts_at ? new Date(existing.starts_at).toISOString().slice(0, 16) : '',
                          ends_at: existing.ends_at ? new Date(existing.ends_at).toISOString().slice(0, 16) : '',
                          is_active: existing.is_active,
                        }
                      : { ...emptyPriceForm(Number(priceVariant.sale_price)), channel_id: channelId },
                  );
                }}
              >
                <option value="">انتخاب پلتفرم</option>
                {channels.data?.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
              </Select>
            </Field>

            <Field label="قیمت پلتفرم">
              <Input type="number" min={0} value={priceForm.list_price} onChange={(event) => setPriceForm({ ...priceForm, list_price: Number(event.target.value) })} />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="نوع تخفیف">
                <Select value={priceForm.discount_type} onChange={(event) => setPriceForm({ ...priceForm, discount_type: event.target.value as PriceForm['discount_type'] })}>
                  <option value="">بدون تخفیف</option>
                  <option value="percent">درصدی</option>
                  <option value="fixed">مبلغ ثابت</option>
                </Select>
              </Field>
              <Field label={priceForm.discount_type === 'percent' ? 'درصد تخفیف' : 'مبلغ تخفیف'}>
                <Input
                  type="number"
                  min={0}
                  max={priceForm.discount_type === 'percent' ? 100 : undefined}
                  value={priceForm.discount_value}
                  onChange={(event) => setPriceForm({ ...priceForm, discount_value: Number(event.target.value) })}
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="شروع تخفیف">
                <Input type="datetime-local" value={priceForm.starts_at} onChange={(event) => setPriceForm({ ...priceForm, starts_at: event.target.value })} />
              </Field>
              <Field label="پایان تخفیف">
                <Input type="datetime-local" value={priceForm.ends_at} onChange={(event) => setPriceForm({ ...priceForm, ends_at: event.target.value })} />
              </Field>
            </div>

            <Switch checked={priceForm.is_active} onChange={(value) => setPriceForm({ ...priceForm, is_active: value })} label="قیمت فعال" />
            <Button className="w-full" loading={savePrice.isPending} onClick={() => savePrice.mutate()}>ذخیره قیمت</Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
