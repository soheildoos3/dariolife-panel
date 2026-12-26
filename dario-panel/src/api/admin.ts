import { qrPrintQuery, type QrPrintSettings } from '../lib/qrPrint';
import { apiDownload, apiRequest, apiUrl, jsonBody } from '../lib/api';
import type {
  Role,
  Permission,
  SalesChannel,
  ChannelPrice,
  Tailor,
  TailorWork,
  TailorStats,
  MonthlyTailorStats,
  Warranty,
  WarrantySetting,
  EmployeeProfile,
} from './types';

type WarrantySummary = {
  total: number;
  counts: Record<string, number>;
  expiring_soon: number;
};

type WarrantyPage = {
  items: Warranty[];
  total: number;
  offset: number;
  limit: number;
  counts: Record<string, number>;
};

type TailorWorkPage = {
  items: TailorWork[];
  total: number;
  offset: number;
  limit: number;
};

export const adminApi = {
  roles: () => apiRequest<Role[]>('/users/roles'),
  permissions: () => apiRequest<Permission[]>('/users/permissions'),
  createRole: (p: { code: string; name: string; permission_ids: number[] }) =>
    apiRequest<Role>('/users/roles', { method: 'POST', body: jsonBody(p) }),
  updateRole: (id: number, p: { name?: string; permission_ids?: number[] }) =>
    apiRequest<Role>(`/users/roles/${id}`, { method: 'PATCH', body: jsonBody(p) }),

  channels: () => apiRequest<SalesChannel[]>('/channels'),
  prices: (variantId?: number) =>
    apiRequest<ChannelPrice[]>(`/channels/prices${variantId ? `?variant_id=${variantId}` : ''}`),
  createPrice: (p: any) =>
    apiRequest<ChannelPrice>('/channels/prices', { method: 'POST', body: jsonBody(p) }),
  updatePrice: (id: number, p: any) =>
    apiRequest<ChannelPrice>(`/channels/prices/${id}`, { method: 'PATCH', body: jsonBody(p) }),
  deletePrice: (id: number) =>
    apiRequest<void>(`/channels/prices/${id}`, { method: 'DELETE' }),
  createChannel: (p: any) =>
    apiRequest<SalesChannel>('/channels', { method: 'POST', body: jsonBody(p) }),
  updateChannel: (id: number, p: any) =>
    apiRequest<SalesChannel>(`/channels/${id}`, { method: 'PATCH', body: jsonBody(p) }),

  tailors: () => apiRequest<Tailor[]>('/tailors'),
  // Legacy unpaged endpoint retained for screens that still use it.
  works: (tailorUserId?: number) =>
    apiRequest<TailorWork[]>(`/tailors/works${tailorUserId ? `?tailor_user_id=${tailorUserId}` : ''}`),
  pagedWorks: (args: {
    tailor_user_id?: number;
    status?: string;
    q?: string;
    offset?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    Object.entries(args).forEach(([key, value]) => {
      if (value !== undefined && value !== '') query.set(key, String(value));
    });
    return apiRequest<TailorWorkPage>(`/tailors/works/paged?${query.toString()}`);
  },
  workEvents: (workId: number) =>
    apiRequest<Array<{
      id: number;
      work_id: number;
      delivered_good: number;
      returned_for_fix: number;
      damaged: number;
      notes: string | null;
      recorded_at: string;
      voided_at: string | null;
      void_reason: string | null;
    }>>(`/tailors/works/${workId}/events`),
  voidWorkEvent: (workId: number, eventId: number, reason: string) =>
    apiRequest<TailorWork>(`/tailors/works/${workId}/events/${eventId}/void`, {
      method: 'POST',
      body: jsonBody({ reason }),
    }),
  worksByOrderIds: (ids: number[]) => {
    const query = new URLSearchParams();
    ids.forEach((id) => query.append('order_ids', String(id)));
    return apiRequest<TailorWork[]>(`/tailors/works/by-orders?${query.toString()}`);
  },
  createWork: (p: any) =>
    apiRequest<TailorWork>('/tailors/works', { method: 'POST', body: jsonBody(p) }),
  updateWork: (id: number, p: any) =>
    apiRequest<TailorWork>(`/tailors/works/${id}`, { method: 'PATCH', body: jsonBody(p) }),
  deleteWork: (id: number) =>
    apiRequest<void>(`/tailors/works/${id}`, { method: 'DELETE' }),
  reportWork: (id: number, p: any) =>
    apiRequest<TailorWork>(`/tailors/works/${id}/report`, { method: 'POST', body: jsonBody(p) }),
  stats: () => apiRequest<TailorStats[]>('/tailors/stats'),
  monthly: (id: number) => apiRequest<MonthlyTailorStats[]>(`/tailors/${id}/monthly`),

  // Lightweight warranty summary for the dashboard (does not download all warranty rows).
  warrantiesSummary: () => apiRequest<WarrantySummary>('/warranty/summary'),
  warrantiesPage: (offset = 0, limit = 30, q = '', status = 'all') =>
    apiRequest<WarrantyPage>(
      `/warranty/page?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}`,
    ),
  // Legacy list retained for any older screen still using the full list endpoint.
  warranties: () => apiRequest<Warranty[]>('/warranty'),
  createWarranty: (p: any) =>
    apiRequest<Warranty>('/warranty', { method: 'POST', body: jsonBody(p) }),
  updateWarranty: (id: number, p: any) =>
    apiRequest<Warranty>(`/warranty/${id}`, { method: 'PATCH', body: jsonBody(p) }),
  activateWarranty: (id: number) =>
    apiRequest<Warranty>(`/warranty/${id}/activate`, { method: 'POST' }),
  refreshWarranties: () =>
    apiRequest<{ activated: number }>('/warranty/refresh/due', { method: 'POST' }),
  settings: () => apiRequest<WarrantySetting[]>('/warranty/settings'),
  createSetting: (p: any) =>
    apiRequest<WarrantySetting>('/warranty/settings', { method: 'POST', body: jsonBody(p) }),
  updateSetting: (id: number, p: any) =>
    apiRequest<WarrantySetting>(`/warranty/settings/${id}`, { method: 'PATCH', body: jsonBody(p) }),
  printWarrantyLog: (id: number) =>
    apiRequest(`/warranty/${id}/print-log`, { method: 'POST' }),
  printWarranty: (id: number, settings: QrPrintSettings) =>
    window.open(
      apiUrl(`/warranty/${id}/print?${qrPrintQuery(settings, false)}`),
      '_blank',
      'noopener,noreferrer',
    ),

  employees: () => apiRequest<EmployeeProfile[]>('/hr/employees'),
  createEmployee: (p: any) =>
    apiRequest<EmployeeProfile>('/hr/employees', { method: 'POST', body: jsonBody(p) }),
  updateEmployee: (id: number, p: any) =>
    apiRequest<EmployeeProfile>(`/hr/employees/${id}`, { method: 'PATCH', body: jsonBody(p) }),

  backupDatabase: () => apiDownload('/system/backup/database', 'dario-full-backup.zip'),
  backupDatabaseOnly: () => apiDownload('/system/backup/database-only', 'dario-database-only.zip'),
  backupDatabaseSql: () => apiDownload('/system/backup/database-sql', 'dario-database-only.sql'),
  restoreDatabase: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    form.append('confirmation', 'بازیابی کامل');
    return apiRequest<{ ok: boolean; rows: number; tables: number; media: number; revision: string; row_count: number; message: string }>(
      '/system/backup/restore',
      { method: 'POST', body: form },
    );
  },
  exportReport: (
    report: 'inventory' | 'items' | 'movements' | 'sales' | 'inbound',
    format: 'xlsx' | 'pdf',
    params?: { date_from: string; date_to: string },
  ) => {
    const query = params ? `?${new URLSearchParams(params).toString()}` : '';
    return apiDownload(
      `/system/reports/${report}.${format}${query}`,
      `dario-${report}.${format}`,
    );
  },
};
