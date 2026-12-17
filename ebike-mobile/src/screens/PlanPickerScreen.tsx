import React, { useState } from 'react';
import { api } from '../lib/api';
import { choosePlan, markReadyForReview } from '../lib/applyFlow';
import type { KycProgress } from '../lib/types';
import { Pressable, Text, View } from 'react-native';
import { ChevronRight, Info, PiggyBank } from 'lucide-react-native';
import { Button, Card, Hairline, Note, Pad, Row, Screen, StepBar, STROKE, T, TopBar } from '../components/ui';
import { SavingsPlanSheet } from '../components/SavingsPlanSheet';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { InsuranceRow } from '../components/InsuranceRow';
import { BNPL, everyLabel, quotePlan, quoteSavingsPlan, recommendedTenure, usableFrequency, type SavingsSelection, useLoanTerms, compulsorySavingsPerPayment } from '../lib/bnpl';
import { kycFrequency, kycTenure } from '../lib/kycBike';
const pickedFrequency = () => usableFrequency(kycFrequency());
import { naira } from '../lib/format';

/** 3.8 Choose a plan — every fee is shown before the total, with optional savings plans in a bottom sheet. */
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
  const [savingsPlan, setSavingsPlan] = useState<SavingsSelection>({ type: 'none' });
  const [sheetOpen, setSheetOpen] = useState(false);

  // In the application: bank (done) → this plan → guarantors (last) → review.
  const next = async () => {
    choosePlan(bike.id, { tenure, savingsPlan, repaymentIntervalDays: pickedFrequency() });
    if (!fromApply) { nav.push('Apply', { bike, tenure, savingsPlan, repaymentIntervalDays: pickedFrequency() }); return; }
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

  const sq = quoteSavingsPlan(savingsPlan, tenure);
  const q = quotePlan(price, tenure, BNPL.interestRate, sq.equivalentDailyRate, pickedFrequency());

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
            const tSq = quoteSavingsPlan(savingsPlan, t);
            return (
              <Pressable key={t} onPress={() => setTenure(t)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ flex: 1, paddingVertical: 12, borderRadius: 15, alignItems: 'center',
                  backgroundColor: on ? c.tint : c.surface, borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
                <Text style={{ fontFamily: font.semibold, fontSize: 15, color: on ? c.brandOnSurface : c.ink }}>{t} months</Text>
                <Text style={{ fontFamily: font.regular, fontSize: 12, marginTop: 2, color: on ? c.brandOnSurface : c.ink2, fontVariant: ['tabular-nums'] }}>
                  {naira(quotePlan(price, t, BNPL.interestRate, tSq.equivalentDailyRate, pickedFrequency()).installmentAmount)}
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
          <T v="amount" style={{ marginTop: 2 }}>{naira(q.installmentAmount + compulsorySavingsPerPayment(pickedFrequency()))}</T>
          <T v="caption">{everyLabel(pickedFrequency())} · {q.numberOfInstallments} payments</T>
          {compulsorySavingsPerPayment(pickedFrequency()) > 0 ? <T v="caption">Includes {naira(compulsorySavingsPerPayment(pickedFrequency()))} savings, paid back when the plan ends</T> : null}
          <T v="caption" style={{ marginTop: 4 }}>First payment on the day you receive your bike</T>
        </View>

        <Card style={{ marginTop: 22, paddingHorizontal: 18, paddingVertical: 6 }}>
          <Row label={bike.name} value={naira(price)} />
          <Row label="Down payment" value={naira(0)} />
          <Row label={`Interest · ${BNPL.interestRate}% monthly`} value={naira(q.totalInterest)} />
          <Row label="Processing fee" value={naira(q.processingFee)} />
          <InsuranceRow value={naira(q.healthInsuranceFee)} />
          <Row
            label={sq.type === 'none' ? 'Savings (optional)' : `Savings · ${sq.intervalLabel}`}
            value={sq.type === 'none' ? 'Not added' : naira(q.totalSavings)}
          />
          <Hairline />
          <Row label="Total repayable" value={naira(q.totalRepayable)} bold />
        </Card>

        {/* Optional Savings Plans trigger -> opens Bottom Sheet */}
        <Card
          onPress={() => setSheetOpen(true)}
          style={{ marginTop: 14, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: sq.type !== 'none' ? c.brandOnSurface : c.line }}
        >
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
            <PiggyBank size={20} color={c.brandOnSurface} strokeWidth={STROKE} />
          </View>
          <View style={{ flex: 1 }}>
            <T v="bodyMedium">Daily saving plans (optional)</T>
            <T v="caption">
              {sq.type === 'none'
                ? 'Tap to choose Daily, Weekly, Monthly, or Custom savings'
                : `${sq.intervalLabel} · ${naira(sq.monthlyContribution)}/mo (+${sq.interestRatePercent}%/mo interest)`}
            </T>
          </View>
          <ChevronRight size={18} color={c.ink3} />
        </Card>

        {sq.type !== 'none' ? (
          <Note icon={Info}>
            Your optional savings ({naira(sq.totalPrincipalSaved)} over {tenure} months) earn +{sq.interestRatePercent}% monthly interest (est. +{naira(sq.estimatedInterest)}) and unlock when your plan ends.
          </Note>
        ) : (
          <Note icon={Info}>
            Savings are optional. You can pick a Daily, Weekly, Monthly, or Custom savings plan above to earn monthly interest while you repay.
          </Note>
        )}
      </Pad>

      <SavingsPlanSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        value={savingsPlan}
        onChange={setSavingsPlan}
        tenureMonths={tenure}
      />
    </Screen>
  );
}
