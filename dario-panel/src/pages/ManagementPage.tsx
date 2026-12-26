import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {CalendarRange,DatabaseBackup,FileSpreadsheet,FileText,PackagePlus,Plus,Pencil,Warehouse} from 'lucide-react';
import {adminApi} from '../api/admin';
import {apiRequest} from '../lib/api';
import {moneyFa,numberFa} from '../lib/format';
import {usersApi} from '../api/users';
import type {EmployeeProfile,Role,SalesChannel} from '../api/types';
import {useAuth} from '../auth/AuthProvider';
import {useToast} from '../components/feedback/ToastProvider';
import {Button} from '../components/ui/Button';
import {Card,PageHeader} from '../components/ui/Page';
import {Field,Input,Select,Switch,Textarea} from '../components/ui/Field';
import {Modal} from '../components/ui/Modal';
import {Tabs} from '../components/ui/Tabs';
import {EmptyState,ErrorState,LoadingState} from '../components/ui/States';

type Tab='roles'|'channels'|'hr'|'system';
export function ManagementPage(){
  const {can,auth}=useAuth();
  const isAdmin=!!auth&&(auth.user.is_superuser||auth.user.role?.code==='admin');
  const tabs=useMemo(()=>[
    ...(isAdmin?[{id:'roles' as Tab,label:'نقش‌ها و دسترسی'}]:[]),
    ...(can('channels.manage')?[{id:'channels' as Tab,label:'پلتفرم‌های فروش'}]:[]),
    ...(can('hr.manage')?[{id:'hr' as Tab,label:'منابع انسانی'}]:[]),
    ...(isAdmin?[{id:'system' as Tab,label:'گزارش و پشتیبان'}]:[]),
  ],[can,isAdmin]);
  const [tab,setTab]=useState<Tab>((tabs[0]?.id||'roles') as Tab);
  const current=tabs.some(x=>x.id===tab)?tab:(tabs[0]?.id||'roles');
  return <div className="space-y-6"><PageHeader title="تنظیمات سازمانی" description="Master data سازمان؛ این بخش‌ها قابل ویرایش‌اند و تاریخچه عملیاتی دست‌نخورده می‌ماند."/>{tabs.length>0&&<Tabs value={current} onChange={setTab} items={tabs}/>} {current==='roles'?<Roles/>:current==='channels'?<Channels/>:current==='hr'?<HR/>:current==='system'?<SystemTools/>:null}</div>
}

function Roles(){
  const q=useQuery({queryKey:['roles'],queryFn:adminApi.roles}); const perms=useQuery({queryKey:['permissions'],queryFn:adminApi.permissions}); const qc=useQueryClient(); const toast=useToast();
  const [editing,setEditing]=useState<Role|null>(null); const [open,setOpen]=useState(false); const [f,setF]=useState({code:'',name:'',permission_ids:[] as number[]});
  function start(r?:Role){setEditing(r||null);setF(r?{code:r.code,name:r.name,permission_ids:r.permissions.map(p=>p.id)}:{code:'',name:'',permission_ids:[]});setOpen(true)}
  const m=useMutation({mutationFn:()=>editing?adminApi.updateRole(editing.id,{name:f.name,permission_ids:f.permission_ids}):adminApi.createRole(f),onSuccess:async()=>{await qc.invalidateQueries({queryKey:['roles']});setOpen(false);toast.success('نقش ذخیره شد')},onError:e=>toast.error('ذخیره نقش ناموفق',e instanceof Error?e.message:'')});
  return <><Card><div className="flex items-center justify-between border-b p-5"><div><b>نقش‌ها</b><p className="text-xs text-slate-500">دسترسی منو و API از permission همین نقش محاسبه می‌شود.</p></div><Button onClick={()=>start()}><Plus className="h-4 w-4"/>نقش جدید</Button></div><div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">{q.data?.map(r=><div key={r.id} className="rounded-2xl border p-4"><div className="flex justify-between"><div><p className="font-black">{r.name}</p><p className="text-xs text-slate-500">{r.code}</p></div><Button variant="ghost" onClick={()=>start(r)}><Pencil className="h-4 w-4"/></Button></div><div className="mt-3 flex flex-wrap gap-1">{r.permissions.map(p=><span key={p.id} className="rounded-lg bg-slate-100 px-2 py-1 text-[11px]">{p.name}</span>)}</div></div>)}</div></Card><Modal open={open} onClose={()=>setOpen(false)} title={editing?'ویرایش نقش':'نقش جدید'}><form onSubmit={(e:FormEvent)=>{e.preventDefault();m.mutate()}} className="space-y-4"><Field label="کد نقش" hint="شناسه فنی ثابت؛ انگلیسی و بدون فاصله، مثل warehouse_manager. بعداً تغییرش ندهید."><Input disabled={!!editing} required dir="ltr" value={f.code} onChange={e=>setF({...f,code:e.target.value})}/></Field><Field label="نام نقش"><Input required value={f.name} onChange={e=>setF({...f,name:e.target.value})}/></Field><div className="grid max-h-80 gap-2 overflow-auto">{perms.data?.map(p=><label key={p.id} className="flex items-center gap-2 rounded-xl border p-2 text-sm"><input type="checkbox" checked={f.permission_ids.includes(p.id)} onChange={e=>setF({...f,permission_ids:e.target.checked?[...f.permission_ids,p.id]:f.permission_ids.filter(x=>x!==p.id)})}/>{p.name}</label>)}</div><Button className="w-full" loading={m.isPending}>ذخیره نقش</Button></form></Modal></>
}

