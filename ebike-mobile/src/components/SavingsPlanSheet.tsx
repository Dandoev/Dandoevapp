import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Check, PiggyBank, X } from 'lucide-react-native';
import { Button, Card, Chip, Field, Hairline, Pill, Row, T } from './ui';
import { font, radius, useTheme } from '../theme';
import {
  BNPL,
  CUSTOM_SAVINGS_INTERVALS,
  quoteSavingsPlan,
  type CustomIntervalUnit,
  type SavingsPlanType,
  type SavingsSelection,
} from '../lib/bnpl';
import { naira } from '../lib/format';

const PLAN_OPTIONS: { type: Exclude<SavingsPlanType, 'none'>; title: string; subtitle: string }[] = [
  { type: 'daily', title: 'Daily plan', subtitle: 'Save every day' },
  { type: 'weekly', title: 'Weekly plan', subtitle: 'Save every week' },
  { type: 'monthly', title: 'Monthly plan', subtitle: 'Save every month' },
  { type: 'custom', title: 'Custom plan', subtitle: 'Choose from our preset hour or day intervals' },
];

export function SavingsPlanSheet({
  visible,
  onClose,
  value,
  onChange,
  tenureMonths,
}: {
  visible: boolean;
  onClose: () => void;
  value: SavingsSelection;
  onChange: (next: SavingsSelection) => void;
  tenureMonths: number;
}) {
  const c = useTheme();
  const settings = BNPL.savingsPlans;
  const [draftType, setDraftType] = useState<SavingsPlanType>(value.type);
  const [amountText, setAmountText] = useState('');
  const [customEveryText, setCustomEveryText] = useState('1');
  const [customUnit, setCustomUnit] = useState<CustomIntervalUnit>('hour');

  useEffect(() => {
    if (!visible) return;
    setDraftType(value.type);
    const key = value.type === 'none' ? 'daily' : value.type;
    setAmountText(String(value.amount ?? settings[key].defaultAmount));
    setCustomEveryText(String(value.customEvery ?? 1));
    setCustomUnit(value.customUnit ?? 'hour');
  }, [visible, value, settings]);

  const pickPlan = (t: SavingsPlanType) => {
    setDraftType(t);
    if (t !== 'none') setAmountText(String(settings[t].defaultAmount));
  };

  const parsedAmount = Math.max(0, Number(amountText.replace(/\D/g, '')) || 0);
  const parsedEvery = Math.max(1, Number(customEveryText.replace(/\D/g, '')) || 1);
  const draft: SavingsSelection =
    draftType === 'none'
      ? { type: 'none' }
      : {
          type: draftType,
          amount: parsedAmount,
          ...(draftType === 'custom' ? { customEvery: parsedEvery, customUnit } : {}),
        };
  const q = quoteSavingsPlan(draft, tenureMonths, settings);
  const invalidAmount = draftType !== 'none' && parsedAmount < 50;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(15, 16, 32, 0.5)' }} />
        <View
          style={{
            backgroundColor: c.paper,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: '88%',
            paddingTop: 10,
            paddingBottom: Platform.OS === 'ios' ? 28 : 18,
          }}
        >
          <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.line, alignSelf: 'center', marginBottom: 12 }} />

          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, marginBottom: 6 }}>
            <PiggyBank size={20} color={c.brandOnSurface} />
            <T v="headline" style={{ flex: 1, marginLeft: 8 }}>Savings plans (optional)</T>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <X size={20} color={c.ink2} />
            </Pressable>
          </View>
          <T v="caption" style={{ paddingHorizontal: 20, marginBottom: 12 }}>
            Choose a savings plan to earn monthly interest while you repay, or skip it.
          </T>

          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16 }}>
            <Pressable
              onPress={() => pickPlan('none')}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                padding: 14,
                borderRadius: radius.card,
                backgroundColor: draftType === 'none' ? c.tint : c.surface,
                borderWidth: draftType === 'none' ? 1.5 : 1,
                borderColor: draftType === 'none' ? c.brandOnSurface : c.line,
                marginBottom: 10,
              }}
            >
              <View style={{ flex: 1 }}>
                <T v="bodyMedium">No savings plan</T>
                <T v="caption">Pay only for your bike plan</T>
              </View>
              {draftType === 'none' ? <Check size={18} color={c.brandOnSurface} /> : null}
            </Pressable>

            {PLAN_OPTIONS.map(p => {
              const cfg = settings[p.type];
              const selected = draftType === p.type;
              return (
                <Pressable
                  key={p.type}
                  onPress={() => pickPlan(p.type)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    padding: 14,
                    borderRadius: radius.card,
                    backgroundColor: selected ? c.tint : c.surface,
                    borderWidth: selected ? 1.5 : 1,
                    borderColor: selected ? c.brandOnSurface : c.line,
                    marginBottom: 10,
                    gap: 10,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <T v="bodyMedium">{p.title}</T>
                    <T v="caption">{p.subtitle}</T>
                  </View>
                  <Chip tone="pos" label={`+${cfg.interestRatePercent}% / mo`} dot={false} />
                </Pressable>
              );
            })}

            {draftType !== 'none' ? (
              <Card style={{ padding: 16, marginTop: 4 }}>
                {draftType === 'custom' ? (
                  <View style={{ marginBottom: 14 }}>
                    <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginBottom: 8 }}>Select saving interval</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {CUSTOM_SAVINGS_INTERVALS.map(pr => (
                        <Pill
                          key={pr.id}
                          label={pr.label}
                          selected={parsedEvery === pr.every && customUnit === pr.unit}
                          onPress={() => { setCustomEveryText(String(pr.every)); setCustomUnit(pr.unit); }}
                        />
                      ))}
                    </View>
                  </View>
                ) : null}

                <Field
                  label={`Amount per ${draftType === 'daily' ? 'day' : draftType === 'weekly' ? 'week' : draftType === 'monthly' ? 'month' : 'interval'} (₦)`}
                  value={amountText}
                  onChangeText={t => setAmountText(t.replace(/\D/g, ''))}
                  keyboardType="number-pad"
                  error={invalidAmount ? 'Enter at least ₦50' : undefined}
                />

                <Hairline style={{ marginVertical: 4 }} />
                <Row label="Schedule" value={q.intervalLabel} />
                <Row label="Calculated monthly savings" value={`${naira(q.monthlyContribution)} / mo`} bold />
                <Row label="Interest rate" value={`${q.interestRatePercent}% / month`} />
                <Row label={`Total saved (${tenureMonths} mos)`} value={naira(q.totalPrincipalSaved)} />
                <Row label="Estimated interest earned" value={`+${naira(q.estimatedInterest)}`} bold />
              </Card>
            ) : null}
          </ScrollView>

          <View style={{ paddingHorizontal: 20, paddingTop: 6 }}>
            <Button
              title={draftType === 'none' ? 'Continue without savings' : 'Apply savings plan'}
              disabled={invalidAmount}
              onPress={() => {
                onChange(draft);
                onClose();
              }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
