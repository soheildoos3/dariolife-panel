import { apiRequest } from '../lib/api';

export type SystemHealth = { status: string; version?: string };

export const systemApi = {
  health: () => apiRequest<SystemHealth>('/health'),
};
