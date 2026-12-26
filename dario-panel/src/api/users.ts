import {apiRequest,jsonBody} from '../lib/api';
import type {User,UserType,UserCategory,UserBaseType} from './types';
export type PermissionOverridePayload={permission_id:number;is_allowed:boolean};
export type UserPayload={username?:string|null;full_name:string;phone?:string|null;email?:string|null;user_type:UserType;user_category_id?:number|null;panel_access:boolean;role_id?:number|null;status?:string;is_superuser?:boolean;password:string;permission_overrides?:PermissionOverridePayload[]};
export type UserUpdatePayload=Partial<Omit<UserPayload,'password'>> & {password?:string};
export type UserCategoryPayload={code:string;name:string;base_type:UserBaseType};
export const usersApi={
 userTypes:()=>apiRequest<UserCategory[]>('/users/types'),
 createUserType:(p:UserCategoryPayload)=>apiRequest<UserCategory>('/users/types',{method:'POST',body:jsonBody(p)}),
 list:(type?:UserType)=>{const safeType=typeof type==='string'?type:undefined;return apiRequest<User[]>(`/users?offset=0&limit=500${safeType?`&user_type=${safeType}`:''}`)},
 get:(id:number)=>apiRequest<User>(`/users/${id}`),
 create:(p:UserPayload)=>apiRequest<User>('/users',{method:'POST',body:jsonBody(p)}),
 update:(id:number,p:UserUpdatePayload)=>apiRequest<User>(`/users/${id}`,{method:'PATCH',body:jsonBody(p)}),
 remove:(id:number)=>apiRequest<void>(`/users/${id}`,{method:'DELETE'}),
};
