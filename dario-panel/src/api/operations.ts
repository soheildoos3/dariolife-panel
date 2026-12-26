import type { PageResult } from './paging';
import { apiRequest, jsonBody } from '../lib/api';
import type { CycleCount, CycleCountLine, StockAdjustment, StockAdjustmentReason, StockAdjustmentType, StockOpening, StockTransfer, StockTransferStatus, ProductItem } from './types';

export type TransferPayload = {
  transfer_number?: string | null; request_token?: string | null; item_id?: number | null; variant_id: number; from_location_id: number; to_location_id: number;
  quantity?: number; requested_by?: number | null; notes?: string | null;
};
export type CreateTransferPayload = Omit<TransferPayload, 'request_token'> & { request_token: string };
export type BulkTransferLine = {
  item_id: number | null; variant_id: number; from_location_id: number; to_location_id: number;
  quantity: number; notes?: string | null;
};
export type BulkTransferPayload = { request_token: string; lines: BulkTransferLine[]; complete_now: boolean };
export const MAX_BULK_TRANSFER_LINES = 200;
export type AdjustmentPayload = {
  adjustment_number?: string | null; item_id?: number | null; variant_id: number; location_id: number; type: StockAdjustmentType;
  quantity: number; reason: StockAdjustmentReason; reference_type?: string | null; reference_id?: number | null;
  approved_by?: number | null; created_by?: number | null;
};
export type CycleCountPayload = { count_number?: string | null; warehouse_id: number; location_id?: number | null; created_by?: number | null; notes?: string | null };
export type CycleCountLinePayload = {
  cycle_count_id: number; item_id: number; variant_id: number; location_id: number; system_qty: number; counted_qty: number; notes?: string | null;
};
export type OpeningPayload = { variant_id: number; location_id: number; quantity: number; recorded_by?: number | null };

export const operationsApi = {
  reconcileItemLocation: (item_id:number,target_location_id:number,reason:string) =>
    apiRequest<{item_id:number;location_id:number;warehouse_id:number}>(
      '/inventory-operations/item-location-reconcile', {
        method:'POST',body:jsonBody({item_id,target_location_id,reason}),
      }),
  transfersPage: (offset=0,limit=40,q='',status?:StockTransferStatus) => apiRequest<PageResult<StockTransfer>>(`/inventory-operations/transfers/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}${status?`&status=${status}`:''}`),
  adjustmentsPage: (offset=0,limit=40) => apiRequest<PageResult<StockAdjustment>>(`/inventory-operations/adjustments/page?offset=${offset}&limit=${limit}`),
  cycleCountsPage: (offset=0,limit=40) => apiRequest<PageResult<CycleCount>>(`/inventory-operations/cycle-counts/page?offset=${offset}&limit=${limit}`),
  openingsPage: (offset=0,limit=40) => apiRequest<PageResult<StockOpening>>(`/inventory-operations/openings/page?offset=${offset}&limit=${limit}`),
  transfers: () => apiRequest<StockTransfer[]>('/inventory-operations/transfers'),
  createTransfer: (payload: CreateTransferPayload) => apiRequest<StockTransfer>('/inventory-operations/transfers', { method: 'POST', body: jsonBody(payload) }),
  lookupTransferItems: (from_location_id:number,identifiers:string[]) => apiRequest<{items:ProductItem[];labels:Record<string,string>;rejected:{identifier:string;reason:string}[]}>('/inventory-operations/transfers/bulk-lookup',{method:'POST',body:jsonBody({from_location_id,identifiers})}),
  createTransfersBulk: (payload: BulkTransferPayload) => apiRequest<StockTransfer[]>('/inventory-operations/transfers/bulk', {method:'POST',body:jsonBody(payload)}),
  completeTransfersBulk: (transfer_ids:number[]) => apiRequest<StockTransfer[]>('/inventory-operations/transfers/bulk-complete', {method:'POST',body:jsonBody({transfer_ids})}),
  completeTransfer: (id: number) => apiRequest<StockTransfer>(`/inventory-operations/transfers/${id}/complete`, { method: 'POST' }),
  cancelTransfer: (id:number,reason:string) => apiRequest<StockTransfer>(`/inventory-operations/transfers/${id}/cancel`, { method:'POST', body:jsonBody({reason}) }),
  adjustments: () => apiRequest<StockAdjustment[]>('/inventory-operations/adjustments?offset=0&limit=500'),
  createAdjustment: (payload: AdjustmentPayload) => apiRequest<StockAdjustment>('/inventory-operations/adjustments', { method: 'POST', body: jsonBody(payload) }),
  approveAdjustment: (id:number) => apiRequest<StockAdjustment>(`/inventory-operations/adjustments/${id}/approve`,{ method:'POST' }),
  cycleCounts: () => apiRequest<CycleCount[]>('/inventory-operations/cycle-counts?offset=0&limit=500'),
  createCycleCount: (payload: CycleCountPayload) => apiRequest<CycleCount>('/inventory-operations/cycle-counts', { method: 'POST', body: jsonBody(payload) }),
  cycleLines: (countId: number) => apiRequest<CycleCountLine[]>(`/inventory-operations/cycle-counts/${countId}/lines`),
  createCycleLine: (payload: CycleCountLinePayload) => apiRequest<CycleCountLine>('/inventory-operations/cycle-count-lines', { method: 'POST', body: jsonBody(payload) }),
  openings: () => apiRequest<StockOpening[]>('/inventory-operations/openings?offset=0&limit=500'),
  createOpening: (payload: OpeningPayload) => apiRequest<StockOpening>('/inventory-operations/openings', { method: 'POST', body: jsonBody(payload) }),
};
