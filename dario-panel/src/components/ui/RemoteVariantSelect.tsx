import {useQuery} from '@tanstack/react-query';
import {useEffect,useState} from 'react';
import {catalogApi} from '../../api/catalog';
import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import {Input} from './Field';
import {ServerPager} from './ServerPager';

export function RemoteVariantSelect({value,onChange,disabled=false,productId,placeholder='جستجوی محصول، SKU یا تنوع',activeOnly=true}:{value:number;onChange:(id:number)=>void;disabled?:boolean;productId?:number;placeholder?:string;activeOnly?:boolean}) {
  const [search,setSearch]=useState('');const q=useDebouncedValue(search.trim());const [offset,setOffset]=useState(0);
  const [lastLabel,setLastLabel]=useState('');
  const result=useQuery({queryKey:['catalog','remote-variants',q,offset,productId,activeOnly],queryFn:()=>catalogApi.variantsPage(offset,30,q,productId,activeOnly),enabled:!disabled});
  const selected=useQuery({queryKey:['catalog','variant-lookup',value],queryFn:()=>catalogApi.variantLookup(value),enabled:value>0&&!disabled});
  useEffect(()=>setOffset(0),[q,productId]);
  const label=(v:{product_name:string;sku:string|null;resolved_attributes:{value:string}[];is_default:boolean;id:number})=>`${v.product_name||`محصول #${v.id}`}${v.is_default?'':` · ${v.resolved_attributes?.map(a=>a.value).join(' / ')||'تنوع'}`}${v.sku?` · ${v.sku}`:''}`;
  const current=selected.data?label(selected.data):lastLabel||`تنوع #${value}`;
  return <div className="space-y-2">
    <Input disabled={disabled} placeholder={placeholder} value={search} onChange={e=>setSearch(e.target.value)}/>
    {value>0&&<div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">انتخاب‌شده: {current} <button type="button" className="mr-2 underline" onClick={()=>{onChange(0);setLastLabel('')}}>پاک کردن</button></div>}
    {!disabled&&<div className="overflow-hidden rounded-xl border border-slate-200">
      <div className="max-h-48 overflow-y-auto">{result.isLoading?<p className="p-3 text-xs text-slate-500">در حال جستجو…</p>:result.isError?<p className="p-3 text-xs text-rose-600">خطای جستجو؛ صفحه را تازه‌سازی کنید.</p>:result.data?.items.length?result.data.items.map(v=><button key={v.id} type="button" onClick={()=>{onChange(v.id);setLastLabel(label(v));setSearch('')}} className={`block w-full border-b border-slate-100 px-3 py-2 text-right text-xs hover:bg-sky-50 ${v.id===value?'bg-sky-100':''}`}>{label(v)}</button>):<p className="p-3 text-xs text-slate-500">نتیجه‌ای پیدا نشد.</p>}</div>
      <ServerPager offset={offset} limit={30} total={result.data?.total||0} onChange={setOffset}/>
    </div>}
  </div>;
}
