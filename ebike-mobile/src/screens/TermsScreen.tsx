import React from 'react';
import { Text, View } from 'react-native';
import { Banner, Pad, Screen, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { BNPL, everyLabel, paymentWeekday, useLoanTerms } from '../lib/bnpl';
import { naira } from '../lib/format';
import { useNav } from '../navigation';

const SECTIONS: { title: string; paragraphs: string[]; warning?: string }[] = [
  {
    title: '1. Introduction',
    paragraphs: [
      'These Terms and Conditions (the "Terms") and our Privacy Policy govern your access to and use of the DandoEv Platform (the "Platform"), including the mobile application, web-based administrative systems, and any related services (the "Services") made available by DandoEv Limited ("DandoEv", "We", "Us" or "Our").',
      'By accessing or using the Platform, you agree to be bound by these Terms and our Privacy Policy. If you do not agree to these Terms, you must immediately discontinue use of the Platform.',
    ],
  },
  {
    title: '2. Account & registration',
    paragraphs: ['In order to access certain features, you may be required to create an account using your mobile number and complete identity verification procedures. You agree that all information provided shall be accurate and complete.'],
  },
  {
    title: '3. Ownership & user responsibilities',
    paragraphs: ['Where an Asset is acquired through a financing arrangement, legal ownership remains with DandoEv until full payment. You bear full responsibility for the possession, operation, and maintenance of the Asset from delivery.'],
    warning: 'DandoEv shall not be liable for any injury, loss, damage, or accidents arising from your use of the Asset.',
  },
  {
    title: '4. Financing & payments',
    paragraphs: [
      'You agree to make all payments when due, including down payments and installments. You authorize DandoEv to initiate recurring debits from your designated payment method.',
      'Failure to pay may result in penalties, repossession of the Asset, or referral to debt recovery agencies.',
    ],
  },
  {
    title: '5. Restrictions',
    paragraphs: ['You shall not sell, transfer, or dispose of the Asset to any third party until all payment obligations have been fully discharged.'],
  },
];

/** 3.20 Terms & conditions — plain-language summary above the legal text. */
export default function TermsScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const summary = [
    `No down payment. ${BNPL.interestRate}% monthly interest on the bike price.`,
    `You pay ${everyLabel()}${paymentWeekday() ? ` on ${paymentWeekday()}` : ''}, with a ${BNPL.gracePeriodDays}‑day grace period.`,
    `Late payments add a ${BNPL.lateFeePercent}% fee on the missed amount.`,
    'Savings are optional and separate from your bike plan. You can start a daily, weekly or monthly savings plan on the Savings page; it earns monthly interest until its release date.',
    'The bike belongs to DandoEv until your plan is fully paid.',
  ];
  return (
    <Screen topBar={<TopBar title="Terms & conditions" onClose={nav.back} />}>
      <Pad>
        <T v="caption" style={{ marginTop: 6 }}>Last updated 29 March 2026</T>
        <View style={{ marginTop: 14, backgroundColor: c.tint, borderRadius: 18, padding: 18 }}>
          <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>In short</Text>
          {summary.map(line => (
            <View key={line} style={{ flexDirection: 'row', gap: 10, marginTop: 9 }}>
              <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: c.brandOnSurface, marginTop: 7 }} />
              <Text style={{ flex: 1, fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: c.ink }}>{line}</Text>
            </View>
          ))}
        </View>
        {SECTIONS.map(sec => (
          <View key={sec.title} style={{ marginTop: 26 }}>
            <T v="headline">{sec.title}</T>
            {sec.paragraphs.map((p, i) => <T key={i} v="body" style={{ marginTop: 8, fontSize: 14.5 }}>{p}</T>)}
            {sec.warning ? <View style={{ marginTop: 12 }}><Banner tone="crit">{sec.warning}</Banner></View> : null}
          </View>
        ))}
      </Pad>
    </Screen>
  );
}
