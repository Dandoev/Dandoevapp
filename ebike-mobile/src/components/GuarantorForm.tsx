import React from 'react';
import { Text, View } from 'react-native';
import { Briefcase, Users } from 'lucide-react-native';
import { Card, Field, Pill, STROKE, T } from './ui';
import { font, useTheme } from '../theme';

/** Two guarantors: one family member or friend, and one working person. */
export const GUARANTOR_KINDS = [
  {
    kind: 'family_friend' as const,
    title: 'Family member or friend',
    hint: 'Someone close to you: a parent, brother, sister, spouse or good friend.',
    relationships: ['Parent', 'Brother / sister', 'Spouse', 'Other relative', 'Friend'],
  },
  {
    kind: 'professional' as const,
    title: 'Working person',
    hint: 'Someone with a steady job or business, like a civil servant, company worker or business owner.',
    relationships: ['Employer / boss', 'Colleague', 'Friend', 'Relative', 'Neighbour'],
  },
];
export const JOB_TYPES = ['Civil servant', 'Company staff', 'Business owner', 'Professional (teacher, nurse…)'];

export type GuarantorDraft = { fullName: string; phone: string; email: string; relationship: string; jobType?: string };

export const emptyGuarantors = (): GuarantorDraft[] => [
  { fullName: '', phone: '', email: '', relationship: '' },
  { fullName: '', phone: '', email: '', relationship: '', jobType: '' },
];

/** Field errors keyed g0name, g1phone, g1job… (empty when the form is fine). */
export function validateGuarantors(g: GuarantorDraft[], ownPhone?: string | null): Record<string, string> {
  const e: Record<string, string> = {};
  const digits = (p: string) => p.replace(/\D/g, '').slice(-10);
  g.forEach((x, i) => {
    if (x.fullName.trim().split(/\s+/).length < 2) e[`g${i}name`] = 'Type their first and last name';
    if (!/^[789]\d{9}$/.test(digits(x.phone))) e[`g${i}phone`] = 'Type a valid Nigerian phone number';
    else if (ownPhone && digits(x.phone) === digits(ownPhone)) e[`g${i}phone`] = "This is your own number. Use someone else's.";
    if (x.email.trim() && !/^\S+@\S+\.\S+$/.test(x.email.trim())) e[`g${i}email`] = 'Type a valid email, or leave it empty';
    if (!x.relationship) e[`g${i}rel`] = 'Choose one';
    if (i === 1 && !x.jobType) e.g1job = 'Choose their kind of work';
  });
  if (g[0].phone && digits(g[0].phone) === digits(g[1].phone)) e.g1phone = 'Use two different people';
  return e;
}

/** The body the server expects for each guarantor. */
export const guarantorPayload = (g: GuarantorDraft[]) =>
  g.map((x, i) => ({
    fullName: x.fullName.trim(), phone: x.phone.trim(), relationship: x.relationship, email: x.email.trim() || undefined,
    kind: GUARANTOR_KINDS[i].kind, ...(i === 1 && x.jobType ? { jobType: x.jobType } : {}),
  }));

function Label({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginBottom: 8 }}>{children}</Text>;
}
function ErrorText({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.crit, marginBottom: 14, marginTop: 6 }}>{children}</Text>;
}

/** The two guarantor cards. `locked` cards (already accepted) are shown but can't be edited. */
export function GuarantorForm({ g, setG, errors, locked = [false, false] }: {
  g: GuarantorDraft[]; setG: (v: GuarantorDraft[]) => void; errors: Record<string, string>; locked?: boolean[];
}) {
  const c = useTheme();
  const u = (i: number, k: keyof GuarantorDraft) => (v: string) => setG(g.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <View>
      {GUARANTOR_KINDS.map((k, i) => {
        const x = g[i];
        const off = !!locked[i];
        return (
          <Card key={k.kind} style={{ padding: 16, marginBottom: 14, opacity: off ? 0.7 : 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
                {i === 0 ? <Users size={18} color={c.brandOnSurface} strokeWidth={STROKE} /> : <Briefcase size={18} color={c.brandOnSurface} strokeWidth={STROKE} />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: font.medium, fontSize: 12, letterSpacing: 0.6, color: c.ink3 }}>{`GUARANTOR ${i + 1}`}</Text>
                <T v="headline">{k.title}</T>
              </View>
            </View>
            {off ? (
              <T v="caption" style={{ marginTop: 10 }}>{`${x.fullName} has accepted. Nothing to change.`}</T>
            ) : (
              <>
                <T v="caption" style={{ marginTop: 8, marginBottom: 16 }}>{k.hint}</T>
                <Field label="Full name" value={x.fullName} onChangeText={u(i, 'fullName')} autoComplete="name" error={errors[`g${i}name`]} />
                <Field label="Phone number" value={x.phone} onChangeText={u(i, 'phone')} keyboardType="phone-pad" placeholder="0803 123 4567" error={errors[`g${i}phone`]} />
                <Field label="Email (optional)" value={x.email} onChangeText={u(i, 'email')} keyboardType="email-address" autoCapitalize="none" error={errors[`g${i}email`]} />
                {i === 1 ? (
                  <>
                    <Label>What work do they do?</Label>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {JOB_TYPES.map(j => <Pill key={j} label={j} selected={x.jobType === j} onPress={() => u(i, 'jobType')(j)} />)}
                    </View>
                    {errors.g1job ? <ErrorText>{errors.g1job}</ErrorText> : <View style={{ height: 16 }} />}
                  </>
                ) : null}
                <Label>How do you know them?</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {k.relationships.map(r => <Pill key={r} label={r} selected={x.relationship === r} onPress={() => u(i, 'relationship')(r)} />)}
                </View>
                {errors[`g${i}rel`] ? <ErrorText>{errors[`g${i}rel`]}</ErrorText> : null}
              </>
            )}
          </Card>
        );
      })}
    </View>
  );
}
