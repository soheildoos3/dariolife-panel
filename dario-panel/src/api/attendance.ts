import {apiRequest,jsonBody} from '../lib/api';
import type {AttendanceDailyRow,AttendanceMonthlyRow,AttendanceProfile,AttendanceRecord,AttendanceStatus} from './types';

export type AttendanceProfileUpdate = {
  is_enabled?:boolean;
  work_start?:string;
  work_end?:string;
  grace_minutes?:number;
  break_minutes?:number;
  work_days?:number[];
  tracking_start_date?:string|null;
  notes?:string|null;
};

export type AttendanceRecordPayload = {
  status:AttendanceStatus;
  check_in_time?:string|null;
  check_out_time?:string|null;
  leave_type?:string|null;
  notes?:string|null;
};

export type AttendancePunchInPayload = {work_date:string;check_in_time:string};
export type AttendancePunchOutPayload = {work_date:string;check_out_time:string};

export const attendanceApi={
  profiles:()=>apiRequest<AttendanceProfile[]>('/attendance/profiles'),
  updateProfile:(userId:number,payload:AttendanceProfileUpdate)=>apiRequest<AttendanceProfile>(`/attendance/profiles/${userId}`,{method:'PATCH',body:jsonBody(payload)}),
  daily:(date:string)=>apiRequest<AttendanceDailyRow[]>(`/attendance/daily?date=${encodeURIComponent(date)}`),
  upsertRecord:(userId:number,date:string,payload:AttendanceRecordPayload)=>apiRequest<AttendanceRecord>(`/attendance/records/${userId}/${date}`,{method:'PUT',body:jsonBody(payload)}),
  checkIn:(userId:number,payload:AttendancePunchInPayload)=>apiRequest<AttendanceRecord>(`/attendance/records/${userId}/check-in`,{method:'POST',body:jsonBody(payload)}),
  checkOut:(userId:number,payload:AttendancePunchOutPayload)=>apiRequest<AttendanceRecord>(`/attendance/records/${userId}/check-out`,{method:'POST',body:jsonBody(payload)}),
  deleteRecord:(recordId:number)=>apiRequest<void>(`/attendance/records/${recordId}`,{method:'DELETE'}),
  monthly:(month:string)=>apiRequest<AttendanceMonthlyRow[]>(`/attendance/monthly?month=${encodeURIComponent(month)}`),
  monthlyRange:(startDate:string,endDate:string)=>apiRequest<AttendanceMonthlyRow[]>(`/attendance/monthly?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`),
};
