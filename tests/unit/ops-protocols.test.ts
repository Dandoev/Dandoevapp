// Rider operations: the pure parts of the bike (Omni) and cabinet (China Tower) protocols,
// plus door codes and swap pricing. No database is touched.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('../../src/lib/prisma', () => ({ default: {} }));

import { batteryLevel, cardNumber, nmeaToDeg, omniOut, parseOmniLine, stillEnough } from '@/lib/ops/omni';
import { JsonStream } from '@/lib/ops/tower';
import { parseDoorCode } from '@/lib/ops/swap-engine';
import { DEFAULT_OPS_SETTINGS, priceFor } from '@/lib/ops/settings';
import { distanceM, isOpenNow } from '@/lib/ops/common';
import { healthLabel } from '@/lib/ops/rider-views';
import { speedNow } from '@/lib/ops/common';
import { helpText, ridingJustNow } from '@/lib/ops/emergency';
import { planFigures, type PlanRow } from '@/lib/ops/rider-plan';
import { autoLockMinutes, controlBlock } from '@/lib/ops/rider-control';
import { serviceDue } from '@/lib/ops/service';
import { averageKmh, chargeUsed, kmByDay } from '@/lib/ops/trips';

describe('Omni TCP lines', () => {
  it('parses a heartbeat with the 0xFFFF prefix and newline', () => {
    const m = parseOmniLine('\xff\xff*SCOR,OM,123456789123456,H0,0,412,28,80,0#\n');
    expect(m).toEqual({ imei: '123456789123456', cmd: 'H0', f: ['0', '412', '28', '80', '0'] });
  });
  it('rejects lines without a 15-digit IMEI', () => {
    expect(parseOmniLine('*SCOR,OM,12345,H0,0#')).toBeNull();
    expect(parseOmniLine('garbage')).toBeNull();
  });
  it('builds server lines', () => {
    expect(omniOut('123456789123456', 'R0', 1, 20, 1234, 1700000000)).toBe('*SCOS,OM,123456789123456,R0,1,20,1234,1700000000#');
    expect(omniOut('123456789123456', 'S6')).toBe('*SCOS,OM,123456789123456,S6#');
  });
  it('converts ddmm.mmmm to degrees, with hemisphere', () => {
    expect(nmeaToDeg('0630.5700', 'N')).toBeCloseTo(6.5095, 4);
    expect(nmeaToDeg('00322.2660', 'E')).toBeCloseTo(3.3711, 4);
    expect(nmeaToDeg('2237.6000', 'S')).toBeCloseTo(-22.6267, 3);
    expect(nmeaToDeg('', 'N')).toBeNull();
  });
});

describe('China Tower JSON stream', () => {
  it('splits back-to-back objects and keeps a partial one for later', () => {
    const s = new JsonStream();
    const a = s.push('{"msgType":110,"devId":"CAB1","txnNo":"1700000000000"}{"msgType":310,"attrList":[{"id":"02106001","doorId":1,"value":"BT01"}]}{"msgType":4');
    expect(a.map((m) => m.msgType)).toEqual([110, 310]);
    const b = s.push('10,"alarmList":[]}');
    expect(b).toEqual([{ msgType: 410, alarmList: [] }]);
  });
  it('ignores braces inside strings', () => {
    const s = new JsonStream();
    expect(s.push('{"msgType":310,"note":"a } b { c"}')).toHaveLength(1);
  });
  it('skips malformed objects without stalling', () => {
    const s = new JsonStream();
    expect(s.push('{bad}{"msgType":110}')).toEqual([{ msgType: 110 }]);
  });
});

describe('Swap door codes and prices', () => {
  it('reads cabinet door QR codes and typed numbers', () => {
    expect(parseDoorCode('DANDOEV-DOOR:CAB-YABA-01:5')).toEqual({ cabinetCode: 'CAB-YABA-01', door: 5 });
    expect(parseDoorCode('door:7')?.door).toBe(7);
    expect(parseDoorCode('hello')).toBeNull();
  });
  it('charges ₦2,000 for a pack returned at 0–19%, nothing set above by default', () => {
    const bands = DEFAULT_OPS_SETTINGS.pricing.bands;
    expect(priceFor(17, bands)).toBe(2000);
    expect(priceFor(0, bands)).toBe(2000);
    expect(priceFor(45, bands)).toBeNull();
    expect(priceFor(null, bands)).toBeNull();
  });
});

