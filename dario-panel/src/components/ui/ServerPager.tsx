import {Button} from './Button';
import {numberFa} from '../../lib/format';
export function ServerPager({offset,limit,total,onChange}:{offset:number;limit:number;total:number;onChange:(offset:number)=>void}){
  const pages=Math.max(1,Math.ceil(total/limit));const page=Math.floor(offset/limit)+1;
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs text-slate-600" dir="rtl">
    <span>{numberFa(total)} رکورد · نمایش {total?numberFa(offset+1):'۰'} تا {numberFa(Math.min(offset+limit,total))} · صفحه {numberFa(page)} از {numberFa(pages)}</span>
    <div className="flex items-center gap-2">
      <Button variant="secondary" size="sm" type="button" disabled={offset===0} onClick={()=>onChange(0)}>اول</Button>
      <Button variant="secondary" size="sm" type="button" disabled={offset===0} onClick={()=>onChange(Math.max(0,offset-limit))}>قبلی</Button>
      <Button variant="secondary" size="sm" type="button" disabled={page>=pages} onClick={()=>onChange(offset+limit)}>بعدی</Button>
      <Button variant="secondary" size="sm" type="button" disabled={page>=pages} onClick={()=>onChange((pages-1)*limit)}>آخر</Button>
    </div>
  </div>;
}
