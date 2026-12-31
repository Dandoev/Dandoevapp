import React, { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Bike, CircleCheck, Keyboard, QrCode, ScanLine } from 'lucide-react-native';
import { BikeImage, Button, Card, Field, Hairline, Note, Pad, Row, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { InvoiceActions } from '../components/InvoiceActions';
import { useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { captureLocationOnce } from '../lib/location';

type Details = {
  loanId: string; reference: string; bike: string; image: string | null; staffName?: string;
  chassisNumber: string | null; bikeSerialNumber: string | null; batteryNumber1: string | null; batteryNumber2: string | null;
  chargerNumber: string | null; imeiNumber: string | null;
};
const NUMBERS = ['chassisNumber', 'bikeSerialNumber', 'batteryNumber1', 'batteryNumber2', 'chargerNumber', 'imeiNumber'] as const;
type Input = { qr?: string; code?: string };

/**
 * "I've picked up my bike": the rider scans the QR code staff show them (or types the 6-digit
 * code), checks the bike's numbers, and confirms. That records the handover and starts their
 * payments today.
 */
export default function PickupScreen() {
  const nav = useNav();
  const c = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<'scan' | 'code'>('scan');
  const [code, setCode] = useState('');
  const [input, setInput] = useState<Input | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const scanned = useRef(false);

  const check = async (i: Input) => {
    setBusy(true);
    try {
      const res = await api<{ data: Details }>('/api/loans/handover', { method: 'POST', body: { action: 'check', ...i } });
      setInput(i);
      setDetails(res.data);
    } catch (e) {
      Alert.alert("That code didn't work", e instanceof Error ? e.message : 'Please try again.', [{ text: 'OK', onPress: () => { scanned.current = false; } }]);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!input) return;
    setBusy(true);
    try {
      // Recorded once, with permission, as proof of where the bike was handed over. Declining never blocks.
      const location = await captureLocationOnce();
      await api('/api/loans/handover', { method: 'POST', body: { action: 'confirm', ...input, ...(location ? { location } : {}) } });
      setDone(true);
    } catch (e) {
      // Staff corrected the numbers since the scan: show the new ones to check, no need to scan again.
      const fresh = await api<{ data: Details }>('/api/loans/handover', { method: 'POST', body: { action: 'check', ...input } }).then(r => r.data).catch(() => null);
      if (fresh && details && NUMBERS.some(k => fresh[k] !== details[k])) {
        setDetails(fresh);
        Alert.alert('The bike\'s numbers were updated', 'Check the new numbers against the bike, then confirm.');
        return;
      }
      Alert.alert("Couldn't confirm", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const home = () => nav.reset('Main');

  if (done && details) {
    return (
      <Screen topBar={<TopBar onClose={home} />} footer={<Button title="Back to home" onPress={home} />}>
        <Pad style={{ paddingTop: 20 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Enjoy your new bike">
            {`You've confirmed you picked up your ${details.bike}. Your payment plan starts today: your first payment is due today, and you can see every payment on Home.`}
          </StatusHeader>
          <T v="overline" style={{ marginTop: 28, marginBottom: 10 }}>Your invoice is ready</T>
          <InvoiceActions loanId={details.loanId} />
          <T v="caption" style={{ marginTop: 10 }}>You can always find it in Profile, under My invoices.</T>
        </Pad>
      </Screen>
    );
  }

  if (details) {
    const rows: [string, string | null][] = [
      ['Chassis / frame number', details.chassisNumber], ['Bike serial number', details.bikeSerialNumber],
      ['Battery number', details.batteryNumber1], ['Second battery', details.batteryNumber2],
      ['Charger number', details.chargerNumber], ['Tracker IMEI', details.imeiNumber],
    ];
    return (
      <Screen
        topBar={<TopBar title="Check your bike" onBack={() => { setDetails(null); setInput(null); scanned.current = false; }} />}
        footer={<Button title="Yes, I've got this bike" loading={busy} onPress={confirm} />}>
        <Pad style={{ paddingTop: 12 }}>
          <T v="body" color={c.ink2}>Check these numbers against the bike in front of you before you confirm.</T>
          <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 18 }}>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', paddingVertical: 12 }}>
              <BikeImage uri={details.image} height={52} radius={12} style={{ width: 64 }} />
              <View style={{ flex: 1 }}><T v="headline">{details.bike}</T><T v="caption">Plan ref. {details.reference}</T></View>
            </View>
            <Hairline />
            {rows.filter(([, v]) => v).map(([k, v]) => <Row key={k} label={k} value={v!} />)}
          </Card>
          <View style={{ marginTop: 18 }}>
            <Note icon={Bike}>
              {`${details.staffName ? `Handed over by ${details.staffName}. ` : ''}When you confirm, your payment plan starts today and your first payment is due today. If anything doesn't match, don't confirm: tell the staff member.`}
            </Note>
          </View>
        </Pad>
      </Screen>
    );
  }

  return (
    <Screen topBar={<TopBar title="Pick up your bike" onBack={nav.back} />} scroll={mode === 'code'}>
      <Pad style={{ paddingTop: 8, flex: 1 }}>
        <T v="body" color={c.ink2}>
          {mode === 'scan' ? 'Scan the QR code the DandoEv staff member shows you, on their screen or the printed handover sheet.' : 'Enter the 6-digit code under the QR code.'}
        </T>

        {mode === 'scan' ? (
          <View style={{ marginTop: 18 }}>
            {!permission ? null : !permission.granted ? (
              <Card style={{ padding: 18, alignItems: 'center', gap: 12 }}>
                <QrCode size={40} color={c.ink2} />
                <T v="body" style={{ textAlign: 'center' }}>Allow the camera to scan the handover code.</T>
                <Button title="Allow camera" onPress={requestPermission} />
              </Card>
            ) : (
              <View style={{ borderRadius: 20, overflow: 'hidden', aspectRatio: 1, backgroundColor: '#000' }}>
                <CameraView
                  style={{ flex: 1 }}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={busy ? undefined : ({ data }) => {
                    if (scanned.current) return;
                    scanned.current = true;
                    check({ qr: data });
                  }}
                />
                <View pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
                  <ScanLine size={180} color="rgba(255,255,255,0.7)" strokeWidth={1} />
                </View>
              </View>
            )}
            <Button title="Enter the code instead" variant="secondary" icon={Keyboard} style={{ marginTop: 16 }} onPress={() => setMode('code')} />
          </View>
        ) : (
          <View style={{ marginTop: 18, gap: 14 }}>
            <Field label="Handover code" value={code} onChangeText={t => setCode(t.replace(/[^0-9]/g, '').slice(0, 6))}
              keyboardType="number-pad" maxLength={6} placeholder="6 digits" autoFocus />
            <Button title="Continue" loading={busy} disabled={code.length !== 6} onPress={() => check({ code })} />
            <Button title="Scan the QR code instead" variant="secondary" icon={QrCode} onPress={() => { scanned.current = false; setMode('scan'); }} />
          </View>
        )}
      </Pad>
    </Screen>
  );
}
