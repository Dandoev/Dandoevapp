import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { Download, Eye, Share2 } from 'lucide-react-native';
import { Button } from './ui';
import { downloadInvoice, shareInvoice, viewInvoice } from '../lib/invoice';

/** View, download or share the invoice of one plan. */
export function InvoiceActions({ loanId }: { loanId: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = (key: string, what: (id: string) => Promise<void>) => async () => {
    if (busy) return;
    setBusy(key);
    try {
      await what(loanId);
    } catch (e) {
      Alert.alert("Couldn't open your invoice", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Button small variant="secondary" icon={Eye} title="View invoice" loading={busy === 'view'} onPress={run('view', viewInvoice)} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button small variant="secondary" icon={Download} title="Download" loading={busy === 'download'} onPress={run('download', downloadInvoice)} style={{ flex: 1 }} />
        <Button small variant="secondary" icon={Share2} title="Share" loading={busy === 'share'} onPress={run('share', shareInvoice)} style={{ flex: 1 }} />
      </View>
    </View>
  );
}
