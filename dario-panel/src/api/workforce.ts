import { apiRequest } from '../lib/api';

export type WorkforceEntry = Record<string, unknown>;

export interface WorkScheduleEntry extends Record<string, unknown> {
  id:number; user_id:number; effective_from:string; work_start:string; work_end:string;
  work_days:string; grace_minutes:number; break_minutes:number; created_by:number|null; created_at:string;
}

export interface WorkSchedulePayload {
  effective_from:string; work_start:string; work_end:string; work_days:number[];
  grace_minutes:number; break_minutes:number;
}

export const workforceApi = {
  segments: (userId: number, dateFrom: string, dateTo: string) => apiRequest<WorkforceEntry[]>(
    `/workforce/segments?user_id=${userId}&date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`,
  ),
  schedules: (userId: number) => apiRequest<WorkScheduleEntry[]>(`/workforce/schedules/${userId}`),
  createSchedule: (userId:number,payload:WorkSchedulePayload) => apiRequest<WorkScheduleEntry>(
    `/workforce/schedules/${userId}`,{method:'POST',body:JSON.stringify(payload),headers:{'Content-Type':'application/json'}}),
  compensations: (userId: number) => apiRequest<WorkforceEntry[]>(`/workforce/compensations/${userId}`),
  incidents: () => apiRequest<WorkforceEntry[]>('/workforce/incidents'),
  adjustments: () => apiRequest<WorkforceEntry[]>('/workforce/adjustments'),
  payrollRuns: () => apiRequest<WorkforceEntry[]>('/workforce/payroll'),
  payrollLines: (runId: number) => apiRequest<WorkforceEntry[]>(`/workforce/payroll/${runId}/lines`),
  discardDraft: (runId:number)=>apiRequest<void>(`/workforce/payroll/${runId}`,{method:'DELETE'}),
  financeControls: ()=>apiRequest<FinanceControlReport>('/workforce/finance-controls'),
};

export type AttendanceSegmentKind = 'work'|'paid_leave'|'unpaid_leave'|'mission'|'break';
export interface AttendanceSegmentEntry {
  id:number;
  user_id:number;
  work_date:string;
  start_at:string;
  end_at:string|null;
  kind:AttendanceSegmentKind;
  notes:string|null;
  created_by:number;
}
export interface AttendanceLocalSegmentPayload {
  work_date:string;
  start_time:string;
  end_time:string;
  kind:AttendanceSegmentKind;
  notes:string|null;
}
export interface AttendanceCorrectionPayload extends Omit<AttendanceLocalSegmentPayload,'work_date'> {reason:string}

export const attendanceSegmentApi = {
  // All methods operate on the same workforce segment table used for payroll.
  segments: (userId:number,dateFrom:string,dateTo:string)=>apiRequest<AttendanceSegmentEntry[]>(
    `/workforce/segments?user_id=${userId}&date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`),
  addLocalSegment: (userId:number,payload:AttendanceLocalSegmentPayload)=>apiRequest<AttendanceSegmentEntry>(
    `/workforce/segments/${userId}/local`,{method:'POST',body:JSON.stringify(payload),headers:{'Content-Type':'application/json'}}),
  correctSegment: (id:number,payload:AttendanceCorrectionPayload)=>apiRequest<AttendanceSegmentEntry>(
    `/workforce/segments/${id}`,{method:'PATCH',body:JSON.stringify(payload),headers:{'Content-Type':'application/json'}}),
  voidSegment: (id:number,reason:string)=>apiRequest<void>(
    `/workforce/segments/${id}/void`,{method:'POST',body:JSON.stringify({reason}),headers:{'Content-Type':'application/json'}}),
};

export interface FinanceControlResult {count:number; sample_ids:number[]}
export interface FinanceControlReport {checks:Record<string,FinanceControlResult>;all_clear:boolean;note:string}
