import React, { useState } from 'react';
import { Alert } from 'react-native';
import { Button, Pad, Screen, T, TopBar } from '../components/ui';
import { useWorkDetails, WorkAreaSelect, WorkTypeChoice } from '../components/WorkDetails';
import { useNav } from '../navigation';
import { api } from '../lib/api';

/** Profile → Your work: the kind of work and the areas they ride in. Also for riders who joined before we asked. */
export default function WorkDetailsScreen() {
  const nav = useNav();
  const work = useWorkDetails();
  const [busy, setBusy] = useState(false);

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
        <T v="body" style={{ marginTop: 12, marginBottom: 14 }}>Choose every area you ride in.</T>
        <WorkAreaSelect work={work} />
      </Pad>
    </Screen>
  );
}
