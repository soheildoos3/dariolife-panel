import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Boxes, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { authApi } from '../api/auth';
import { Button } from '../components/ui/Button';
import { Field, Input } from '../components/ui/Field';
import { useToast } from '../components/feedback/ToastProvider';
import { useAuth } from '../auth/AuthProvider';
import { ThemeControl } from '../components/ui/ThemeControl';

export function LoginPage() {
  const [bootstrap, setBootstrap] = useState(false);
  const [bootstrapTokenConfigured, setBootstrapTokenConfigured] = useState(false);
  const [emptyDatabase, setEmptyDatabase] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File|null>(null);
  const [restoreApproved, setRestoreApproved] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('مدیر سیستم');
  const [setupToken, setSetupToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();
  const auth = useAuth();

  useEffect(() => {
    let active = true;
    authApi.status()
      .then((x) => {
        if (!active) return;
        setBootstrap(x.required);
        setBootstrapTokenConfigured(x.setup_token_configured);
        setEmptyDatabase(!!x.empty_database);
        setStatusError('');
      })
      .catch((error) => {
        if (!active) return;
        setStatusError(error instanceof Error ? error.message : 'ارتباط با سرویس راه‌اندازی برقرار نشد.');
      });
    return () => { active = false; };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (bootstrap) await authApi.bootstrap({ username: identifier, password, full_name: fullName, setup_token: setupToken });
      else {
        const r = await authApi.login({ identifier, password });
        if (!r.panel_access) {
          toast.error('این حساب برای خرید/سایت معتبر است اما دسترسی پنل ندارد');
          await authApi.logout();
          return;
        }
      }
      await auth.refresh();
    } catch (e) {
      toast.error('ورود ناموفق', e instanceof Error ? e.message : 'خطا');
    } finally {
      setSubmitting(false);
    }
  }

  async function restoreBackup() {
    if (!restoreFile || !restoreApproved || !setupToken.trim() || restoring) return;
    setRestoring(true);
    try {
      await authApi.restoreEmptyBackup(restoreFile,setupToken);
      toast.success('بکاپ بازیابی شد؛ اکنون با حساب مدیر بازیابی‌شده وارد شوید');
      window.location.reload();
    } catch (e) {
      toast.error('بازیابی بکاپ ناموفق بود',e instanceof Error?e.message:'خطا');
    } finally { setRestoring(false); }
  }

  return <div className="min-h-screen min-h-[100dvh] bg-slate-950 p-3 sm:p-6">
    <div className="mx-auto grid min-h-[calc(100dvh-1.5rem)] max-w-6xl overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl sm:min-h-[calc(100dvh-3rem)] lg:grid-cols-[1.05fr_.95fr]">
      <div className="relative hidden overflow-hidden p-10 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="relative">
          <div className="flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-white text-lg font-black text-slate-950">D</span><div><p className="text-xl font-black">Dario</p><p className="text-xs text-slate-400">Operations Panel</p></div></div>
          <h1 className="mt-16 max-w-lg text-4xl font-black leading-[1.5]">مدیریت یکپارچه انبار، کیفیت و گارانتی</h1>
          <p className="mt-5 max-w-xl text-sm leading-8 text-slate-400">پنل عملیاتی برای کنترل دقیق جریان کالا از ورود به انبار تا خروج و خدمات پس از فروش.</p>
        </div>
        <div className="relative grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><Boxes className="h-5 w-5 text-sky-300" /><p className="mt-3 text-sm font-bold">موجودی و خروج</p><p className="mt-1 text-xs leading-6 text-slate-400">رهگیری سریال، مکان و عملیات انبار</p></div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><ShieldCheck className="h-5 w-5 text-emerald-300" /><p className="mt-3 text-sm font-bold">کیفیت و گارانتی</p><p className="mt-1 text-xs leading-6 text-slate-400">فعال‌سازی و رهگیری چرخه خدمات</p></div>
        </div>
      </div>

      <div className="flex items-center justify-center bg-white p-5 sm:p-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-start justify-between gap-3"><div className="flex items-center gap-3 lg:hidden"><span className="grid h-11 w-11 place-items-center rounded-xl bg-slate-950 text-base font-semibold text-white">D</span><div><p className="text-xl font-semibold text-slate-950">Dario</p><p className="text-xs text-slate-400">پنل عملیات</p></div></div><ThemeControl /></div>
          <div className="mb-7">
            <p className="text-2xl font-black text-slate-950 sm:text-3xl">{bootstrap ? 'راه‌اندازی مدیر سیستم' : 'ورود به پنل'}</p>
            <p className="mt-2 text-sm leading-7 text-slate-500">{bootstrap ? 'حساب اولین مدیر را بسازید تا سیستم آماده استفاده شود.' : 'با حساب دارای دسترسی پنل وارد شوید.'}</p>
          </div>
          {statusError && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-7 text-rose-800">وضعیت سرور قابل دریافت نیست: {statusError}</div>}
          {bootstrap && !bootstrapTokenConfigured && <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-7 text-amber-900">توکن راه‌اندازی در بک‌اند تنظیم نشده است. در فایل <b dir="ltr">backend/.env</b> مقدار <b dir="ltr">BOOTSTRAP_TOKEN</b> را با حداقل ۳۲ کاراکتر تنظیم کنید و بک‌اند را Restart کنید.</div>}
          {bootstrap && emptyDatabase && bootstrapTokenConfigured && <div className="mb-5 space-y-3 rounded-2xl border border-sky-200 bg-sky-50 p-4">
            <b className="text-sm text-slate-900">بازیابی اطلاعات از بکاپ روی دیتابیس صفر</b>
            <p className="text-xs leading-7 text-slate-700">اگر داریو را روی دیتابیس کاملاً خالی نصب کرده‌اید، به‌جای ساخت مدیر جدید، فایل بکاپ کامل ZIP را انتخاب کنید. نسخه برنامه باید با فایل بکاپ یکسان باشد.</p>
            <Field label="فایل بکاپ ZIP">
              <Input type="file" accept=".zip,application/zip" onChange={e=>{setRestoreFile(e.target.files?.[0]||null);setRestoreApproved(false)}} />
            </Field>
            <Field label="توکن بازیابی (BOOTSTRAP_TOKEN)">
              <Input type="password" dir="ltr" autoComplete="off" value={setupToken} onChange={e=>setSetupToken(e.target.value)}/>
            </Field>
            <label className="flex items-start gap-2 text-xs leading-6 text-slate-700"><input type="checkbox" checked={restoreApproved} onChange={e=>setRestoreApproved(e.target.checked)} className="mt-1"/>تأیید می‌کنم دیتابیس مقصد کاملاً خالی است و بکاپ متعلق به همین نصب داریو است.</label>
            <Button type="button" className="w-full" variant="secondary" loading={restoring} disabled={!restoreFile||!restoreApproved||!setupToken.trim()} onClick={()=>void restoreBackup()}>بازیابی کامل بکاپ</Button>
          </div>}
          <form onSubmit={submit} className="space-y-4">
            {bootstrap && bootstrapTokenConfigured && <Field label="توکن راه‌اندازی (از backend/.env)" hint="این مقدار باید دقیقاً با BOOTSTRAP_TOKEN تنظیم‌شده در سرور یکسان باشد." required><Input required type="password" autoComplete="off" dir="ltr" value={setupToken} onChange={e=>setSetupToken(e.target.value)} /></Field>}
            {bootstrap && <Field label="نام مدیر" required><Input autoComplete="name" required value={fullName} onChange={(e) => setFullName(e.target.value)} /></Field>}
            <Field label={bootstrap ? 'نام کاربری مدیر' : 'نام کاربری، ایمیل یا تلفن'} hint={!bootstrap ? 'هر کدام که برای حساب ثبت شده باشد قابل استفاده است.' : undefined} required>
              <Input dir="ltr" autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
            </Field>
            <Field label="رمز عبور" hint={bootstrap ? 'برای امنیت حساب، حداقل ۸ نویسه انتخاب کنید.' : undefined} required>
              <div className="relative">
                <Input dir="ltr" className="pl-12" type={showPassword ? 'text' : 'password'} autoComplete={bootstrap ? 'new-password' : 'current-password'} minLength={bootstrap ? 8 : undefined} required value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300" aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}>
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>
            <Button size="lg" className="mt-2 w-full" type="submit" loading={submitting} disabled={bootstrap && !bootstrapTokenConfigured}>
              {bootstrap ? 'ایجاد مدیر و ورود' : 'ورود'}<ArrowLeft className="h-4 w-4" />
            </Button>
          </form>
        </div>
      </div>
    </div>
  </div>;
}
