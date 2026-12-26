import { apiRequest, apiUrl, jsonBody } from '../lib/api';
import { normalizeScanIdentifier } from '../lib/scan';
import type { DefectSeverity, LabelLog, LabelType, ProductItem, QCRecord, QCRecordResult } from './types';
import type { PageResult } from './paging';
import { qrPrintQuery, type QrPrintSettings } from '../lib/qrPrint';

export type QCPayload = {
  item_id: number;
  result: QCRecordResult;
  defect_type?: string | null;
  defect_severity?: DefectSeverity | null;
  failure_action?: 'rework' | 'scrap' | null;
  waste_class?: 'normal' | 'abnormal' | null;
  notes?: string | null;
  photos?: Array<Record<string, unknown> | string> | null;
  event_at?: string | null;
};

export type QCBatchPayload = {
  variant_id: number;
  quantity: number;
  failed_quantity: number;
  defect_type?: string | null;
  defect_severity?: DefectSeverity | null;
  failure_action?: 'rework' | 'scrap' | null;
  waste_class?: 'normal' | 'abnormal' | null;
  notes?: string | null;
  event_at?: string | null;
};

export type QCBatchResult = {
  item_ids: number[];
  passed_item_ids: number[];
  failed_item_ids: number[];
  count: number;
  passed_count: number;
  failed_count: number;
};

export type QCPendingGroup = {
  variant_id: number;
  product_id: number;
  product_name: string;
  variant_name: string;
  sku: string | null;
  pending_count: number;
};

export type QCRecordPageItem = QCRecord & { item_serial: string | null; product_name: string; variant_name: string };
export type LabelPageItem = LabelLog & { item_serial: string | null; product_name: string; variant_name: string };
export type PendingQCItem = ProductItem & {
  item_serial: string | null;
  product_name: string;
  variant_name: string;
  product_sku: string | null;
  variant_sku: string | null;
};
export type PrintableProductItem = ProductItem & {
  item_serial: string;
  product_name: string;
  variant_name: string;
  product_sku: string | null;
  variant_sku: string | null;
};


export const qualityApi = {
  scanItem: (identifier: string) => apiRequest<ProductItem>(`/quality/scan/${encodeURIComponent(normalizeScanIdentifier(identifier))}`),
  qcRecordsPage: (offset=0, limit=30, q='') => apiRequest<PageResult<QCRecordPageItem>>(`/quality/qc-records/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`),
  pendingItemsPage: (offset=0, limit=30, q='') => apiRequest<PageResult<PendingQCItem>>(`/quality/pending-items/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`),
  labelsPage: (offset=0, limit=30, q='') => apiRequest<PageResult<LabelPageItem>>(`/quality/labels/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`),
  printableItemsPage: (offset=0, limit=30, q='') => apiRequest<PageResult<PrintableProductItem>>(`/quality/printable-items/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`),
  uploadPhoto: (itemId: number, file: File) => {
    const form = new FormData();
    form.set('file', file);
    return apiRequest<{ url: string }>(`/quality/items/${itemId}/photos`, { method: 'POST', body: form });
  },
  recordQC: (payload: QCPayload) => apiRequest<QCRecord>('/quality/qc-records', { method: 'POST', body: jsonBody(payload) }),
  pendingGroups: () => apiRequest<QCPendingGroup[]>('/quality/pending-groups'),
  recordQCBatch: (payload: QCBatchPayload) => apiRequest<QCBatchResult>('/quality/qc-records/batch', { method: 'POST', body: jsonBody(payload) }),
  logSelectedLabels: (payload: { item_ids: number[]; label_type: LabelType }) => apiRequest<{ item_ids: number[]; count: number }>('/quality/labels/batch-selected', { method: 'POST', body: jsonBody(payload) }),
  printBatchUrl: (itemIds: number[], type: LabelType, settings: QrPrintSettings) => apiUrl(`/quality/print-batch?item_ids=${itemIds.join(',')}&label_type=${type}&${qrPrintQuery(settings,true)}`),
  printSingleUrl: (itemId: number, type: LabelType, settings: QrPrintSettings) => apiUrl(`/quality/print-batch?item_ids=${itemId}&label_type=${type}&single_label=true&${qrPrintQuery(settings,false)}`),
};
