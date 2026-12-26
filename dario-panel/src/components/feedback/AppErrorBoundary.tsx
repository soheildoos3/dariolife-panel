import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '../ui/Button';

type State = { error: Error | null };

export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Keep the boundary local to the UI; API and form errors are handled by their own states.
  }

  private recover = () => {
    this.setState({ error: null });
    window.location.reload();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-[70dvh] items-center justify-center bg-slate-50 p-5">
          <div role="alert" className="w-full max-w-lg rounded-3xl border border-rose-100 bg-white p-7 text-center shadow-xl shadow-slate-900/5 sm:p-9">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-600"><AlertTriangle className="h-6 w-6" /></span>
            <h1 className="mt-5 text-lg font-black text-slate-950">بخشی از پنل با خطا روبه‌رو شد</h1>
            <p className="mt-2 text-sm leading-7 text-slate-500">برای جلوگیری از نمایش ناقص اطلاعات، این بخش متوقف شد. صفحه را دوباره بارگذاری کنید.</p>
            <Button type="button" className="mt-5" onClick={this.recover}><RefreshCw className="h-4 w-4" />بارگذاری دوباره</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
