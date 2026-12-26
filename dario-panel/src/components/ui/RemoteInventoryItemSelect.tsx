import {useQuery} from '@tanstack/react-query';
import {useEffect,useState} from 'react';
import {inventoryApi} from '../../api/inventory';
import type {ProductItem} from '../../api/types';
import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import {Input} from './Field';
import {ServerPager} from './ServerPager';
/** Search any stock unit by serial, QR, SKU or product name, without loading 500 rows. */
export function RemoteInventoryItemSelect({value,onChange,variantId,locationId,inStockOnly=true,disabled=false,allowClear=true}:{
 value:number|null|undefined;onChange:(item:ProductItem|null)=>void;variantId?:number;locationId?:number;inStockOnly?:boolean;disabled?:boolean;allowClear?:boolean
}){
 const [text,setText]=useState('');const q=useDebouncedValue(text.trim());const [offset,setOffset]=useState(0);
 const [chosen,setChosen]=useState<ProductItem|null>(null);
 useEffect(()=>setOffset(0),[q,variantId,locationId,inStockOnly]);
 useEffect(()=>{if(!value)setChosen(null)},[value]);
 const results=useQuery({queryKey:['inventory','remote-unit',variantId,locationId,inStockOnly,q,offset],
  queryFn:()=>inventoryApi.itemsPage(offset,30,q,variantId,locationId,inStockOnly),enabled:!disabled});
 const chosenName=chosen?.warranty_serial||chosen?.serial_number||`واحد #${value}`;
 return <div className="space-y-2">
  {value!=null&&value>0&&<div className="rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800">انتخاب شده: {chosenName} {allowClear&&<button type="button" className="mr-2 underline" onClick={()=>{onChange(null);setChosen(null)}}>پاک‌کردن</button>}</div>}
  <Input disabled={disabled} value={text} onChange={e=>setText(e.target.value)} placeholder="جستجوی سریال، شناسه QR، نام یا SKU محصول…"/>
  {!disabled&&<div className="overflow-hidden rounded-xl border border-slate-200"><div className="max-h-44 overflow-y-auto">
   {results.isLoading?<p className="p-3 text-xs text-slate-500">در حال جستجو…</p>:results.isError?<p className="p-3 text-xs text-rose-600">دریافت واحدها ناموفق بود</p>:
   results.data?.items.length?results.data.items.map(item=><button type="button" key={item.id} onClick={()=>{onChange(item);setChosen(item);setText('')}} className="block w-full border-b border-slate-100 px-3 py-2 text-right text-xs hover:bg-sky-50">
    <b>{results.data?.labels?.[String(item.variant_id)]||`تنوع #${item.variant_id}`}</b><span className="mt-1 block text-slate-500">{item.warranty_serial||item.serial_number||`واحد #${item.id}`} · {item.status}</span>
   </button>):<p className="p-3 text-xs text-slate-500">موردی یافت نشد.</p>}
  </div><ServerPager offset={offset} limit={30} total={results.data?.total||0} onChange={setOffset}/></div>}
 </div>;
}