describe('Helpers', () => {
  it('measures distance in metres', () => {
    expect(distanceM(6.5, 3.37, 6.51, 3.37)).toBeGreaterThan(1100);
    expect(distanceM(6.5, 3.37, 6.51, 3.37)).toBeLessThan(1120);
  });
  it('treats equal open and close times as 24 hours', () => {
    expect(isOpenNow('00:00', '00:00')).toBe(true);
  });
});

describe('Rider dashboard readings', () => {
  it('shows speed only while it is fresh', () => {
    const now = Date.now();
    const ago = (s: number) => new Date(now - s * 1000);
    expect(speedNow(21.6, ago(10), ago(10), now)).toBe(22);
    expect(speedNow(0, ago(10), ago(10), now)).toBe(0);
    // An old speed isn't "now", even when heartbeats keep the bike online.
    expect(speedNow(21.6, ago(90), ago(5), now)).toBeNull();
    // Parked: it last reported 0 and is still online. Once it goes quiet we can't say.
    expect(speedNow(0, ago(3600), ago(60), now)).toBe(0);
    expect(speedNow(0, ago(3600), ago(3600), now)).toBeNull();
    expect(speedNow(null, ago(0), ago(0), now)).toBeNull();
    expect(speedNow(10, null, ago(0), now)).toBeNull();
  });
  it('labels battery health around the level staff stop issuing at', () => {
    expect(healthLabel(85, 75)).toBe('good');
    expect(healthLabel(84, 75)).toBe('fair');
    expect(healthLabel(74, 75)).toBe('poor');
    expect(healthLabel(89, 90)).toBe('poor');
  });
});

describe('Rider battery warnings', () => {
  it('warns low at the admin level and critical at 10%', () => {
    const warn = DEFAULT_OPS_SETTINGS.battery.riderLowChargeWarn;
    expect(batteryLevel(warn + 1, false, warn)).toBeNull();
    expect(batteryLevel(warn, false, warn)).toBe('low');
    expect(batteryLevel(11, false, warn)).toBe('low');
    expect(batteryLevel(10, false, warn)).toBe('critical');
    expect(batteryLevel(3, false, warn)).toBe('critical');
  });
  it('stays quiet while charging or with no reading', () => {
    expect(batteryLevel(5, true, 20)).toBeNull();
    expect(batteryLevel(null, false, 20)).toBeNull();
  });
});

describe('Rider lock and unlock', () => {
  const now = Date.now();
  const ago = (s: number) => new Date(now - s * 1000);
  const parked = { locked: false, staffHold: false, lostAt: null, speedKmh: 0, speedAt: ago(5), lastSeenAt: ago(5) };
  const code = (kind: 'lock' | 'unlock' | 'mode', d: object) => controlBlock(kind, { ...parked, ...d }, now)?.code ?? null;

  it('locks a parked bike, never a moving one', () => {
    expect(code('lock', {})).toBeNull();
    expect(code('lock', { speedKmh: 12 })).toBe('moving');
    expect(code('mode', { speedKmh: 12 })).toBe('moving');
    expect(code('lock', { lastSeenAt: ago(86400) })).toBe('offline');
  });
  it('never undoes a DandoEv lock or a stolen report', () => {
    expect(code('unlock', { locked: true })).toBeNull();
    expect(code('unlock', { locked: true, staffHold: true })).toBe('staff_hold');
    expect(code('unlock', { locked: true, lostAt: ago(60) })).toBe('lost');
  });
  it('sends the lock only on a standstill reading made after it was asked for', () => {
    const c = { source: 'rider', value: null, requestedAt: ago(20) };
    const d = { speedKmh: 0, speedAt: ago(1), stoppedSince: ago(15) };
    expect(stillEnough(d, c, 60, now)).toBe(true);
    expect(stillEnough({ ...d, speedKmh: 3 }, c, 60, now)).toBe(false);
    expect(stillEnough({ ...d, speedKmh: null }, c, 60, now)).toBe(false);
    expect(stillEnough({ ...d, speedAt: ago(25) }, c, 60, now)).toBe(false); // before the request
    expect(stillEnough({ ...d, stoppedSince: ago(2) }, c, 60, now)).toBe(false); // only just stopped
    expect(stillEnough(d, { ...c, source: 'staff' }, 60, now)).toBe(false); // staff wait longer
  });
  it('uses the rider\'s own auto-lock time over the fleet default', () => {
    const bike = { ...DEFAULT_OPS_SETTINGS.bike, standbyAutoLock: true, autoLockMin: 15 };
    expect(autoLockMinutes(null, bike)).toBe(15);
    expect(autoLockMinutes(0, bike)).toBe(0);
    expect(autoLockMinutes(5, bike)).toBe(5);
    expect(autoLockMinutes(null, DEFAULT_OPS_SETTINGS.bike)).toBe(0);
  });
  it('reads card numbers the way the bike pads them', () => {
    expect(cardNumber('04a1b2c3')).toBe('0000000004A1B2C3');
    expect(cardNumber('0000000004A1B2C3')).toBe('0000000004A1B2C3');
    expect(cardNumber('12')).toBeNull();
  });
});

