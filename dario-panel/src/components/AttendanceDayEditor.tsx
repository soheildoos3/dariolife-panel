import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CheckCircle2, Clock3, Pencil, Plus, Trash2 } from 'lucide-react';
import { attendanceApi, type AttendanceRecordPayload } from '../api/attendance';
import {
  attendanceSegmentApi,
  type AttendanceSegmentEntry,
  type AttendanceSegmentKind,
} from '../api/workforce';
import type { AttendanceDailyRow } from '../api/types';
import { useToast } from './feedback/ToastProvider';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Field, Input, Select, Textarea } from './ui/Field';
import { Modal } from './ui/Modal';
import { ErrorState, LoadingState } from './ui/States';
import { dateFa } from '../lib/format';

type DayAction = 'present' | 'absent' | 'paid_leave' | 'unpaid_leave' | 'hourly_leave' | 'mission' | 'holiday';

const kindLabels: Record<AttendanceSegmentKind, string> = {
  work: 'کارکرد',
  paid_leave: 'مرخصی با حقوق',
  unpaid_leave: 'مرخصی بدون حقوق',
  mission: 'مأموریت',
  break: 'استراحت / خروج شخصی',
};

const actionOptions: { value: DayAction; label: string; description: string }[] = [
  { value: 'present', label: 'حاضر', description: 'ثبت ساعت واقعی کارکرد' },
  { value: 'absent', label: 'غایب', description: 'غیبت کامل در این روز' },
  { value: 'paid_leave', label: 'مرخصی با حقوق', description: 'مرخصی روزانه' },
  { value: 'unpaid_leave', label: 'مرخصی بدون حقوق', description: 'مرخصی روزانه' },
  { value: 'hourly_leave', label: 'مرخصی ساعتی', description: 'ثبت بازه کوتاه با یا بدون حقوق' },
  { value: 'mission', label: 'مأموریت', description: 'مأموریت در ساعات موظفی' },
  { value: 'holiday', label: 'تعطیل رسمی', description: 'تعطیلی موردی برای این روز' },
];

const timeZone = import.meta.env.VITE_ATTENDANCE_TIMEZONE || 'Asia/Tehran';

function localClock(value: string | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));
}

function segmentRange(item: AttendanceSegmentEntry) {
  const start = localClock(item.start_at) || '—';
  const end = item.end_at ? localClock(item.end_at) || '—' : 'پایان ثبت نشده';
  return `${start} تا ${end}`;
}