function Channels(){
  const q=useQuery({queryKey:['channels'],queryFn:adminApi.channels}); const qc=useQueryClient(); const toast=useToast();
  const [editing,setEditing]=useState<SalesChannel|null>(null); const [open,setOpen]=useState(false); const [f,setF]=useState({code:'',name:'',is_active:true,notes:''});
  function start(c?:SalesChannel){setEditing(c||null);setF(c?{code:c.code,name:c.name,is_active:c.is_active,notes:c.notes||''}:{code:'',name:'',is_active:true,notes:''});setOpen(true)}
  const m=useMutation({mutationFn:()=>editing?adminApi.updateChannel(editing.id,{name:f.name,is_active:f.is_active,notes:f.notes||null}):adminApi.createChannel(f),onSuccess:async()=>{await qc.invalidateQueries({queryKey:['channels']});setOpen(false);toast.success('کانال ذخیره شد')}});
  return <><Card><div className="flex justify-between border-b p-5"><div><b>کانال‌های خروج و فروش</b><p className="text-xs text-slate-500">مثل فروش مستقیم، باسلام، دیجی‌کالا و هر کانال جدید.</p></div><Button onClick={()=>start()}><Plus className="h-4 w-4"/>کانال جدید</Button></div><div className="divide-y">{q.data?.map(c=><div className="flex items-center justify-between p-4" key={c.id}><div><b>{c.name}</b><p className="text-xs text-slate-500">{c.code} · {c.notes||'بدون توضیح'}</p></div><div className="flex items-center gap-2"><span className={c.is_active?'text-emerald-600':'text-slate-400'}>{c.is_active?'فعال':'غیرفعال'}</span><Button variant="ghost" onClick={()=>start(c)}><Pencil className="h-4 w-4"/></Button></div></div>)}</div></Card><Modal open={open} onClose={()=>setOpen(false)} title={editing?'ویرایش کانال':'کانال جدید'}><form onSubmit={(e:FormEvent)=>{e.preventDefault();m.mutate()}} className="space-y-4"><Field label="کد کانال" hint="شناسه فنی ثابت مثل digikala یا basalam؛ نام نمایشی می‌تواند فارسی باشد."><Input disabled={!!editing} required dir="ltr" value={f.code} onChange={e=>setF({...f,code:e.target.value})}/></Field><Field label="نام"><Input required value={f.name} onChange={e=>setF({...f,name:e.target.value})}/></Field><Field label="توضیح"><Textarea value={f.notes} onChange={e=>setF({...f,notes:e.target.value})}/></Field><Switch checked={f.is_active} onChange={v=>setF({...f,is_active:v})} label="فعال"/><Button className="w-full" loading={m.isPending}>ذخیره</Button></form></Modal></>
}


