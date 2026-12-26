import { normalizeScanIdentifier } from '../lib/scan';
import type { PageResult, InventorySaleSearchRow } from './paging';
import { apiRequest, jsonBody } from '../lib/api';
import type { ProductDefaultLocation, ProductItem, ProductionCostComponentInput, SalesSummary, Stock, StockMovement, StockMovementType, StockReservation, ProductStockSummary } from './types';

export type WarrantyType = 'store' | 'company' | 'none';
export type ProductItemPayload = {
  variant_id: number; serial_number?: string | null; location_id?: number | null;
  warehouse_id?: number | null; received_at?: string | null;
  warranty_type?: WarrantyType | null; warranty_months?: number | null; warranty_provider?: string | null;
  unit_cost_breakdown?: ProductionCostComponentInput[];
};
export type ProductItemBatchPayload = {
  variant_id:number; count:number; location_id?:number|null; warehouse_id?:number|null; received_at?:string|null;
  warranty_type?: WarrantyType | null; warranty_months?: number | null; warranty_provider?: string | null;
  unit_cost_breakdown?: ProductionCostComponentInput[];
};
export type MovementPayload = {
  item_id?: number | null; variant_id: number; location_id?: number | null; type: StockMovementType; quantity: number;
  reference_type?: string | null; reference_id?: number | null; reason?: string | null; event_at?: string | null; created_by?: number | null;
};
export type ReservationPayload = {
  item_id?: number | null; variant_id: number; location_id: number; reference_type: string; reference_id?: number | null; reference_code?: string | null;
  quantity?: number; expires_at?: string | null; created_by?: number | null;
};
export type DefaultLocationPayload = { variant_id: number; location_id: number; priority?: number; is_primary?: boolean };
export type ProductItemUpdatePayload = { serial_number?: string | null };
export type DefaultLocationUpdatePayload = { location_id?: number; priority?: number; is_primary?: boolean };
export type OutboundDisposition = 'sale' | 'damage' | 'loss' | 'return' | 'other';
export type OutboundPayload = {
  variant_id: number; location_id: number; quantity: number; item_id?: number | null; reservation_id?: number | null;
  disposition: OutboundDisposition; reference_type?: string; reference_id?: number | null; reason?: string | null; channel_id?: number | null; unit_sale_price?: number | null; external_reference?: string | null; event_at?: string | null; created_by?: number | null;
};
export type OutboundBatchPayload = {
  variant_id: number; location_id: number; identifiers: string[]; disposition: Exclude<OutboundDisposition, 'other'>;
  reference_type?: string; reference_id?: number | null; reason?: string | null; channel_id?: number | null; unit_sale_price?: number | null; external_reference?: string | null; event_at?: string | null; created_by?: number | null;
};
export type ProductIdentityCorrectionPayload = {
  source_variant_id:number; target_variant_id:number; item_ids:number[]; reason:string;
};
export type ProductIdentityCorrectionResult = {
  correction_ref:string; source_product_id:number; source_product_name:string; source_variant_id:number;
  target_product_id:number; target_product_name:string; target_variant_id:number;
  item_count:number; item_ids:number[]; reason:string; created_at:string;
};

