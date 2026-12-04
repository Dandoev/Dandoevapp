'use client';

import { useEffect, useState } from 'react';
import { X, PiggyBank, Check } from 'lucide-react';
import {
    CUSTOM_SAVINGS_INTERVALS,
    DEFAULT_SAVINGS_PLANS,
    quoteSavingsPlan,
    type CustomIntervalUnit,
    type SavingsPlanSettings,
    type SavingsPlanType,
    type SavingsSelection,
} from '@/lib/savings-plans';
import { formatNaira } from '@/lib/utils';

const PLAN_META: { type: Exclude<SavingsPlanType, 'none'>; title: string; desc: string }[] = [
    { type: 'daily', title: 'Daily plan', desc: 'Save automatically every day' },
    { type: 'weekly', title: 'Weekly plan', desc: 'Save automatically every week' },
    { type: 'monthly', title: 'Monthly plan', desc: 'Save automatically every month' },
    { type: 'custom', title: 'Custom plan', desc: 'Choose from our preset hour or day intervals' },
];

export default function SavingsPlanSheet({
    open,
    onClose,
    value,
    onChange,
    tenureMonths,
    settings = DEFAULT_SAVINGS_PLANS,
}: {
    open: boolean;
    onClose: () => void;
    value: SavingsSelection;
    onChange: (next: SavingsSelection) => void;
    tenureMonths: number;
    settings?: SavingsPlanSettings;
}) {
    const [draftType, setDraftType] = useState<SavingsPlanType>(value.type);
    const [amountText, setAmountText] = useState<string>(
        String(value.amount ?? settings[value.type === 'none' ? 'daily' : value.type].defaultAmount)
    );
    const [customEveryText, setCustomEveryText] = useState<string>(String(value.customEvery ?? 1));
    const [customUnit, setCustomUnit] = useState<CustomIntervalUnit>(value.customUnit ?? 'hour');

    useEffect(() => {
        if (!open) return;
        setDraftType(value.type);
        const activeKey = value.type === 'none' ? 'daily' : value.type;
        setAmountText(String(value.amount ?? settings[activeKey].defaultAmount));
        setCustomEveryText(String(value.customEvery ?? 1));
        setCustomUnit(value.customUnit ?? 'hour');
    }, [open, value, settings]);

    if (!open) return null;

    const selectType = (t: SavingsPlanType) => {
        setDraftType(t);
        if (t !== 'none') {
            setAmountText(String(settings[t].defaultAmount));
        }
    };

    const parsedAmount = Math.max(0, Number(amountText.replace(/\D/g, '')) || 0);
    const parsedEvery = Math.max(1, Number(customEveryText.replace(/\D/g, '')) || 1);
    const draftSelection: SavingsSelection =
        draftType === 'none'
            ? { type: 'none' }
            : {
                  type: draftType,
                  amount: parsedAmount,
                  ...(draftType === 'custom' ? { customEvery: parsedEvery, customUnit } : {}),
              };
    const quote = quoteSavingsPlan(draftSelection, tenureMonths, settings);
    const invalidAmount = draftType !== 'none' && parsedAmount < 50;

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose a savings plan"
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1000,
                background: 'rgba(15, 16, 32, 0.55)',
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
            }}
        >
            <div
                onClick={e => e.stopPropagation()}
                className="animate-fade-in-up"
                style={{
                    width: '100%',
                    maxWidth: '560px',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                    background: 'var(--white)',
                    borderTopLeftRadius: '24px',
                    borderTopRightRadius: '24px',
                    padding: '1.25rem 1.5rem 1.75rem',
                    boxShadow: '0 -12px 40px rgba(0,0,0,0.18)',
                }}
            >
                <div style={{ width: '40px', height: '4px', borderRadius: '999px', background: 'var(--gray-300)', margin: '0 auto 1rem' }} />

                <div className="flex items-center justify-between" style={{ marginBottom: '0.75rem' }}>
                    <div className="flex items-center gap-2">
                        <PiggyBank size={20} color="var(--primary)" />
                        <h3 style={{ fontWeight: 800, fontSize: 'var(--text-lg)' }}>Savings Plans (Optional)</h3>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost btn-sm" style={{ padding: '0.35rem' }}>
                        <X size={18} />
                    </button>
                </div>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                    Savings are optional. Pick a plan to save alongside your payments and earn monthly interest, or skip it.
                </p>

                {/* Skip / No savings option */}
                <button
                    type="button"
                    onClick={() => selectType('none')}
                    style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '0.8rem 1rem',
                        borderRadius: 'var(--radius-xl)',
                        border: draftType === 'none' ? '2px solid var(--primary)' : '1px solid var(--gray-200)',
                        background: draftType === 'none' ? 'rgba(45,10,78,0.04)' : 'var(--white)',
                        marginBottom: '0.75rem',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                    }}
                >
                    <div>
                        <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>No savings plan</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Pay only for your bike plan</div>
                    </div>
                    {draftType === 'none' && <Check size={18} color="var(--primary)" />}
                </button>

                {/* 4 Savings plan cards */}
                <div className="flex flex-col gap-2" style={{ marginBottom: '1rem' }}>
                    {PLAN_META.map(p => {
                        const cfg = settings[p.type];
                        const selected = draftType === p.type;
                        return (
                            <button
                                key={p.type}
                                type="button"
                                onClick={() => selectType(p.type)}
                                style={{
                                    width: '100%',
                                    textAlign: 'left',
                                    padding: '0.85rem 1rem',
                                    borderRadius: 'var(--radius-xl)',
                                    border: selected ? '2px solid var(--primary)' : '1px solid var(--gray-200)',
                                    background: selected ? 'rgba(45,10,78,0.04)' : 'var(--white)',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: '0.75rem',
                                }}
                            >
                                <div>
                                    <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{p.title}</div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{p.desc}</div>
                                </div>
                                <span className="badge badge-success" style={{ flexShrink: 0 }}>
                                    +{cfg.interestRatePercent}% / mo
                                </span>
                            </button>
                        );
                    })}
                </div>

                {/* Configuration for selected savings plan */}
                {draftType !== 'none' && (
                    <div style={{ padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--gray-50)', marginBottom: '1rem' }}>
                        {draftType === 'custom' && (
                            <div style={{ marginBottom: '0.9rem' }}>
                                <label className="form-label" style={{ fontSize: 'var(--text-xs)' }}>Select saving interval</label>
                                <div className="flex flex-wrap gap-2">
                                    {CUSTOM_SAVINGS_INTERVALS.map(pr => {
                                        const active = parsedEvery === pr.every && customUnit === pr.unit;
                                        return (
                                            <button
                                                key={pr.id}
                                                type="button"
                                                onClick={() => { setCustomEveryText(String(pr.every)); setCustomUnit(pr.unit); }}
                                                style={{
                                                    padding: '0.45rem 0.85rem',
                                                    borderRadius: 'var(--radius-full)',
                                                    border: active ? '2px solid var(--primary)' : '1px solid var(--gray-300)',
                                                    background: active ? 'var(--primary)' : 'var(--white)',
                                                    color: active ? 'var(--white)' : 'var(--gray-700)',
                                                    fontSize: 'var(--text-xs)',
                                                    fontWeight: 600,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {pr.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                            <label className="form-label" style={{ fontSize: 'var(--text-xs)' }}>
                                Amount per {draftType === 'daily' ? 'day' : draftType === 'weekly' ? 'week' : draftType === 'monthly' ? 'month' : 'interval'} (₦)
                            </label>
                            <input
                                type="number"
                                min={50}
                                className="form-input"
                                value={amountText}
                                onChange={e => setAmountText(e.target.value.replace(/\D/g, ''))}
                            />
                            {invalidAmount && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)', marginTop: '0.25rem' }}>Enter at least ₦50.</div>}
                        </div>

                        {/* Monthly & Interest summary */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: 'var(--text-xs)', borderTop: '1px solid var(--gray-200)', paddingTop: '0.75rem' }}>
                            <div className="flex justify-between">
                                <span style={{ color: 'var(--gray-500)' }}>Schedule</span>
                                <strong>{quote.intervalLabel}</strong>
                            </div>
                            <div className="flex justify-between">
                                <span style={{ color: 'var(--gray-500)' }}>Calculated monthly savings</span>
                                <strong>{formatNaira(quote.monthlyContribution)} / month</strong>
                            </div>
                            <div className="flex justify-between">
                                <span style={{ color: 'var(--gray-500)' }}>Interest rate</span>
                                <strong style={{ color: 'var(--success)' }}>{quote.interestRatePercent}% / month</strong>
                            </div>
                            <div className="flex justify-between">
                                <span style={{ color: 'var(--gray-500)' }}>Total saved ({tenureMonths} months)</span>
                                <strong>{formatNaira(quote.totalPrincipalSaved)}</strong>
                            </div>
                            <div className="flex justify-between">
                                <span style={{ color: 'var(--gray-500)' }}>Estimated interest earned</span>
                                <strong style={{ color: 'var(--success)' }}>+{formatNaira(quote.estimatedInterest)}</strong>
                            </div>
                        </div>
                    </div>
                )}

                <button
                    type="button"
                    disabled={invalidAmount}
                    onClick={() => {
                        onChange(draftSelection);
                        onClose();
                    }}
                    className="btn btn-primary btn-full"
                >
                    {draftType === 'none' ? 'Continue without savings' : 'Apply savings plan'}
                </button>
            </div>
        </div>
    );
}
