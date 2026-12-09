import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, errorMessage, get, patch } from '../lib/api';
import { Badge, ErrorState, Field, LoadingBlock, PageHeader, useToast } from '../components/ui';
import AppearanceSettings from '../components/AppearanceSettings';
import { useAuth } from '../store/auth';
import type { PlanningProfile, User } from '../lib/types';

export default function Settings() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { user, setUser, clear } = useAuth();
  const navigate = useNavigate();
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<User>('/users/me') });
  const profiles = useQuery({ queryKey: ['profiles'], queryFn: () => get<PlanningProfile[]>('/calendar/planning-profiles') });
  const [form, setForm] = useState({ display_name: '', timezone: 'Asia/Tehran', locale: 'fa' });

  useEffect(() => {
    if (me.data) setForm({ display_name: me.data.display_name ?? '', timezone: me.data.timezone, locale: me.data.locale });
  }, [me.data?.id]);

  const save = useMutation({
    mutationFn: () => patch<User>('/users/me', form),
    onSuccess: (updated) => {
      setUser(updated);
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      notify('پروفایل ذخیره شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const activate = useMutation({
    mutationFn: (id: string) => patch<PlanningProfile>(`/calendar/planning-profiles/${id}`, { is_active: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      notify('پروفایل فعال شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const logout = () => {
    clear();
    navigate('/login');
  };

  return (
    <div>
      <PageHeader title="تنظیمات" subtitle="پروفایل، سبک برنامه‌ریزی و اتصال" />

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 section-title">پروفایل</h2>
          {me.isLoading ? (
            <LoadingBlock />
          ) : me.isError ? (
            <ErrorState message={errorMessage(me.error)} onRetry={() => void me.refetch()} />
          ) : (
            <div className="space-y-3">
              <Field label="ایمیل">
                <input className="input" value={me.data?.email ?? user?.email ?? ''} disabled dir="ltr" />
              </Field>
              <Field label="نام نمایشی">
                <input className="input" value={form.display_name} onChange={(event) => setForm({ ...form, display_name: event.target.value })} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="منطقه زمانی">
                  <input className="input" value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })} dir="ltr" />
                </Field>
                <Field label="زبان">
                  <select className="input" value={form.locale} onChange={(event) => setForm({ ...form, locale: event.target.value })}>
                    <option value="fa">فارسی</option>
                    <option value="en">English</option>
                  </select>
                </Field>
              </div>
              <div className="flex items-center gap-2">
                <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending} type="button">
                  ذخیره
                </button>
                <button className="btn-ghost" onClick={logout} type="button">
                  <LogOut size={15} /> خروج
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="card p-5">
          <h2 className="mb-3 section-title">پروفایل‌های برنامه‌ریزی</h2>
          {profiles.isLoading ? (
            <LoadingBlock />
          ) : profiles.isError ? (
            <ErrorState message={errorMessage(profiles.error)} onRetry={() => void profiles.refetch()} />
          ) : (
            <ul className="space-y-2">
              {(profiles.data ?? []).map((profile) => (
                <li key={profile.id} className="rounded-xl border border-ink-100 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{profile.name}</p>
                    {profile.is_active ? (
                      <Badge tone="green">فعال</Badge>
                    ) : (
                      <button className="btn-ghost px-2 py-1 text-xs" onClick={() => activate.mutate(profile.id)} type="button">
                        فعال کن
                      </button>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(profile.methods ?? [])
                      .filter((method) => method.is_enabled)
                      .map((method) => (
                        <Badge key={method.method_type} tone="brand">
                          {method.method_type}
                        </Badge>
                      ))}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(profile.autonomy_policies ?? []).map((policy) => (
                      <Badge
                        key={policy.change_type}
                        tone={policy.autonomy_level === 'AUTO' ? 'green' : policy.autonomy_level === 'FORBIDDEN' ? 'red' : 'amber'}
                      >
                        {policy.change_type}: {policy.autonomy_level}
                      </Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="mt-4">
        <AppearanceSettings />
      </div>

      <section className="card mt-4 p-5">
        <h2 className="mb-2 section-title">اتصال API</h2>
        <p className="text-xs text-ink-500">
          آدرس پایه: <code dir="ltr" className="rounded bg-ink-50 px-1 py-0.5">{API_BASE}</code>
        </p>
        <p className="mt-1 text-[11px] text-ink-400">برای تغییر، متغیر محیطی VITE_API_BASE_URL را هنگام build تنظیم کن.</p>
      </section>
    </div>
  );
}
