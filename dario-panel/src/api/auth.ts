import { apiRequest, jsonBody } from '../lib/api';
import type { User } from './types';
export type AuthMe={user:User;permissions:string[]};
export const authApi={
 status:()=>apiRequest<{required:boolean;setup_token_configured:boolean;empty_database?:boolean}>('/auth/bootstrap-status'),
 bootstrap:(p:{username:string;full_name:string;password:string;setup_token:string;email?:string|null;phone?:string|null})=>apiRequest<{ok:boolean}>('/auth/bootstrap',{method:'POST',headers:{'X-Setup-Token':p.setup_token},body:jsonBody({username:p.username,full_name:p.full_name,password:p.password,email:p.email,phone:p.phone,setup_token:p.setup_token})}),
 restoreEmptyBackup:(file:File,setupToken:string)=>{
   const form = new FormData();form.append('file',file);
   return apiRequest<{ok:boolean;rows:number;tables:number;media:number;message:string}>(
     '/auth/restore-empty-backup',{method:'POST',headers:{'X-Setup-Token':setupToken},body:form});
 },
 login:(p:{identifier:string;password:string})=>apiRequest<{ok:boolean;panel_access:boolean}>('/auth/login',{method:'POST',body:jsonBody(p)}),
 logout:()=>apiRequest<{ok:boolean}>('/auth/logout',{method:'POST'}),
 me:()=>apiRequest<AuthMe>('/auth/me'),
};
