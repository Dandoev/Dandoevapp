import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { Button, Pad, Screen, T, TopBar } from '../components/ui';
import { useWorkDetails, WorkAreaSelect, WorkCompanyField, WorkTypeChoice } from '../components/WorkDetails';
import { useFocusEffect, useNav } from '../navigation';
import { api } from '../lib/api';

/** Profile → Your work: the kind of work, the company, then the areas they ride in. */
export default function WorkDetailsScreen() {
  const nav = useNav();
  const work = useWorkDetails();
  const [busy, setBusy] = useState(false);
  // Back from changing the company: show the new one.
  useFocusEffect(() => { if (work.q.data) work.q.reload(); });

  const save = async () => {
    setBusy(true);
    try {
      await api('/api/user/work-details', { method: 'PATCH', body: { workType: work.workType, areas: work.areas } });
      nav.back();
    } catch (e: any) {
      Alert.alert("Couldn't save", e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topBar={<TopBar title="Your work" onBack={nav.back} />}
      footer={<Button title="Save" loading={busy} disabled={!work.complete} onPress={save} />}>
      <Pad>
        <T v="title1" style={{ marginBottom: 20 }}>What describes your work?</T>
        <WorkTypeChoice work={work} />
        <View style={{ height: 12 }} />
        {/* No company yet: it is added in KYC, which starts with choosing a bike. */}
        <WorkCompanyField work={work} onPress={() => (work.q.data?.company ? nav.push('KycRider', { change: true }) : nav.push('VerifyIdentity'))} />
        <WorkAreaSelect work={work} />
        <T v="caption">You can choose more than one area.</T>
      </Pad>
    </Screen>
  );
}
