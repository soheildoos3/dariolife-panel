import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {RotateCcw} from 'lucide-react';
import {adminApi} from '../../api/admin';
import {useToast} from '../feedback/ToastProvider';
import {Button} from '../ui/Button';
import {Field,Textarea} from '../ui/Field';
import {Modal} from '../ui/Modal';
import {dateFa,numberFa} from '../../lib/format';

/** Correction is a reasoned void, never a physical deletion of the delivery event. */
export function TailorDeliveryHistory({workId,workNo,open,onClose,canManage}:{workId:number|null;workNo:string;open:boolean;onClose:()=>void;canManage:boolean}){
  const [correctId,setCorrectId]=useState<number|null>(null);
  const [reason,setReason]=useState('');
  const client=useQueryClient();const toast=useToast();
  const history=useQuery({queryKey:['tailor-events',workId],queryFn:()=>adminApi.workEvents(workId!),enabled:open&&!!workId});
  const correct=useMutation({mutationFn:()=>adminApi.voidWorkEvent(workId!,correctId!,reason.trim()),onSuccess:async()=>{
    await Promise.all([client.invalidateQueries({queryKey:['tailor-events',workId]}),client.invalidateQueries({queryKey:['tailor-works']}),client.invalidateQueries({queryKey:['tailor-stats']}),client.invalidateQueries({queryKey:['tailor-monthly']})]);
    toast.success('ثبت اشتباه با حفظ سابقه اصلاح شد');setCorrectId(null);setReason('');
  },onError:e=>toast.error('اصلاح مجاز نیست',e instanceof Error?e.message:'ابتدا وضعیت QC را بررسی کنید')});
  return <Modal open={open} onClose={()=>{setCorrectId(null);setReason('');onClose()}} title={`سوابق تحویل · ${workNo}`} description="تحویل‌ها پاک نمی‌شوند؛ ثبت اشتباه با دلیل باطل می‌شود تا آمار صحیح شود و تاریخچه باقی بماند.">
    <div className="space-y-3">
      {history.isLoading&&<p className="text-sm text-slate-500">در حال دریافت سوابق...</p>}
      {history.isError&&<p className="text-sm text-rose-700">خطا در دریافت سوابق: {history.error instanceof Error?history.error.message:''}</p>}
      {!history.isLoading&&!history.data?.length&&<p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">هنوز تحویلی ثبت نشده است.</p>}
      {history.data?.map(e=><div key={e.id} className={`rounded-xl border p-3 ${e.voided_at?'border-slate-200 bg-slate-50 opacity-70':'border-slate-200'}`}>
        <div className="flex flex-wrap justify-between gap-2"><b className="text-sm">{dateFa(e.recorded_at)}</b><span className={`text-xs font-bold ${e.voided_at?'text-rose-700':'text-emerald-700'}`}>{e.voided_at?'باطل شده':'معتبر'}</span></div>
        <div className="mt-2 grid grid-cols-3 gap-2 text-xs"><span>سالم: <b>{numberFa(e.delivered_good)}</b></span><span>اصلاحی: <b>{numberFa(e.returned_for_fix)}</b></span><span>خراب: <b>{numberFa(e.damaged)}</b></span></div>
        {e.notes&&<p className="mt-2 text-xs text-slate-500">توضیح: {e.notes}</p>}
        {e.voided_at&&<p className="mt-2 text-xs text-rose-700">دلیل ابطال: {e.void_reason}</p>}
        {canManage&&!e.voided_at&&<div className="mt-3">{correctId===e.id?<div className="space-y-2"><Field label="دلیل اصلاح (اجباری)"><Textarea required value={reason} onChange={x=>setReason(x.target.value)} placeholder="مثلاً تعداد به‌اشتباه وارد شده است"/></Field><div className="flex gap-2"><Button size="sm" variant="danger" loading={correct.isPending} disabled={reason.trim().length<5} onClick={()=>correct.mutate()}>تأیید ابطال ثبت</Button><Button size="sm" variant="secondary" onClick={()=>{setCorrectId(null);setReason('')}}>انصراف</Button></div></div>:<Button size="sm" variant="secondary" onClick={()=>setCorrectId(e.id)}><RotateCcw className="h-4 w-4"/>اصلاح این تحویل</Button>}</div>}
      </div>)}
      <p className="text-xs leading-6 text-slate-500">اگر محصولات تحویل‌شده وارد QC شده باشند، اصلاح خودکار مسدود می‌شود تا موجودی و سوابق کنترل کیفیت ناسازگار نشوند.</p>
    </div>
  </Modal>;
}
