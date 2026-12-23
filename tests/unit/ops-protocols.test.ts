// Rider operations: the pure parts of the bike (Omni) and cabinet (China Tower) protocols,
// plus door codes and swap pricing. No database is touched.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('../../src/lib/prisma', () => ({ default: {} }));

import { batteryLevel, nmeaToDeg, omniOut, parseOmniLine } from '@/lib/ops/omni';
import { JsonStream } from '@/lib/ops/tower';
import { parseDoorCode } from '@/lib/ops/swap-engine';
import { DEFAULT_OPS_SETTINGS, priceFor } from '@/lib/ops/settings';
import { distanceM, isOpenNow } from '@/lib/ops/common';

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
