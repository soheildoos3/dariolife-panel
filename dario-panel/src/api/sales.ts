import {apiRequest,jsonBody} from '../lib/api';
import type {PageResult} from './paging';
import type {SalesInvoice,SalesReturn,CatalogFeedRow} from './types';

export type SalesHistoryFilters = {
  channel_id?: string; status?: string; date_from?: string; date_to?: string;
  product_id?: string; warehouse_id?: string; amount_min?: string; amount_max?: string;
  sort?: 'newest' | 'oldest' | 'amount_desc' | 'amount_asc';
};
export type SalesFilterOptions = {
  channels: { id: number; name: string; is_active: boolean }[];
  products: { id: number; name: string; sku: string | null }[];
  warehouses: { id: number; name: string; is_active: boolean }[];
};
type InvoiceHistoryPage = PageResult<SalesInvoice> & {
  summary: { total_amount: string | number; open_count: number; shipped_count: number };
};
type ReturnHistoryItem = SalesReturn & {
  invoice_number: string; invoice_status?: string | null; channel_id: number;
  customer_name: string | null; customer_phone: string | null; external_reference: string | null;
};
type ReturnHistoryPage = PageResult<ReturnHistoryItem> & { summary: { total_refund: string | number } };

function historyParams(offset: number, limit: number, q: string, filters: SalesHistoryFilters) {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit), q });
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  return params.toString();
}

export const salesApi={
  invoices:()=>apiRequest<SalesInvoice[]>('/sales/invoices?offset=0&limit=500'),
  invoicesPage:(offset=0,limit=30,q='',filters:SalesHistoryFilters={})=>apiRequest<InvoiceHistoryPage>(`/sales/invoices/page?${historyParams(offset,limit,q,filters)}`),
  filterOptions:()=>apiRequest<SalesFilterOptions>('/sales/filter-options'),
  createInvoice:(p:{channel_id:number;customer_id?:number|null;customer_name?:string|null;customer_phone?:string|null;external_reference?:string|null;invoice_date?:string;notes?:string|null;lines:Array<{item_id:number;unit_sale_price?:number|null}>})=>apiRequest<SalesInvoice>('/sales/invoices',{method:'POST',body:jsonBody(p)}),
  updateInvoice:(id:number,p:{channel_id:number;customer_id?:number|null;customer_name?:string|null;customer_phone?:string|null;external_reference?:string|null;invoice_date?:string;notes?:string|null;lines:Array<{item_id:number;unit_sale_price?:number|null}>})=>apiRequest<SalesInvoice>(`/sales/invoices/${id}`,{method:'PUT',body:jsonBody(p)}),
  correctShippedMetadata:(id:number,p:{channel_id:number;customer_id?:number|null;customer_name?:string|null;customer_phone?:string|null;external_reference?:string|null;notes?:string|null;reason:string})=>apiRequest<SalesInvoice>(`/sales/invoices/${id}/metadata`,{method:'PATCH',body:jsonBody(p)}),
  priceQuote:(channelId:number,itemId:number)=>apiRequest<{item_id:number;variant_id:number;list_price:string|number;sale_price:string|number}>(`/sales/price-quote/${channelId}/${itemId}`),
  confirm:(id:number)=>apiRequest<SalesInvoice>(`/sales/invoices/${id}/confirm`,{method:'POST'}),
  ship:(id:number)=>apiRequest<SalesInvoice>(`/sales/invoices/${id}/ship`,{method:'POST'}),
  appendItem:(id:number,p:{item_id:number;unit_sale_price?:number|null;reason?:string|null})=>apiRequest<SalesInvoice>(`/sales/invoices/${id}/append-item`,{method:'POST',body:jsonBody(p)}),
  cancel:(id:number)=>apiRequest<SalesInvoice>(`/sales/invoices/${id}/cancel`,{method:'POST'}),
  reopenCancelled:(id:number,reason:string)=>apiRequest<SalesInvoice>(`/sales/invoices/${id}/reopen`,{method:'POST',body:jsonBody({reason})}),
  returns:()=>apiRequest<SalesReturn[]>('/sales/returns?offset=0&limit=500'),
  returnsPage:(offset=0,limit=30,q='',filters:SalesHistoryFilters={})=>apiRequest<ReturnHistoryPage>(`/sales/returns/page?${historyParams(offset,limit,q,filters)}`),
  returnsSummary:()=>apiRequest<{total:number;total_refund:string|number}>('/sales/returns/summary'),
  createReturn:(invoiceId:number,p:{reason?:string|null;lines:Array<{invoice_line_id:number;location_id:number}>})=>apiRequest<SalesReturn>(`/sales/invoices/${invoiceId}/returns`,{method:'POST',body:jsonBody(p)}),
  catalogFeed:(channelId:number)=>apiRequest<CatalogFeedRow[]>(`/sales/catalog-feed/${channelId}`),
};
