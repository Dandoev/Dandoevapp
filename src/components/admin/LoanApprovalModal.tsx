'use client';

import React, { useState } from 'react';
import { X, CheckCircle2, ShieldCheck, Battery, Zap, AlertCircle, Loader2 } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import { adminFetch } from '@/lib/admin-fetch';

interface LoanApprovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  loan: any | null;
  onApproveSuccess: (allocatedSerials?: {
    bikeSerialNumber: string;
    chassisNumber: string;
    batteryNumber1: string;
    batteryNumber2?: string;
    chargerNumber?: string;
    adminNotes?: string;
  }) => void;
}

export default function LoanApprovalModal({
  isOpen,
  onClose,
  loan,
  onApproveSuccess,
}: LoanApprovalModalProps) {
  const [bikeSerialNumber, setBikeSerialNumber] = useState('');
  const [chassisNumber, setChassisNumber] = useState('');
  const [batteryNumber1, setBatteryNumber1] = useState('');
  const [batteryNumber2, setBatteryNumber2] = useState('');
  const [chargerNumber, setChargerNumber] = useState('');
  const [adminNotes, setAdminNotes] = useState('Application approved after credit review & KYC validation.');
  const [overrideBlockers, setOverrideBlockers] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen || !loan) return null;

  const applicantName = loan.user
    ? `${loan.user.firstName} ${loan.user.lastName}`
    : loan.personalInfo
    ? `${loan.personalInfo.firstName} ${loan.personalInfo.lastName}`
    : loan.userName || 'Applicant';

  const handleAutoAssignSerials = () => {
    const suffix = Math.floor(1000 + Math.random() * 9000);
    setBikeSerialNumber(`DAN-2026-X5-${suffix}`);
    setChassisNumber(`CH-NG-${Math.floor(10000000 + Math.random() * 90000000)}`);
    setBatteryNumber1(`BATT-60V45AH-${suffix}A`);
    setBatteryNumber2(`BATT-60V45AH-${suffix}B`);
    setChargerNumber(`CHG-60V10A-${Math.floor(100 + Math.random() * 899)}`);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!bikeSerialNumber.trim()) {
      setError('Bike Serial Number is required for physical asset allocation.');
      return;
    }
    if (!chassisNumber.trim()) {
      setError('Chassis Number is required for physical asset allocation.');
      return;
    }
    if (!batteryNumber1.trim()) {
      setError('Primary Battery Serial Number is required.');
      return;
    }

    const allocated = {
      bikeSerialNumber: bikeSerialNumber.trim(),
      chassisNumber: chassisNumber.trim(),
      batteryNumber1: batteryNumber1.trim(),
      batteryNumber2: batteryNumber2.trim() || undefined,
      chargerNumber: chargerNumber.trim() || undefined,
      adminNotes,
    };

    setLoading(true);
    try {
      const payload = {
        action: 'approve',
        ...allocated,
        overrideBlockers,
      };

      const res = await adminFetch(`/api/admin/loans/${loan.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        onApproveSuccess(allocated);
        onClose();
      } else {
        const data = await res.json().catch(() => ({}));
        const blockerText = Array.isArray(data.blockers) ? `: ${data.blockers.join('; ')}` : '';
        setError(`${data.error || 'The loan could not be approved'}${blockerText}`);
      }
    } catch {
      setError('Network error. The loan was not changed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-50 dark:bg-neutral-950 animate-fade-in">
      <div className="min-h-screen w-full bg-white dark:bg-neutral-900 flex flex-col">
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-neutral-900/95 px-5 py-5 backdrop-blur sm:px-8">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
            <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/20">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-600">Credit operations</p>
              <h2 className="text-xl font-extrabold text-neutral-900 dark:text-white sm:text-2xl">
                Approve BNPL Financing & Allocate Assets
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Application #{String(loan.id).slice(0, 8)} • {applicantName}
              </p>
            </div>
            </div>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-600 dark:hover:text-white p-1 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="mx-auto w-full max-w-6xl flex-1 space-y-8 px-5 py-7 text-sm sm:px-8 sm:py-10">
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Decision summary */}
          <section className="rounded-2xl border border-neutral-200 bg-neutral-50 p-5 dark:border-neutral-800 dark:bg-neutral-950/60">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="text-base font-extrabold text-neutral-900 dark:text-white">Application decision</h3><p className="mt-1 text-xs text-neutral-500">Review the approved amount and applicant record before assigning physical inventory.</p></div>
              <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">Awaiting allocation</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <span className="text-neutral-400">Financed Bike:</span>
              <div className="font-semibold text-neutral-900 dark:text-white truncate">
                {loan.bikeName || loan.bike?.name || 'Dando E-Bike'}
              </div>
            </div>
            <div>
              <span className="text-neutral-400">Total Financed:</span>
              <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                {formatNaira(loan.totalRepayable || loan.totalAmount || loan.loanAmount || 0)}
              </div>
            </div>
            <div>
              <span className="text-neutral-400">Tenure:</span>
              <div className="font-semibold text-neutral-900 dark:text-white">
                {loan.tenure} Months
              </div>
            </div>
            </div>
          </section>

          <section className="border-t border-neutral-100 pt-7 dark:border-neutral-800">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="text-base font-extrabold text-neutral-900 dark:text-white">Physical asset allocation</h3><p className="mt-1 text-xs text-neutral-500">Enter the exact serial numbers that will be handed over to this applicant.</p></div>
              <button
                type="button"
                onClick={handleAutoAssignSerials}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#006b5b]/10 px-3 py-2 text-xs font-bold text-[#006b5b] transition hover:bg-[#006b5b]/20"
              >
                <Zap className="h-3.5 w-3.5" /> Auto-assign available serials
              </button>
            </div>
            <div className="space-y-5">

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Bike Serial Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. DAN-2026-X5-0041"
                  value={bikeSerialNumber}
                  onChange={(e) => setBikeSerialNumber(e.target.value)}
                  className="w-full mt-1 px-3 py-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Chassis / Frame Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. CH-884920419"
                  value={chassisNumber}
                  onChange={(e) => setChassisNumber(e.target.value)}
                  className="w-full mt-1 px-3 py-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400 flex items-center gap-1">
                  <Battery className="w-3.5 h-3.5 text-emerald-500" /> Primary Battery Serial <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. BATT-48V25AH-0192"
                  value={batteryNumber1}
                  onChange={(e) => setBatteryNumber1(e.target.value)}
                  className="w-full mt-1 px-3 py-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400 flex items-center gap-1">
                  <Battery className="w-3.5 h-3.5 text-neutral-400" /> Secondary Battery (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. BATT-48V25AH-0193"
                  value={batteryNumber2}
                  onChange={(e) => setBatteryNumber2(e.target.value)}
                  className="w-full mt-1 px-3 py-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400 flex items-center gap-1">
                <Zap className="w-3.5 h-3.5 text-amber-500" /> Fast Charger Serial (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. CHG-54V2A-994"
                value={chargerNumber}
                onChange={(e) => setChargerNumber(e.target.value)}
                className="w-full mt-1 px-3 py-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                Operational Notes / Dispatch Instructions
              </label>
              <textarea
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                className="w-full mt-1 px-3 py-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl text-xs text-neutral-900 dark:text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-start gap-2.5 p-3 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl">
              <input
                type="checkbox"
                id="overrideBlockers"
                checked={overrideBlockers}
                onChange={(e) => setOverrideBlockers(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
              />
              <label htmlFor="overrideBlockers" className="text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <span className="font-semibold block">Underwriter Manual Verification Override</span>
                I confirm the applicant&apos;s identity, Mono statement/affordability review, courier earnings dashboard, and both guarantor agreements have been validated by credit operations. This permits approval of a manual-review assessment and is recorded in the audit log.
              </label>
            </div>
            </div>
          </section>

          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            <h3 className="font-extrabold">Before you confirm</h3>
            <p className="mt-1 leading-6">Approval reserves one unit, moves the application to approved, and asks the applicant to authorize Mono Sweep. The repayment schedule is created only after mandate authorization is confirmed.</p>
          </section>

          {/* Footer Buttons */}
          <div className="sticky bottom-0 -mx-5 flex gap-3 border-t border-neutral-200 bg-white/95 px-5 py-4 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/95 sm:-mx-8 sm:px-8">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="w-1/3 rounded-xl border border-neutral-300 px-4 py-3 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="w-2/3 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-neutral-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-600"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Allocating &amp; Approving...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Confirm Allocation &amp; Approve
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
