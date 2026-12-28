import React, { useState } from 'react';
import { api } from '../lib/api';
import { choosePlan, markReadyForReview } from '../lib/applyFlow';
import type { KycProgress } from '../lib/types';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Hairline, Pad, Row, Screen, StepBar, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { InsuranceRow } from '../components/InsuranceRow';
import { BNPL, everyLabel, quotePlan, recommendedTenure, usableFrequency, useLoanTerms } from '../lib/bnpl';
import { kycFrequency, kycTenure } from '../lib/kycBike';
const pickedFrequency = () => usableFrequency(kycFrequency());
import { naira } from '../lib/format';

/** 3.8 Choose a plan — every fee is shown before the total. */
export default function PlanPickerScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const { bike, tenure: shown, fromApply } = useParams<'PlanPicker'>();
  const [busy, setBusy] = useState(false);
  const price = Number(bike.price);
  // Start on the plan picked on the bike screen (kept through KYC); otherwise the one we recommend.
  const recommended = recommendedTenure();
  const [tenure, setTenure] = useState(() => {
    const picked = shown ?? kycTenure();
    return picked && BNPL.tenureOptions.includes(picked) ? picked : recommended;
  });

  // In the application: bank (done) → this plan → guarantors (last) → review.
  const next = async () => {
    choosePlan(bike.id, { tenure, repaymentIntervalDays: pickedFrequency() });
    if (!fromApply) { nav.push('Apply', { bike, tenure, repaymentIntervalDays: pickedFrequency() }); return; }
    setBusy(true);
    const k = await api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data).catch(() => null);
    setBusy(false);
    const g = k?.guarantors?.state;
    if (g === 'pending' || g === 'verified') {
      markReadyForReview(bike.id);
      nav.back(); // to the application, which opens on the review
    } else {
      nav.replace('KycGuarantors', { bike, apply: true });
    }
  };

  const q = quotePlan(price, tenure, BNPL.interestRate, 0, pickedFrequency());

  return (
    <Screen
      topBar={<TopBar title="Choose a plan" onBack={nav.back} />}
      footer={<Button title="Continue" loading={busy} onPress={next} />}
    >
      <Pad>
        <StepBar total={4} current={2} />
        <T v="overline" style={{ marginTop: 24 }}>Repayment period</T>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          {BNPL.tenureOptions.map(t => {
            const on = t === tenure;
            return (
              <Pressable key={t} onPress={() => setTenure(t)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ flex: 1, paddingVertical: 12, borderRadius: 15, alignItems: 'center',
                  backgroundColor: on ? c.tint : c.surface, borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
                <Text style={{ fontFamily: font.semibold, fontSize: 15, color: on ? c.brandOnSurface : c.ink }}>{t} months</Text>
                <Text style={{ fontFamily: font.regular, fontSize: 12, marginTop: 2, color: on ? c.brandOnSurface : c.ink2, fontVariant: ['tabular-nums'] }}>
                  {naira(quotePlan(price, t, BNPL.interestRate, 0, pickedFrequency()).installmentAmount)}
                </Text>
                {t === recommended ? (
                  <Text style={{ fontFamily: font.semibold, fontSize: 11, marginTop: 3, color: c.brandOnSurface }}>Recommended</Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View style={{ alignItems: 'center', marginTop: 26 }}>
          <T v="caption">You'll pay</T>
          <T v="amount" style={{ marginTop: 2 }}>{naira(q.installmentAmount)}</T>
          <T v="caption">{everyLabel(pickedFrequency())} · {q.numberOfInstallments} payments</T>
          <T v="caption" style={{ marginTop: 4 }}>First payment on the day you receive your bike</T>
        </View>

        <Card style={{ marginTop: 22, paddingHorizontal: 18, paddingVertical: 6 }}>
          <Row label={bike.name} value={naira(price)} />
          <Row label="Down payment" value={naira(0)} />
          <Row label={`Interest · ${BNPL.interestRate}% monthly`} value={naira(q.totalInterest)} />
          <Row label="Processing fee" value={naira(q.processingFee)} />
          <InsuranceRow value={naira(q.healthInsuranceFee)} />
          <Hairline />
          <Row label="Total repayable" value={naira(q.totalRepayable)} bold />
        </Card>
      </Pad>
    </Screen>
  );
}
