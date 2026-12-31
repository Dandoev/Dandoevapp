import React from 'react';
import { RefreshControl, View } from 'react-native';
import { BikeImage, Card, ErrorState, Pad, Screen, Skeleton, T, TopBar } from '../components/ui';
import { InvoiceActions } from '../components/InvoiceActions';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { getInvoice } from '../lib/invoice';
import { dayMonthYear } from '../lib/format';
import type { Loan } from '../lib/types';

/** Invoices for the bikes this rider has picked up, dated the day they picked each one up. */
export default function InvoicesScreen() {
  const nav = useNav();
  const q = useAsync(async () => {
    const loans = ((await api<{ data: Loan[] }>('/api/loans')).data ?? []).filter(l => l.disbursedAt);
    // One invoice that can't be read doesn't hide the others.
    return Promise.all(loans.map(async loan => ({ loan, invoice: await getInvoice(loan.id).catch(() => null) })));
  });

  return (
    <Screen topBar={<TopBar title="My invoices" onBack={nav.back} />} refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}>
      <Pad style={{ paddingTop: 12, gap: 14 }}>
        {q.loading ? <Skeleton w="100%" h={180} r={20} /> : null}
        {q.error && !q.data ? <ErrorState title="Couldn't load your invoices" message={q.error.message} onRetry={q.refresh} /> : null}
        {q.data?.length === 0 ? <ErrorState title="No invoices yet" message="Your invoice appears here on the day you pick up your bike." /> : null}
        {q.data?.map(({ loan, invoice }) => (
          <Card key={loan.id} style={{ padding: 16, gap: 14 }}>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <BikeImage uri={loan.bike.images?.[0]} height={52} radius={12} style={{ width: 64 }} />
              <View style={{ flex: 1 }}>
                <T v="headline">{loan.bike.name}</T>
                {invoice ? <T v="caption">{`${invoice.number}${invoice.voided ? ' · Cancelled' : ''}`}</T> : null}
                <T v="caption">{`Picked up ${dayMonthYear(loan.disbursedAt!)}`}</T>
              </View>
            </View>
            {invoice ? <InvoiceActions loanId={loan.id} /> : <T v="caption">This invoice isn't available right now. Pull down to try again, or contact support.</T>}
          </Card>
        ))}
      </Pad>
    </Screen>
  );
}