type ReportKind='inventory'|'items'|'movements'|'sales'|'inbound';
type InboundReportRow={
  name:string;code_or_variant:string;warehouse:string;location:string;source_or_supplier:string;reference:string;
  quantity:number|string;unit:string;events:number;total_cost:string|null;first_event_at:string|null;last_event_at:string|null;
};
type InboundReportResponse={
  date_from:string; date_to:string;
  summary:{
    products:{total_quantity:number;movement_count:number;product_count:number;variant_count:number;by_source:Array<{source:string;quantity:number;events:number}>};
    materials:{receipt_count:number;purchase_count:number;material_count:number;total_amount:string;quantity_by_unit:Array<{unit:string;quantity:string}>};
  };
  product_items:InboundReportRow[];
  material_items:InboundReportRow[];
};
const jalaliFormatter=new Intl.DateTimeFormat('en-US-u-ca-persian',{year:'numeric',month:'numeric',day:'numeric',timeZone:'UTC'});
function jalaliParts(iso:string){const [y,m,d]=iso.split('-').map(Number);return Object.fromEntries(jalaliFormatter.formatToParts(new Date(Date.UTC(y,m-1,d,12))).map(x=>[x.type,x.value]));}
function isoFromJalali(year:number,month:number,day:number):string|null{
  const target=year*10000+month*100+day,dayMs=86400000;
  let low=Math.floor(Date.UTC(year+620,0,1,12)/dayMs),high=Math.floor(Date.UTC(year+623,0,1,12)/dayMs);
  while(low<=high){const mid=Math.floor((low+high)/2),dt=new Date(mid*dayMs),p=jalaliParts(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth()+1).padStart(2,'0')}-${String(dt.getUTCDate()).padStart(2,'0')}`),value=Number(p.year)*10000+Number(p.month)*100+Number(p.day);if(value===target)return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth()+1).padStart(2,'0')}-${String(dt.getUTCDate()).padStart(2,'0')}`;if(value<target)low=mid+1;else high=mid-1;}
  return null;
}
function tehranTodayIso(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`;}
function defaultInboundRange(){const today=tehranTodayIso(),p=jalaliParts(today),start=isoFromJalali(Number(p.year),Number(p.month),1);return {from:start||today,to:today};}
function jalaliDisplay(iso:string){if(!iso)return '';const p=jalaliParts(iso);return `${p.year}/${String(p.month).padStart(2,'0')}/${String(p.day).padStart(2,'0')}`;}
const inboundDateTimeFormatter=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Tehran'});
function inboundDateTimeFa(value:string|null){if(!value)return '—';const parsed=new Date(value);return Number.isNaN(parsed.getTime())?value:inboundDateTimeFormatter.format(parsed);}
function JalaliReportDate({label,value,onChange}:{label:string;value:string;onChange:(v:string)=>void}){
  const [draft,setDraft]=useState(jalaliDisplay(value));const [invalid,setInvalid]=useState(false);
  useEffect(()=>{if(value){setDraft(jalaliDisplay(value));setInvalid(false);}},[value]);
  function change(raw:string){setDraft(raw);const normalized=raw.replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));const m=normalized.trim().match(/^(\d{4})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{1,2})$/);const iso=m?isoFromJalali(Number(m[1]),Number(m[2]),Number(m[3])):null;setInvalid(!iso);onChange(iso||'');}
  return <Field label={label}><Input dir="ltr" inputMode="numeric" placeholder="۱۴۰۵/۰۱/۰۱" value={draft} aria-invalid={invalid} onChange={e=>change(e.target.value)}/>{invalid&&<span className="mt-1 block text-[11px] text-rose-600">تاریخ شمسی معتبر وارد کن.</span>}</Field>;
}
function SystemTools(){
  const toast=useToast();
  const [report,setReport]=useState<ReportKind>('inventory');
  const [busy,setBusy]=useState<string|null>(null);
  const initialRange=useMemo(defaultInboundRange,[]);
  const [dateFrom,setDateFrom]=useState(initialRange.from);
  const [dateTo,setDateTo]=useState(initialRange.to);
  const reportLabels:Record<ReportKind,string>={inventory:'موجودی فعلی انبار',items:'واحدهای فیزیکی و QR',movements:'کاردکس و گردش موجودی',sales:'فروش',inbound:'ورود کالا در بازه زمانی'};
  const validInboundRange=!!dateFrom&&!!dateTo&&dateFrom<=dateTo;
  const inboundQuery=useQuery({
    queryKey:['system','inbound-report',dateFrom,dateTo],
    queryFn:()=>apiRequest<InboundReportResponse>(`/system/reports/inbound/summary?${new URLSearchParams({date_from:dateFrom,date_to:dateTo}).toString()}`),
    enabled:report==='inbound'&&validInboundRange,
    staleTime:30_000,
  });
  async function exportFile(format:'xlsx'|'pdf'){
    if(report==='inbound'&&!validInboundRange){toast.error('بازه زمانی معتبر نیست','تاریخ شروع و پایان را بررسی کن.');return;}
    const key=`${report}-${format}`;setBusy(key);
    try{const params=report==='inbound'?{date_from:dateFrom,date_to:dateTo}:undefined;const name=await adminApi.exportReport(report,format,params);toast.success(`فایل ${name} آماده شد`)}
    catch(e){toast.error('خروجی گزارش ناموفق',e instanceof Error?e.message:'')}
    finally{setBusy(null)}
  }
  async function backup(){
    setBusy('backup');
    try{const name=await adminApi.backupDatabase();toast.success(`پشتیبان دیتابیس دانلود شد: ${name}`)}
    catch(e){toast.error('تهیه پشتیبان ناموفق',e instanceof Error?e.message:'')}
    finally{setBusy(null)}
  }
  async function backupOnlyDatabase(){
    setBusy('backup-database-only');
    try{const name=await adminApi.backupDatabaseOnly();toast.success(`بکاپ اطلاعات دیتابیس دانلود شد: ${name}`)}
    catch(e){toast.error('تهیه بکاپ دیتابیس ناموفق',e instanceof Error?e.message:'')}
    finally{setBusy(null)}
  }
  const inbound=inboundQuery.data;
  return <div className="grid gap-5 xl:grid-cols-2">
    <Card className="p-5"><div className="mb-5"><b className="text-base">خروجی گزارش‌ها</b><p className="mt-1 text-xs leading-6 text-slate-500">گزارش را انتخاب کن، در صورت نیاز بازه زمانی بده و خروجی Excel یا PDF بگیر.</p></div><div className="space-y-4">
      <Field label="نوع گزارش"><Select value={report} onChange={e=>setReport(e.target.value as ReportKind)}>{(Object.keys(reportLabels) as ReportKind[]).map(key=><option key={key} value={key}>{reportLabels[key]}</option>)}</Select></Field>
      {report==='inbound'&&<div className="space-y-3 rounded-2xl border border-sky-100 bg-sky-50/60 p-4"><div className="flex items-center gap-2 text-sm font-bold text-sky-950"><CalendarRange className="h-4 w-4"/>بازه گزارش ورود کالا</div><div className="grid gap-3 sm:grid-cols-2"><JalaliReportDate label="از تاریخ (شمسی)" value={dateFrom} onChange={setDateFrom}/><JalaliReportDate label="تا تاریخ (شمسی)" value={dateTo} onChange={setDateTo}/></div>{dateFrom&&dateTo&&dateFrom>dateTo&&<p className="text-xs text-rose-600">تاریخ شروع نباید بعد از تاریخ پایان باشد.</p>}<p className="text-[11px] leading-5 text-slate-600">مبنای گزارش تاریخ واقعی ورود به وقت تهران است. موجودی اول دوره و انتقال داخلی انبارها ورود جدید نیستند؛ مقادیر مواد اولیه نیز به تفکیک واحد خودشان نمایش داده می‌شوند.</p></div>}
      <div className="grid gap-3 sm:grid-cols-2"><Button variant="secondary" loading={busy===`${report}-xlsx`} disabled={!!busy&&busy!==`${report}-xlsx`||(report==='inbound'&&!validInboundRange)} onClick={()=>void exportFile('xlsx')}><FileSpreadsheet className="h-4 w-4"/>خروجی Excel</Button><Button variant="secondary" loading={busy===`${report}-pdf`} disabled={!!busy&&busy!==`${report}-pdf`||(report==='inbound'&&!validInboundRange)} onClick={()=>void exportFile('pdf')}><FileText className="h-4 w-4"/>خروجی PDF</Button></div>
    </div></Card>
    <Card className="p-5"><div className="mb-5"><b className="text-base">پشتیبان دیتابیس</b><p className="mt-1 text-xs leading-6 text-slate-500">بکاپ ZIP شامل همه جدول‌های برنامه، داده‌ها، اطلاعات ساختار، شماره‌های ترتیبی و تصاویر محلی است. به ابزارهای pg_dump یا پوشه scripts نیاز ندارد. فایل را خارج از سرور نگه دارید.</p></div><div className="rounded-2xl bg-amber-50 p-4 text-xs leading-6 text-amber-900">این بخش فقط برای مدیر کل فعال است. قبل از migration، تغییرات بزرگ یا پاک‌سازی داده‌ها یک نسخه پشتیبان جدید بگیرید.</div><div className="mt-4 space-y-3">
      <Button className="w-full" loading={busy==='backup'} disabled={!!busy&&busy!=='backup'} onClick={()=>void backup()}><DatabaseBackup className="h-4 w-4"/>دانلود بکاپ کامل (دیتابیس + تصاویر)</Button>
      <Button variant="secondary" className="w-full" loading={busy==='backup-database-only'} disabled={!!busy&&busy!=='backup-database-only'} onClick={()=>void backupOnlyDatabase()}><DatabaseBackup className="h-4 w-4"/>دانلود بکاپ فقط دیتابیس (یک فایل SQL)</Button>
      <p className="text-xs leading-6 text-slate-500">گزینه دوم یک فایل SQL شامل ساختار جدول‌ها، داده‌ها، روابط و شناسه‌های دیتابیس است؛ تصاویر را شامل نمی‌شود. برای واردکردن آن، از Query Tool در pgAdmin روی دیتابیس PostgreSQL کاملاً خالی استفاده کن. برای بازیابی از داخل پنل داریو، گزینه ZIP بالایی مناسب است.</p>
    </div></Card>
    {report==='inbound'&&<Card className="p-5 xl:col-span-2"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2 font-bold"><PackagePlus className="h-5 w-5 text-emerald-600"/>گزارش ورود کالا و مواد اولیه</div><p className="mt-1 text-xs text-slate-500">ورود محصولات به موجودی و رسید خرید مواد اولیه، هرکدام با جمع مستقل و بر اساس تاریخ واقعی دریافت.</p></div><span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-600">{validInboundRange?`${jalaliDisplay(dateFrom)} تا ${jalaliDisplay(dateTo)}`:'بازه نامعتبر'}</span></div>
      {!validInboundRange?<EmptyState title="بازه زمانی را اصلاح کن" description="برای نمایش گزارش، تاریخ شروع و پایان شمسی معتبر و مرتب انتخاب کن."/>:inboundQuery.isLoading?<LoadingState label="در حال محاسبه ورود کالا در بازه انتخاب‌شده…"/>:inboundQuery.isError?<ErrorState error={inboundQuery.error} onRetry={()=>void inboundQuery.refetch()}/>:inbound&&<>
        <div className="space-y-6">
          <section className="space-y-3">
            <div className="flex items-center gap-2"><PackagePlus className="h-4 w-4 text-emerald-600"/><h3 className="text-sm font-extrabold text-slate-800">ورود محصولات به موجودی</h3></div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
              {label:'مجموع تعداد ورود',value:numberFa(inbound.summary.products.total_quantity),icon:PackagePlus},
              {label:'دفعات ثبت ورود',value:numberFa(inbound.summary.products.movement_count),icon:CalendarRange},
              {label:'تعداد محصولات',value:numberFa(inbound.summary.products.product_count),icon:Warehouse},
              {label:'تعداد تنوع‌ها',value:numberFa(inbound.summary.products.variant_count),icon:FileSpreadsheet},
            ].map(item=>{const Icon=item.icon;return <div key={item.label} className="rounded-2xl border border-slate-100 bg-slate-50 p-4"><div className="flex items-center justify-between text-xs text-slate-500"><span>{item.label}</span><Icon className="h-4 w-4 text-slate-500"/></div><div className="mt-2 text-2xl font-black tabular-nums text-slate-900">{item.value}</div></div>})}</div>
            {inbound.summary.products.by_source.length>0&&<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{inbound.summary.products.by_source.map(source=><div key={source.source} className="rounded-xl border border-slate-100 p-3"><p className="text-xs text-slate-500">{source.source}</p><p className="mt-1 text-lg font-extrabold">{numberFa(source.quantity)} <span className="text-xs font-medium text-slate-500">عدد</span></p><p className="mt-1 text-[11px] text-slate-500">{numberFa(source.events)} نوبت ثبت ورود</p></div>)}</div>}
            <div className="overflow-x-auto rounded-xl border border-slate-100"><table className="min-w-[1050px] w-full text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3 text-right">محصول / تنوع</th><th>انبار و مکان</th><th>منبع ورود</th><th>تعداد</th><th>دفعات</th><th>اولین ورود</th><th>آخرین ورود</th></tr></thead><tbody className="divide-y divide-slate-100">{inbound.product_items.map((item,index)=><tr key={`${item.name}-${item.code_or_variant}-${item.warehouse}-${item.location}-${item.source_or_supplier}-${index}`} className="hover:bg-slate-50/70"><td className="p-3"><b>{item.name}</b><p className="mt-1 text-xs text-slate-500">{item.code_or_variant}</p></td><td className="text-center"><b>{item.warehouse}</b><p className="mt-1 text-xs text-slate-500">{item.location}</p></td><td className="text-center text-xs">{item.source_or_supplier}</td><td className="text-center font-extrabold">{numberFa(item.quantity)}</td><td className="text-center">{numberFa(item.events)}</td><td className="text-center text-xs">{inboundDateTimeFa(item.first_event_at)}</td><td className="text-center text-xs">{inboundDateTimeFa(item.last_event_at)}</td></tr>)}{!inbound.product_items.length&&<tr><td colSpan={7} className="p-6"><EmptyState title="ورود محصولی در این بازه ثبت نشده" description="ورود مستقیم یا ورود پس از کنترل کیفیت در بازه انتخاب‌شده پیدا نشد."/></td></tr>}</tbody></table></div>
          </section>
          <section className="space-y-3 border-t border-slate-100 pt-5">
            <div className="flex items-center gap-2"><Warehouse className="h-4 w-4 text-violet-600"/><h3 className="text-sm font-extrabold text-slate-800">رسید خرید مواد اولیه از تأمین‌کنندگان</h3></div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
              {label:'تعداد رسیدهای ثبت‌شده',value:numberFa(inbound.summary.materials.receipt_count)},
              {label:'سفارش‌های خرید',value:numberFa(inbound.summary.materials.purchase_count)},
              {label:'انواع مواد دریافت‌شده',value:numberFa(inbound.summary.materials.material_count)},
              {label:'ارزش کل مواد دریافت‌شده',value:`${moneyFa(inbound.summary.materials.total_amount)} تومان`},
            ].map(item=><div key={item.label} className="rounded-2xl border border-violet-100 bg-violet-50/40 p-4"><p className="text-xs text-slate-500">{item.label}</p><p className="mt-2 text-xl font-black tabular-nums text-slate-900">{item.value}</p></div>)}</div>
            {inbound.summary.materials.quantity_by_unit.length>0&&<div className="flex flex-wrap gap-2">{inbound.summary.materials.quantity_by_unit.map(item=><span key={item.unit} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"><b>{numberFa(item.quantity)}</b> {item.unit}</span>)}</div>}
            <div className="overflow-x-auto rounded-xl border border-slate-100"><table className="min-w-[1100px] w-full text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3 text-right">ماده اولیه / کد</th><th>تأمین‌کننده</th><th>سفارش / شماره رسید</th><th>انبار و مکان</th><th>مقدار دریافتی</th><th>ارزش رسید</th><th>تاریخ دریافت</th></tr></thead><tbody className="divide-y divide-slate-100">{inbound.material_items.map((item,index)=><tr key={`${item.name}-${item.reference}-${index}`} className="hover:bg-slate-50/70"><td className="p-3"><b>{item.name}</b><p className="mt-1 text-xs text-slate-500">{item.code_or_variant}</p></td><td className="text-center">{item.source_or_supplier}</td><td className="text-center text-xs" dir="ltr">{item.reference}</td><td className="text-center"><b>{item.warehouse}</b><p className="mt-1 text-xs text-slate-500">{item.location}</p></td><td className="text-center font-extrabold">{numberFa(item.quantity)} {item.unit}</td><td className="text-center">{item.total_cost?`${moneyFa(item.total_cost)} تومان`:'—'}</td><td className="text-center text-xs">{inboundDateTimeFa(item.first_event_at)}</td></tr>)}{!inbound.material_items.length&&<tr><td colSpan={7} className="p-6"><EmptyState title="رسید مواد اولیه‌ای در این بازه ثبت نشده" description="فقط رسیدهای واقعی ثبت‌شده در فرآیند خرید و دریافت کالا نمایش داده می‌شوند."/></td></tr>}</tbody></table></div>
          </section>
        </div>
      </>}
    </Card>}
  </div>;
}

function HR(){
  const {can}=useAuth(); const canUsers=can('users.view');
  const employees=useQuery({queryKey:['hr'],queryFn:adminApi.employees}); const users=useQuery({queryKey:['users'],queryFn:()=>usersApi.list(),enabled:canUsers}); const qc=useQueryClient(); const toast=useToast();
  const [editing,setEditing]=useState<EmployeeProfile|null>(null); const [open,setOpen]=useState(false); const [f,setF]=useState({user_id:0,personnel_code:'',department:'',job_title:'',hire_date:'',national_id:'',address:'',emergency_phone:''});
  function start(e?:EmployeeProfile){setEditing(e||null);setF(e?{user_id:e.user_id,personnel_code:e.personnel_code,department:e.department||'',job_title:e.job_title||'',hire_date:e.hire_date||'',national_id:e.national_id||'',address:e.address||'',emergency_phone:e.emergency_phone||''}:{user_id:0,personnel_code:'',department:'',job_title:'',hire_date:'',national_id:'',address:'',emergency_phone:''});setOpen(true)}
  const m=useMutation({mutationFn:()=>editing?adminApi.updateEmployee(editing.id,{department:f.department||null,job_title:f.job_title||null,hire_date:f.hire_date||null,national_id:f.national_id||null,address:f.address||null,emergency_phone:f.emergency_phone||null}):adminApi.createEmployee({...f,hire_date:f.hire_date||null}),onSuccess:async()=>{await qc.invalidateQueries({queryKey:['hr']});setOpen(false);toast.success('پرونده پرسنلی ذخیره شد')}});
  return <>{!canUsers&&<div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">برای ساخت پرونده جدید، دسترسی مشاهده کاربران لازم است. پرونده‌های موجود همچنان قابل ویرایش‌اند.</div>}<Card><div className="flex justify-between border-b p-5"><div><b>پرونده منابع انسانی</b><p className="text-xs text-slate-500">حساب ورود فقط توسط مدیر ساخته می‌شود؛ HR پرونده پرسنلی را مدیریت می‌کند.</p></div>{canUsers?<Button onClick={()=>start()}><Plus className="h-4 w-4"/>پرونده جدید</Button>:undefined}</div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-3 text-right">کارمند</th><th>کد پرسنلی</th><th>واحد</th><th>سمت</th><th></th></tr></thead><tbody>{employees.data?.map(e=><tr key={e.id} className="border-t"><td className="p-3">{users.data?.find(u=>u.id===e.user_id)?.full_name||`کاربر #${e.user_id}`}</td><td className="text-center">{e.personnel_code}</td><td className="text-center">{e.department||'—'}</td><td className="text-center">{e.job_title||'—'}</td><td><Button variant="ghost" onClick={()=>start(e)}><Pencil className="h-4 w-4"/></Button></td></tr>)}</tbody></table></div></Card><Modal open={open} onClose={()=>setOpen(false)} title={editing?'ویرایش پرونده':'پرونده پرسنلی'}><form onSubmit={(e:FormEvent)=>{e.preventDefault();m.mutate()}} className="space-y-4"><Field label="کاربر"><Select disabled={!!editing} required value={f.user_id||''} onChange={e=>setF({...f,user_id:Number(e.target.value)})}><option value="">انتخاب کاربر</option>{users.data?.filter(u=>u.user_type==='employee').map(u=><option key={u.id} value={u.id}>{u.full_name}{u.username?` · @${u.username}`:u.phone?` · ${u.phone}`:''}</option>)}</Select></Field><Field label="کد پرسنلی"><Input disabled={!!editing} required value={f.personnel_code} onChange={e=>setF({...f,personnel_code:e.target.value})}/></Field><Field label="واحد"><Input value={f.department} onChange={e=>setF({...f,department:e.target.value})}/></Field><Field label="سمت"><Input value={f.job_title} onChange={e=>setF({...f,job_title:e.target.value})}/></Field><Field label="تاریخ استخدام"><Input type="date" value={f.hire_date} onChange={e=>setF({...f,hire_date:e.target.value})}/></Field><Field label="شماره تماس اضطراری"><Input value={f.emergency_phone} onChange={e=>setF({...f,emergency_phone:e.target.value})}/></Field><Field label="آدرس"><Textarea value={f.address} onChange={e=>setF({...f,address:e.target.value})}/></Field><Button className="w-full" loading={m.isPending}>ذخیره</Button></form></Modal></>
}