describe('Rides and service', () => {
  it('averages over the whole ride and skips tiny ones', () => {
    expect(averageKmh(9, 30)).toBe(18);
    expect(averageKmh(0.05, 1)).toBeNull();
    expect(averageKmh(9, 0)).toBeNull();
  });
  it('gives no charge used when the battery changed on the way', () => {
    expect(chargeUsed(80, 62)).toBe(18);
    expect(chargeUsed(20, 95)).toBeNull();
    expect(chargeUsed(null, 50)).toBeNull();
  });
  it('groups the week by Lagos day', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    const days = kmByDay([{ startedAt: new Date('2026-12-19T23:30:00Z'), km: 4 }, { startedAt: new Date('2026-12-20T09:00:00Z'), km: 2.5 }, { startedAt: new Date('2026-12-01T09:00:00Z'), km: 9 }], now);
    expect(days).toHaveLength(7);
    expect(days[6]).toEqual({ date: '2026-12-20', km: 6.5 }); // 23:30 UTC is already the 20th in Lagos
    expect(days.reduce((a, d) => a + d.km, 0)).toBe(6.5);
  });
  it('is due by distance or date, whichever comes first', () => {
    const s = DEFAULT_OPS_SETTINGS.service, now = Date.now(), at = new Date(now - 10 * 86400_000);
    expect(serviceDue(500, { km: 0, at }, s, now)).toMatchObject({ status: 'ok', nextKm: 1000, kmLeft: 500 });
    expect(serviceDue(950, { km: 0, at }, s, now).status).toBe('soon');
    expect(serviceDue(1000, { km: 0, at }, s, now).status).toBe('due');
    expect(serviceDue(null, { km: 0, at: new Date(now - 91 * 86400_000) }, s, now)).toMatchObject({ status: 'due', kmLeft: null });
  });
});

describe('Emergency and plan', () => {
  it('asks "are you OK?" only when the bike was being ridden', () => {
    const now = Date.now(), ago = (s: number) => new Date(now - s * 1000);
    const riding = { locked: false, speedKmh: 18, speedAt: ago(10), stoppedSince: null };
    expect(ridingJustNow(riding, 20, now)).toBe(true);
    expect(ridingJustNow({ ...riding, speedKmh: 0, stoppedSince: ago(20) }, 20, now)).toBe(true); // stopped by the fall
    expect(ridingJustNow({ ...riding, speedKmh: 0, stoppedSince: ago(600) }, 20, now)).toBe(false); // parked
    expect(ridingJustNow({ ...riding, locked: true }, 20, now)).toBe(false);
    expect(ridingJustNow(riding, null, now)).toBe(false); // no ride under way
  });
  it('writes a plain text message with a map link', () => {
    const t = helpText({ name: 'Ada O', phone: '+2348030000001', source: 'sos', lat: 6.5095, lng: 3.3711, at: new Date('2026-12-20T13:05:00Z') });
    expect(t).toBe('Ada O asked for help from the DandoEv app. Location at 14:05: https://maps.google.com/?q=6.50950,3.37110 Call them: +2348030000001. Emergency: 112.');
    expect([...t].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
  });
  it('adds up what is due, with late fees and part payments', () => {
    const row = (n: number, due: string, x: Partial<PlanRow> = {}): PlanRow => ({ id: `r${n}`, installmentNumber: n, dueDate: new Date(`${due}T08:00:00Z`), paidDate: null, status: 'upcoming', amount: 1000, amountPaid: 0, lateFee: 0, ...x });
    const now = new Date('2026-12-20T12:00:00Z');
    const f = planFigures([row(1, '2026-12-06', { status: 'paid', amountPaid: 1000, paidDate: now }), row(2, '2026-12-13', { status: 'partial', amountPaid: 400, lateFee: 20 }), row(3, '2026-12-20'), row(4, '2026-12-27')], now);
    expect(f).toMatchObject({ payNow: 1620, paid: 1400, left: 2620, payments: { total: 4, paid: 1, missed: 1 }, next: { id: 'r2' } });
    expect(planFigures([row(4, '2026-12-27')], now)).toMatchObject({ payNow: 1000, next: { status: 'upcoming' } });
    expect(planFigures([], now)).toMatchObject({ payNow: 0, next: null, endsOn: null });
  });
});
