import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ opsTrip: { findUnique: vi.fn() }, opsTripPoint: { findMany: vi.fn() } }));
vi.mock('@/lib/prisma', () => ({ default: db }));
vi.mock('@/lib/integration-settings', () => ({ googleMapsKey: async () => 'test-key' }));
import sharp from 'sharp';
import { frameRoute, rideMap } from '@/lib/ops/ride-map';

const route = [{ lat: 6.50951, lng: 3.37112 }, { lat: 6.50483, lng: 3.37454 }, { lat: 6.51528, lng: 3.37523 }];
const mine = { userId: 'u1', bikeUnitId: 'b1', endedAt: new Date() };

describe('framing a route', () => {
  it('keeps the whole route inside the picture, long or short', () => {
    const long = [{ lat: 6.43, lng: 3.42 }, { lat: 6.62, lng: 3.35 }];
    const short = [{ lat: 6.5001, lng: 3.3701 }, { lat: 6.5009, lng: 3.3706 }];
    for (const r of [route, long, short, [route[0], route[0]]]) {
      const f = frameRoute(r);
      expect(f.zoom).toBeLessThanOrEqual(15);
      for (const p of f.line) for (const v of [p.x, p.y]) {
        expect(v).toBeGreaterThanOrEqual(27.9);
        expect(v).toBeLessThanOrEqual(164.1);
      }
    }
  });
  it('north is up and east is right', () => {
    const { line } = frameRoute([{ lat: 6.5, lng: 3.37 }, { lat: 6.51, lng: 3.38 }]);
    expect(line[1].x).toBeGreaterThan(line[0].x);
    expect(line[1].y).toBeLessThan(line[0].y);
  });
});

describe('the ride picture', () => {
  beforeEach(() => {
    db.opsTrip.findUnique.mockResolvedValue(mine);
    db.opsTripPoint.findMany.mockResolvedValue(route);
  });
  it("is only for the rider's own finished rides, with a route", async () => {
    expect(await rideMap('someone', 'b1', 't0', false)).toBeNull();
    expect(await rideMap('u1', 'other', 't0', false)).toBeNull();
    db.opsTrip.findUnique.mockResolvedValue({ ...mine, endedAt: null });
    expect(await rideMap('u1', 'b1', 't0', false)).toBeNull();
    db.opsTrip.findUnique.mockResolvedValue(mine);
    db.opsTripPoint.findMany.mockResolvedValue([route[0]]);
    expect(await rideMap('u1', 'b1', 't0', false)).toBeNull();
  });
  it('asks Google once, without the route, and still draws the line when Google refuses', async () => {
    const plain = await sharp({ create: { width: 192, height: 192, channels: 3, background: '#cccccc' } }).png().toBuffer();
    const google = vi.fn<(url: URL) => Promise<Response>>(async () => new Response(new Uint8Array(plain), { headers: { 'content-type': 'image/png' } }));
    vi.stubGlobal('fetch', google);
    const png = await rideMap('u1', 'b1', 't1', false);
    await rideMap('u1', 'b1', 't1', false);
    expect(google).toHaveBeenCalledTimes(1);
    const asked = String(google.mock.calls[0][0]);
    expect(asked).toContain('center=6.51%2C3.373');
    expect(asked).not.toContain('path');
    for (const p of route) expect(asked).not.toContain(String(p.lat));
    expect(await sharp(png!).metadata()).toMatchObject({ format: 'png', width: 192, height: 192 });

    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 403 })));
    expect((await sharp((await rideMap('u1', 'b1', 't2', true))!).metadata()).width).toBe(192);
    vi.unstubAllGlobals();
  });
});
