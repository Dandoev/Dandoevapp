import React from 'react';
import { CircleCheck } from 'lucide-react-native';
import { Button, Pad, Screen, StatusHeader } from '../components/ui';
import { useNav, useParams } from '../navigation';

/**
 * Shown once all KYC steps (details, work, selfie & NIN, BVN, proof of address) are submitted/verified.
 * No levels — if the rider came from a bike's Buy Now, Pay Later button, takes them straight to select their loan plan.
 */
export default function KycLevelDoneScreen() {
  const nav = useNav();
  const params = useParams<'KycLevelDone'>();
  const bike = params?.bike;

  return (
    <Screen
      footer={
        bike ? (
          <>
            <Button title="Select loan plan" onPress={() => nav.replace('PlanPicker', { bike })} />
            <Button variant="text" title="Back to home" onPress={() => nav.reset('Main')} />
          </>
        ) : (
          <Button title="Choose a bike" onPress={() => nav.reset('Main', { tab: 'Shop' })} />
        )
      }
    >
      <Pad style={{ paddingTop: 64 }}>
        <StatusHeader icon={CircleCheck} tone="pos" title="KYC complete" align="center">
          {bike
            ? `Your KYC is complete. You can now pick your loan plan for the ${bike.name}.`
            : 'Your KYC is complete. You can now apply for Buy Now, Pay Later on any eligible bike.'}
        </StatusHeader>
      </Pad>
    </Screen>
  );
}