function durationText(item: AttendanceSegmentEntry) {
  if (!item.end_at) return 'بازه باز';
  const minutes = Math.max(0, Math.floor((new Date(item.end_at).getTime() - new Date(item.start_at).getTime()) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours.toLocaleString('fa-IR')} ساعت و ${rest.toLocaleString('fa-IR')} دقیقه`;
  if (hours) return `${hours.toLocaleString('fa-IR')} ساعت`;
  return `${rest.toLocaleString('fa-IR')} دقیقه`;
}

export function AttendanceDayEditor({ row, date, onClose }: { row: AttendanceDailyRow | null; date: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [action, setAction] = useState<DayAction>('present');
  const [hourlyKind, setHourlyKind] = useState<'paid_leave' | 'unpaid_leave'>('paid_leave');
  const [kind, setKind] = useState<AttendanceSegmentKind>('work');
  const [start, setStart] = useState('08:00');
  const [end, setEnd] = useState('17:00');
  const [notes, setNotes] = useState('');
  const [editId, setEditId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [voidId, setVoidId] = useState<number | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [checkoutTime, setCheckoutTime] = useState('17:00');

  const segmentsQuery = useQuery({
    queryKey: ['attendance', 'segments', row?.user_id, date],
    queryFn: () => attendanceSegmentApi.segments(row!.user_id, date, date),
    enabled: !!row,
  });
  const segments = segmentsQuery.data || [];
  const openSegment = useMemo(() => segments.find((item) => item.kind === 'work' && !item.end_at) || null, [segments]);
  const hasLegacyOpenRecord = !!row?.record?.check_in_at && !row.record.check_out_at && !openSegment;
  const hasOpenWork = !!openSegment || hasLegacyOpenRecord;
  const hasSegments = segments.length > 0;

  useEffect(() => {
    setAction('present');
    setHourlyKind('paid_leave');
    setKind('work');
    setStart(row?.shift_start || '08:00');
    setEnd(row?.shift_end || '17:00');
    setNotes(row?.record?.notes || '');
    setEditId(null);
    setReason('');
    setVoidId(null);
    setVoidReason('');
    setCheckoutTime(row?.shift_end || '17:00');
  }, [row?.user_id, row?.shift_start, row?.shift_end, row?.record?.notes, date]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['attendance'] }),
      queryClient.invalidateQueries({ queryKey: ['workforce'] }),
      queryClient.invalidateQueries({ queryKey: ['payroll'] }),
    ]);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!row) throw new Error('عضو انتخاب نشده است');

      if (editId !== null) {
        if (reason.trim().length < 8) throw new Error('برای اصلاح، علت را حداقل در ۸ نویسه بنویسید');
        if (!start || !end || start === end) throw new Error('ساعت شروع و پایان معتبر نیست');
        return attendanceSegmentApi.correctSegment(editId, {
          start_time: start,
          end_time: end,
          kind,
          notes: notes.trim() || null,
          reason: reason.trim(),
        });
      }

      if (action === 'present') {
        if (!start || !end || start === end) throw new Error('برای ثبت حضور، ساعت شروع و پایان را مشخص کنید');
        if (hasSegments) {
          return attendanceSegmentApi.addLocalSegment(row.user_id, {
            work_date: date,
            start_time: start,
            end_time: end,
            kind: 'work',
            notes: notes.trim() || null,
          });
        }
        const payload: AttendanceRecordPayload = {
          status: 'present',
          check_in_time: start,
          check_out_time: end,
          notes: notes.trim() || null,
        };
        return attendanceApi.upsertRecord(row.user_id, date, payload);
      }

      if (action === 'absent' || action === 'holiday') {
        if (hasSegments) throw new Error('برای تغییر وضعیت این روز، ابتدا بازه‌های ثبت‌شده را اصلاح یا ابطال کنید');
        return attendanceApi.upsertRecord(row.user_id, date, {
          status: action,
          notes: notes.trim() || null,
        });
      }

      const shiftStart = row.shift_start;
      const shiftEnd = row.shift_end;
      if (!shiftStart || !shiftEnd) throw new Error('برنامه کاری این روز مشخص نیست؛ ابتدا برنامه کاری نیرو را تنظیم کنید');

      if (action === 'paid_leave' || action === 'unpaid_leave' || action === 'mission') {
        if (hasSegments) throw new Error('برای ثبت وضعیت روزانه، بازه‌های فعلی با کل شیفت تداخل دارند؛ ابتدا آن‌ها را اصلاح کنید');
        return attendanceSegmentApi.addLocalSegment(row.user_id, {
          work_date: date,
          start_time: shiftStart.slice(0, 5),
          end_time: shiftEnd.slice(0, 5),
          kind: action,
          notes: notes.trim() || null,
        });
      }

      if (!start || !end || start === end) throw new Error('بازه مرخصی ساعتی معتبر نیست');
      return attendanceSegmentApi.addLocalSegment(row.user_id, {
        work_date: date,
        start_time: start,
        end_time: end,
        kind: hourlyKind,
        notes: notes.trim() || null,
      });
    },
    onSuccess: async () => {
      await refresh();
      setEditId(null);
      setReason('');
      toast.success(editId !== null ? 'اصلاح کارکرد ثبت شد' : 'وضعیت روز ذخیره شد');
    },
    onError: (error) => toast.error('ثبت اطلاعات ناموفق بود', error instanceof Error ? error.message : ''),
  });

  const closeOpen = useMutation({
    mutationFn: () => {
      if (!row) throw new Error('عضو انتخاب نشده است');
      if (!checkoutTime) throw new Error('ساعت پایان را مشخص کنید');
      return attendanceApi.checkOut(row.user_id, { work_date: date, check_out_time: checkoutTime });
    },
    onSuccess: async () => {
      await refresh();
      toast.success('پایان کارکرد ثبت شد');
    },
    onError: (error) => toast.error('تکمیل کارکرد ناموفق بود', error instanceof Error ? error.message : ''),
  });

  const remove = useMutation({
    mutationFn: () => {
      if (voidId === null) throw new Error('بازه مشخص نشده است');
      if (voidReason.trim().length < 8) throw new Error('دلیل ابطال را حداقل در ۸ نویسه بنویسید');
      return attendanceSegmentApi.voidSegment(voidId, voidReason.trim());
    },
    onSuccess: async () => {
      await refresh();
      setVoidId(null);
      setVoidReason('');
      toast.success('بازه با ثبت سابقه اصلاح باطل شد');
    },
    onError: (error) => toast.error('ابطال بازه ناموفق بود', error instanceof Error ? error.message : ''),
  });

  function beginEdit(item: AttendanceSegmentEntry) {
    if (!item.end_at) return;
    setEditId(item.id);
    setVoidId(null);
    setKind(item.kind);
    setStart(localClock(item.start_at) || '08:00');
    setEnd(localClock(item.end_at) || '17:00');
    setNotes(item.notes || '');
    setReason('');
  }

  function cancelEdit() {
    setEditId(null);
    setReason('');
    setNotes(row?.record?.notes || '');
    setStart(row?.shift_start || '08:00');
    setEnd(row?.shift_end || '17:00');
    setKind('work');
  }

  const currentStatus = row?.record?.status;
  const statusLabel = currentStatus === 'present' ? 'حاضر'
    : currentStatus === 'absent' ? 'غایب'
      : currentStatus === 'leave' ? 'مرخصی'
        : currentStatus === 'mission' ? 'مأموریت'
          : currentStatus === 'holiday' ? 'تعطیل رسمی'
            : row?.is_workday ? 'ثبت نشده' : 'روز غیرکاری';

  return (
    <Modal
      open={!!row}
      onClose={onClose}
      size="xl"
      title={row ? `کارکرد روزانه ${row.full_name}` : 'کارکرد روزانه'}
      description={row ? `${dateFa(date)} · برنامه ${row.shift_start || '—'} تا ${row.shift_end || '—'}` : undefined}
    >
      {row && (
        <div className="space-y-5" dir="rtl">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-bold text-slate-500">وضعیت روز</p>
              <p className="mt-1 text-sm font-black text-slate-900">{statusLabel}</p>
            </div>
            <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-3">
              <p className="text-[11px] font-bold text-emerald-700">کارکرد ثبت‌شده</p>
              <p className="mt-1 text-sm font-black text-emerald-900">{Math.floor(row.worked_minutes / 60).toLocaleString('fa-IR')} ساعت و {(row.worked_minutes % 60).toLocaleString('fa-IR')} دقیقه</p>
            </div>
            <div className="rounded-2xl border border-amber-100 bg-amber-50/70 p-3">
              <p className="text-[11px] font-bold text-amber-700">مرخصی با / بدون حقوق</p>
              <p className="mt-1 text-sm font-black text-amber-900">{row.paid_leave_minutes.toLocaleString('fa-IR')} / {row.unpaid_leave_minutes.toLocaleString('fa-IR')} دقیقه</p>
            </div>
          </div>

          {hasOpenWork && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="flex items-center gap-2 text-sm font-black text-amber-900">
                <Clock3 className="h-4 w-4" />
                یک بازه کاری هنوز پایان ندارد
              </div>
              <p className="mt-1 text-xs leading-6 text-amber-800">برای تکمیل کارکرد همین روز، ساعت پایان را وارد کنید. تاریخ از روز انتخاب‌شده در صفحه گرفته می‌شود و نیازی به ثبت دوباره تاریخ نیست.</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                <Field label="ساعت پایان کار">
                  <Input type="time" dir="ltr" value={checkoutTime} onChange={(event) => setCheckoutTime(event.target.value)} />
                </Field>
                <Button type="button" loading={closeOpen.isPending} onClick={() => closeOpen.mutate()}>
                  <CheckCircle2 className="h-4 w-4" /> تکمیل کارکرد
                </Button>
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-slate-200 bg-[var(--dario-surface)] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">رویدادهای ثبت‌شده</h3>
                <p className="mt-1 text-xs text-slate-500">کارکرد، مرخصی ساعتی و مأموریت در این بخش یکجا نگهداری می‌شوند.</p>
              </div>
              <Badge tone={segments.length ? 'blue' : 'slate'}>{segments.length.toLocaleString('fa-IR')} بازه</Badge>
            </div>
            {segmentsQuery.isLoading ? <div className="pt-4"><LoadingState /></div>
              : segmentsQuery.isError ? <div className="pt-4"><ErrorState error={segmentsQuery.error} onRetry={() => void segmentsQuery.refetch()} /></div>
                : segments.length === 0 ? <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">برای این روز هنوز بازه‌ای ثبت نشده است.</p>
                  : <div className="mt-3 space-y-2">
                    {segments.map((item) => (
                      <div key={item.id} className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={item.kind === 'work' ? 'green' : item.kind === 'paid_leave' ? 'blue' : item.kind === 'unpaid_leave' ? 'amber' : 'slate'}>{kindLabels[item.kind]}</Badge>
                            <span className="font-mono text-xs font-bold text-slate-800" dir="ltr">{segmentRange(item)}</span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500">{durationText(item)}{item.notes ? ` · ${item.notes}` : ''}</p>
                        </div>
                        {item.end_at && (
                          <div className="flex shrink-0 gap-1">
                            <Button size="sm" variant="secondary" onClick={() => beginEdit(item)}><Pencil className="h-3.5 w-3.5" /> اصلاح</Button>
                            <Button size="sm" variant="ghost" onClick={() => { setVoidId(item.id); setVoidReason(''); setEditId(null); }}><Trash2 className="h-3.5 w-3.5" /> ابطال</Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-[var(--dario-surface)] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">{editId === null ? 'ثبت وضعیت روز' : 'اصلاح بازه انتخاب‌شده'}</h3>
                <p className="mt-1 text-xs text-slate-500">تاریخ این فرم همان روز انتخاب‌شده در صفحه است.</p>
              </div>
              {editId !== null && <Button type="button" size="sm" variant="secondary" onClick={cancelEdit}>لغو اصلاح</Button>}
            </div>

            {editId === null ? (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {actionOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setAction(option.value)}
                    aria-pressed={action === option.value}
                    className={`flex min-h-[88px] flex-col justify-center rounded-xl border p-4 text-right transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-100 ${action === option.value ? 'border-sky-300 bg-sky-50 ring-2 ring-sky-100' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}
                  >
                    <span className="block text-sm font-semibold text-slate-900">{option.label}</span>
                    <span className="mt-1.5 block text-xs leading-5 text-slate-500">{option.description}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="نوع بازه">
                  <Select value={kind} onChange={(event) => setKind(event.target.value as AttendanceSegmentKind)}>
                    {Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                </Field>
                <Field label="شرح بازه">
                  <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="توضیح اختیاری" />
                </Field>
              </div>
            )}

            {editId === null && action === 'hourly_leave' && (
              <div className="mt-4 max-w-sm">
                <Field label="نوع مرخصی ساعتی">
                  <Select value={hourlyKind} onChange={(event) => setHourlyKind(event.target.value as 'paid_leave' | 'unpaid_leave')}>
                    <option value="paid_leave">با حقوق</option>
                    <option value="unpaid_leave">بدون حقوق</option>
                  </Select>
                </Field>
              </div>
            )}

            {(editId !== null || action === 'present' || action === 'hourly_leave') && (
              <div className="mt-5 grid gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
                <Field label="از ساعت">
                  <Input type="time" dir="ltr" value={start} onChange={(event) => setStart(event.target.value)} />
                </Field>
                <Field label="تا ساعت">
                  <Input type="time" dir="ltr" value={end} onChange={(event) => setEnd(event.target.value)} />
                </Field>
              </div>
            )}

            {editId === null && (action === 'paid_leave' || action === 'unpaid_leave' || action === 'mission') && (
              <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">
                این وضعیت برای کل ساعات شیفت تعریف‌شده در برنامه کاری ثبت می‌شود: {row.shift_start || '—'} تا {row.shift_end || '—'}.
              </p>
            )}

            {editId !== null && <Field label="دلیل اصلاح (الزامی)"><Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="مثلاً اصلاح ساعت بر اساس گزارش تأییدشده" /></Field>}
            {editId === null && <Field label="توضیحات روز" hint="در صورت نیاز علت غیبت، مرخصی یا توضیح کارکرد را بنویسید."><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder="توضیح اختیاری برای این روز" /></Field>}

            {editId === null && (action === 'absent' || action === 'holiday') && hasSegments && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">برای ثبت غیبت یا تعطیلی، ابتدا بازه‌های ثبت‌شده این روز را از فهرست بالا اصلاح یا ابطال کنید.</p>
            )}

            <div className="mt-4 flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={onClose}>بستن</Button>
              <Button
                type="button"
                loading={save.isPending}
                disabled={(editId !== null && reason.trim().length < 8) || ((action === 'absent' || action === 'holiday') && hasSegments)}
                onClick={() => save.mutate()}
              >
                {editId !== null ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {editId !== null ? 'ذخیره اصلاح' : 'ذخیره وضعیت روز'}
              </Button>
            </div>
          </section>

          {voidId !== null && (
            <section className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4">
              <h3 className="text-sm font-black text-rose-900">ابطال بازه ثبت‌شده</h3>
              <p className="mt-1 text-xs leading-6 text-rose-800">بازه از محاسبه کارکرد خارج می‌شود و دلیل ابطال در سابقه تغییرات ثبت خواهد شد.</p>
              <div className="mt-3 space-y-3">
                <Field label="دلیل ابطال (الزامی)"><Textarea value={voidReason} onChange={(event) => setVoidReason(event.target.value)} placeholder="مثلاً ثبت این بازه برای شخص یا ساعت اشتباه انجام شده است" /></Field>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="danger" loading={remove.isPending} disabled={voidReason.trim().length < 8} onClick={() => remove.mutate()}>تأیید ابطال</Button>
                  <Button type="button" variant="secondary" onClick={() => setVoidId(null)}>انصراف</Button>
                </div>
              </div>
            </section>
          )}

          <div className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-[11px] leading-6 text-slate-600">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            مرخصی با حقوق و مأموریت در سقف ساعات موظفی محاسبه می‌شوند؛ مرخصی بدون حقوق از ساعات قابل پرداخت کم می‌شود. تغییرات پس از محاسبه یا تأیید حقوق، تا تعیین تکلیف دوره حقوقی قفل هستند.
          </div>
        </div>
      )}
    </Modal>
  );
}
