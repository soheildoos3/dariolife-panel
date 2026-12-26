import { apiRequest, jsonBody } from '../lib/api';

export type WorkflowEntry = Record<string, unknown>;

export const workflowApi = {
  submit: (path: string, payload: WorkflowEntry, method: 'POST' | 'PATCH' = 'POST') => (
    apiRequest<WorkflowEntry>(path, { method, body: jsonBody(payload) })
  ),
};