export const inventoryApi = {
  summary: () => apiRequest<{ pending_qc: number; finished_stock_cost: string | number }>('/inventory/summary'),
  itemsPage:(offset=0,limit=40,q='',variantId?:number,locationId?:number,inStockOnly=false)=>apiRequest<PageResult<ProductItem> & {labels:Record<string,string>}>(`/inventory/items/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}${variantId?`&variant_id=${variantId}`:''}${locationId?`&location_id=${locationId}`:''}&in_stock_only=${inStockOnly}`),
  movementsPage:(offset=0,limit=40,q='',outboundOnly=false)=>apiRequest<PageResult<StockMovement> & {labels:Record<string,string>}>(`/inventory/movements/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}&outbound_only=${outboundOnly}`),
  invoiceItemSearch:(q:string,offset=0,limit=30)=>apiRequest<PageResult<InventorySaleSearchRow>>(`/inventory/invoice-item-search?q=${encodeURIComponent(q)}&offset=${offset}&limit=${limit}`),
  itemsByIds:(ids:number[])=>apiRequest<ProductItem[]>(`/inventory/items/by-ids?ids=${ids.join(',')}`),
  availableItemsPage:(variantId:number,locationId:number,offset=0,limit=40,q='')=>apiRequest<PageResult<ProductItem>>(`/inventory/available-items/page?variant_id=${variantId}&location_id=${locationId}&offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`),
  items: (variantId?: number, search = '') => apiRequest<ProductItem[]>(`/inventory/items?offset=0&limit=500${variantId ? `&variant_id=${variantId}` : ''}${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ''}`),
  itemMovements: (itemId: number) => apiRequest<StockMovement[]>(`/inventory/items/${itemId}/movements?limit=1000`),
  availableItems: (variantId:number, locationId:number) => apiRequest<ProductItem[]>(`/inventory/available-items?variant_id=${variantId}&location_id=${locationId}&limit=500`),
  correctionEligibleItems: (sourceVariantId:number) => apiRequest<ProductItem[]>(`/inventory/product-identity-correction/eligible-items?source_variant_id=${sourceVariantId}&limit=500`),
  scanItem: (identifier:string) => apiRequest<ProductItem>(`/inventory/scan/${encodeURIComponent(normalizeScanIdentifier(identifier))}`),
  decodeQrImage: (file:File) => { const form=new FormData(); form.set('file',file); return apiRequest<{value:string}>('/inventory/decode-qr-image',{method:'POST',body:form}); },
  createItem: (payload: ProductItemPayload) => apiRequest<ProductItem>('/inventory/items', { method: 'POST', body: jsonBody(payload) }),
  createItemsBatch: (payload: ProductItemBatchPayload) => apiRequest<ProductItem[]>('/inventory/items/batch', { method: 'POST', body: jsonBody(payload) }),
  updateItem: (id: number, payload: ProductItemUpdatePayload) => apiRequest<ProductItem>(`/inventory/items/${id}`, { method: 'PATCH', body: jsonBody(payload) }),
  stock: (variantId?: number) => apiRequest<Stock[]>(`/inventory/stock${variantId ? `?variant_id=${variantId}` : ''}`),
  productStockSummary: (productId:number) => apiRequest<ProductStockSummary>(`/inventory/products/${productId}/stock-summary`),
  movements: () => apiRequest<StockMovement[]>('/inventory/movements?offset=0&limit=500'),
  createMovement: (payload: MovementPayload) => apiRequest<StockMovement>('/inventory/movements', { method: 'POST', body: jsonBody(payload) }),
  outbound: (search = '') => apiRequest<StockMovement[]>(`/inventory/outbound?offset=0&limit=500${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ''}`),
  salesSummary: () => apiRequest<SalesSummary>('/inventory/sales-summary'),
  createOutbound: (payload: OutboundPayload) => apiRequest<StockMovement>('/inventory/outbound', { method: 'POST', body: jsonBody(payload) }),
  createOutboundBatch: (payload: OutboundBatchPayload) => apiRequest<StockMovement[]>('/inventory/outbound/batch', { method: 'POST', body: jsonBody(payload) }),
  correctProductIdentity: (payload: ProductIdentityCorrectionPayload) => apiRequest<ProductIdentityCorrectionResult>('/inventory/product-identity-correction', { method: 'POST', body: jsonBody(payload) }),
  reservations: () => apiRequest<StockReservation[]>('/inventory/reservations?offset=0&limit=500'),
  reserve: (payload: ReservationPayload) => apiRequest<StockReservation>('/inventory/reservations', { method: 'POST', body: jsonBody(payload) }),
  releaseReservation: (id: number) => apiRequest<StockReservation>(`/inventory/reservations/${id}/release`, { method: 'POST' }),
  defaultLocations: () => apiRequest<ProductDefaultLocation[]>('/inventory/default-locations?offset=0&limit=1000'),
  createDefaultLocation: (payload: DefaultLocationPayload) => apiRequest<ProductDefaultLocation>('/inventory/default-locations', { method: 'POST', body: jsonBody(payload) }),
  updateDefaultLocation: (id: number, payload: DefaultLocationUpdatePayload) => apiRequest<ProductDefaultLocation>(`/inventory/default-locations/${id}`, { method: 'PATCH', body: jsonBody(payload) }),
};
