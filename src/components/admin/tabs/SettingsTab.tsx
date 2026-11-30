'use client';

import { useEffect, useState } from 'react';
import { Save, Settings2 } from 'lucide-react';
import { adminFetch } from '@/lib/admin-fetch';

type Parameters = {
  monthlyInterestPercent: number;
  maxTenureMonths: number;
  lateFeePercent: number;
  gracePeriodDays: number;
  maxDebitRetries: number;
};

const fields: Array<{ key: keyof Parameters; label: string; hint: string; min: number; max: number; step: number }> = [
  { key: 'monthlyInterestPercent', label: 'Monthly BNPL interest (%)', hint: 'Applied to new financing agreements only.', min: 0, max: 10, step: 0.1 },
  { key: 'lateFeePercent', label: 'Late fee (%)', hint: 'Charged once on an overdue instalment after the grace period.', min: 0, max: 10, step: 0.1 },
  { key: 'gracePeriodDays', label: 'Grace period (days)', hint: 'Time after a due date before a late fee is applied.', min: 0, max: 30, step: 1 },
  { key: 'maxDebitRetries', label: 'Maximum automatic debit attempts', hint: 'After this many failed attempts, staff must review the repayment.', min: 1, max: 5, step: 1 },
];

export default function SettingsTab({ systemConfig, userRole = 'super_admin', onSaved }: {
  systemConfig: Record<string, string | number>;
  userRole?: string;
  onSaved?: (values: Parameters) => void;
}) {
  const [config, setConfig] = useState<Parameters | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!systemConfig || !Object.keys(systemConfig).length) return;
    setConfig({
      monthlyInterestPercent: Number(systemConfig.monthlyInterestPercent),
      maxTenureMonths: Number(systemConfig.maxTenureMonths),
      lateFeePercent: Number(systemConfig.lateFeePercent),
      gracePeriodDays: Number(systemConfig.gracePeriodDays),
      maxDebitRetries: Number(systemConfig.maxDebitRetries),
    });
  }, [systemConfig]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!config) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await adminFetch('/api/admin/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Settings could not be saved');
      setConfig(result.data);
      onSaved?.(result.data);
      setMessage('System parameters saved. New financing uses the updated pricing. Grace periods, late fees and retries apply to future collection runs.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Settings could not be saved');
    } finally {
      setSaving(false);
    }
  };

  return <section className="mx-auto max-w-4xl space-y-6">
    <header className="rounded-2xl border border-slate-200 bg-white p-6">
      <div className="flex items-center gap-3"><Settings2 className="h-6 w-6 text-[#006b5b]" /><h2 className="text-xl font-extrabold text-slate-900">System parameters</h2></div>
      <p className="mt-2 text-sm text-slate-600">These values control new BNPL pricing, overdue charges and automatic collection. Provider keys and payment modes are managed in the server environment.</p>
      <p className="mt-2 text-xs font-semibold text-slate-500">{userRole === 'super_admin' ? 'Super admin can edit' : 'Read only · super admin access required'}</p>
    </header>
    {!config ? <p className="rounded-xl border bg-white p-5 text-sm text-slate-600">Loading saved parameters…</p> : <form onSubmit={save} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <div className="grid gap-5 sm:grid-cols-2">
        {fields.map((field) => <label key={field.key} className="block">
          <span className="block text-sm font-bold text-slate-900">{field.label}</span>
          <input type="number" min={field.min} max={field.max} step={field.step} required disabled={userRole !== 'super_admin'} value={config[field.key]}
            onChange={(event) => setConfig({ ...config, [field.key]: Number(event.target.value) })}
            className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-base text-slate-900 focus:border-[#006b5b] focus:outline-none disabled:bg-slate-100" />
          <span className="mt-1 block text-xs text-slate-500">{field.hint}</span>
        </label>)}
        <label className="block">
          <span className="block text-sm font-bold text-slate-900">Maximum BNPL tenure</span>
          <select disabled={userRole !== 'super_admin'} value={config.maxTenureMonths} onChange={(event) => setConfig({ ...config, maxTenureMonths: Number(event.target.value) })}
            className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-base text-slate-900 disabled:bg-slate-100">
            {[6, 12, 18].map((months) => <option key={months} value={months}>{months} months</option>)}
          </select>
          <span className="mt-1 block text-xs text-slate-500">Limits the terms offered to new applicants.</span>
        </label>
      </div>
      {userRole === 'super_admin' && <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-[#006b5b] px-5 py-3 text-sm font-bold text-white disabled:opacity-50"><Save className="h-4 w-4" />{saving ? 'Saving…' : 'Save parameters'}</button>}
    </form>}
  </section>;
}
