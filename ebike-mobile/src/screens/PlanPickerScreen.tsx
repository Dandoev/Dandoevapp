import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Info } from 'lucide-react-native';
import { Button, Card, Hairline, Note, Pad, Row, Screen, StepBar, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { BNPL, everyLabel, quotePlan } from '../lib/bnpl';
import { naira } from '../lib/format';

/** 3.8 Choose a plan — every fee is shown before the total. */
export default function PlanPickerScreen() {
  const c = useTheme();
  const nav = useNav();
  const { bike } = useParams<'PlanPicker'>();
  const price = Number(bike.price);
  const [tenure, setTenure] = useState(BNPL.defaultTenure);
  const q = quotePlan(price, tenure);

  return (
    <Screen
      topBar={<TopBar title="Choose a plan" onBack={nav.back} />}
      footer={<Button title="Continue" onPress={() => nav.push('Apply', { bike, tenure })} />}
    >
      <Pad>
        <StepBar total={5} current={1} />
        <T v="overline" style={{ marginTop: 24 }}>Repayment period</T>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          {BNPL.tenureOptions.map(t => {
            const on = t === tenure;
            return (
              <Pressable key={t} onPress={() => setTenure(t)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ flex: 1, paddingVertical: 12, borderRadius: 15, alignItems: 'center',
                  backgroundColor: on ? c.tint : c.surface, borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
                <Text style={{ fontFamily: font.semibold, fontSize: 15, color: on ? c.brandOnSurface : c.ink }}>{t} months</Text>
                <Text style={{ fontFamily: font.regular, fontSize: 12, marginTop: 2, color: on ? c.brandOnSurface : c.ink2, fontVariant: ['tabular-nums'] }}>{naira(quotePlan(price, t).installmentAmount)}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={{ alignItems: 'center', marginTop: 26 }}>
          <T v="caption">You'll pay</T>
          <T v="amount" style={{ marginTop: 2 }}>{naira(q.installmentAmount)}</T>
          <T v="caption">{everyLabel()} · {q.numberOfInstallments} payments</T>
          <T v="caption" style={{ marginTop: 4 }}>First payment on the day you receive your bike</T>
        </View>

        <Card style={{ marginTop: 22, paddingHorizontal: 18, paddingVertical: 6 }}>
          <Row label={bike.name} value={naira(price)} />
          <Row label="Down payment" value={naira(0)} />
          <Row label={`Interest · ${BNPL.interestRate}% monthly`} value={naira(q.totalInterest)} />
          <Row label="Processing fee" value={naira(q.processingFee)} />
          <Row label="Health insurance" value={naira(q.healthInsuranceFee)} />
          <Row label={`Savings · ${naira(BNPL.dailySavings)} a day`} value={naira(q.totalSavings)} />
          <Hairline />
          <Row label="Total repayable" value={naira(q.totalRepayable)} bold />
        </Card>
        <Note icon={Info}>
          Your payments include {naira(BNPL.dailySavings)} a day of compulsory savings ({naira(q.totalSavings)} in total). It's held in your savings vault and is yours once your plan ends.
        </Note>
      </Pad>
    </Screen>
  );
}
