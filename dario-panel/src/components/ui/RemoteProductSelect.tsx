import {useQuery} from '@tanstack/react-query';
import {useEffect,useState} from 'react';
import {catalogApi} from '../../api/catalog';
import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import {Input} from './Field';
import {ServerPager} from './ServerPager';
export function RemoteProductSelect({value,onChange,disabled=false,placeholder='جستجوی نام محصول یا کد'}:{value:number;onChange:(id:number)=>void;disabled?:boolean;placeholder?:string}){
  const [search,setSearch]=useState('');const q=useDebouncedValue(search.trim());const [offset,setOffset]=useState(0);const [label,setLabel]=useState('');
  useEffect(()=>setOffset(0),[q]);
  const data=useQuery({queryKey:['catalog','remote-products',q,offset],queryFn:()=>catalogApi.productsPage(offset,30,q),enabled:!disabled});
  const selected=useQuery({queryKey:['catalog','selected-product',value],queryFn:()=>catalogApi.product(value),enabled:value>0&&!disabled});
  return <div className="space-y-2"><Input disabled={disabled} placeholder={placeholder} value={search} onChange={e=>setSearch(e.target.value)}/>
    {value>0&&<div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">انتخاب‌شده: {selected.data?.name||label||`محصول #${value}`} <button type="button" className="mr-2 underline" onClick={()=>onChange(0)}>پاک کردن</button></div>}
    {!disabled&&<div className="overflow-hidden rounded-xl border border-slate-200"><div className="max-h-44 overflow-y-auto">{data.isLoading?<p className="p-3 text-xs">در حال جستجو…</p>:data.isError?<p className="p-3 text-xs text-rose-600">خطای دریافت محصول</p>:data.data?.items.length?data.data.items.map(product=><button type="button" key={product.id} onClick={()=>{onChange(product.id);setLabel(product.name);setSearch('')}} className="block w-full border-b px-3 py-2 text-right text-xs hover:bg-sky-50">{product.name} {product.sku?` · ${product.sku}`:''}</button>):<p className="p-3 text-xs text-slate-500">محصولی پیدا نشد.</p>}</div><ServerPager offset={offset} limit={30} total={data.data?.total||0} onChange={setOffset}/></div>}
  </div>;
}
