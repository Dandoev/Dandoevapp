import React from 'react';
import { View } from 'react-native';
import { PartyPopper } from 'lucide-react-native';
import { BikeImage, Button, Card, Pad, Screen, T } from '../components/ui';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { naira } from '../lib/format';

/**
 * Congratulations: shown once all five KYC steps (details, work, selfie & NIN, BVN, proof of
 * address) are done. Riders choose their bike before KYC, so it leads straight on to the
 * application: connect the bank, choose the plan, then add the guarantors.
 */
export default function KycLevelDoneScreen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'KycLevelDone'>();
  const bike = params?.bike;

  return (
    <Screen
      footer={
        bike ? (
          <>
            <Button title="Continue: connect your bank" onPress={() => nav.replace('Apply', { bike })} />
            <Button variant="text" title="Back to home" onPress={() => nav.reset('Main')} />
          </>
        ) : (
          <Button title="Choose a bike" onPress={() => nav.reset('Main', { tab: 'Shop' })} />
        )
      }
    >
      <Pad style={{ paddingTop: 48, alignItems: 'center' }}>
        <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: c.posTint, alignItems: 'center', justifyContent: 'center' }}>
          <PartyPopper size={46} color={c.pos} strokeWidth={1.6} />
        </View>
        <T v="title1" style={{ marginTop: 22, textAlign: 'center' }}>Congratulations!</T>
        <T v="body" style={{ marginTop: 10, textAlign: 'center' }}>
          {bike
            ? `Your KYC is complete. Next for your ${bike.name}: connect your bank, choose your plan, then add your 2 guarantors.`
            : 'Your KYC is complete. Choose a bike to get it on Buy Now, Pay Later.'}
        </T>
        {bike ? (
          <Card style={{ padding: 16, marginTop: 28, alignSelf: 'stretch' }}>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <BikeImage uri={bike.images?.[0]} height={60} radius={12} style={{ width: 76 }} />
              <View style={{ flex: 1 }}>
                <T v="headline">{bike.name}</T>
                <T v="caption" tabular>{naira(Number(bike.price))}</T>
              </View>
            </View>
          </Card>
        ) : null}
        <T v="caption" style={{ marginTop: 18, textAlign: 'center' }}>
          You won&apos;t need to do KYC again for your next bike.
        </T>
      </Pad>
    </Screen>
  );
}
