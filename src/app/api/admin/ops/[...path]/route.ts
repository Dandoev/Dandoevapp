// ============================================================
// Admin → Operations API (/api/admin/ops/*). Staff only; device and door control
// only for super and logistics admins (BRD BIKE-02, SWAP-07, ADM-06).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import logger from '@/lib/logger';
import * as ops from '@/lib/ops/admin-ops';
import { listServices } from '@/lib/ops/service';
import { faultAction, faultFiles, listCentres, listFaults, saveCentre } from '@/lib/ops/repairs';
import { RiderControlError } from '@/lib/ops/rider-control';
import { csvResponse } from '@/lib/csv';

const VIEW = ['super_admin', 'operations_admin', 'finance_admin', 'compliance_officer'];
const CONTROL = ['super_admin', 'operations_admin'];
const PRICING = ['super_admin', 'finance_admin'];
const SETTINGS = ['super_admin'];
// Exports carry rider names and movements: only these roles (ADM-05, ADM-06).
const EXPORT = ['super_admin', 'operations_admin', 'finance_admin'];

const json = (data: unknown, status = 200) => NextResponse.json({ success: true, data }, { status });
const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

async function pathOf(ctx: ApiContext): Promise<string[]> {
  const p = await ctx.params;
  return (p?.path as string[]) ?? [];
}

function handle(fn: (req: NextRequest, ctx: ApiContext, path: string[]) => Promise<NextResponse>) {
  return async (req: NextRequest, ctx: ApiContext) => {
    const path = await pathOf(ctx);
    try {
      return await fn(req, ctx, path);
    } catch (e) {
      if (e instanceof ops.OpsError || e instanceof RiderControlError) return fail(e.status, e.message);
      logger.error({ error: (e as Error).message, path }, 'Admin ops API failed');
      return fail(500, 'Something went wrong.');
    }
  };
}

export const GET = withRoles(VIEW, handle(async (req, _ctx, path) => {
  const q = req.nextUrl.searchParams;
  switch (path[0]) {
    case 'overview': return json(await ops.overview());
    case 'bikes': return json(path[1] ? await ops.bikeDetail(path[1]) : await ops.listBikes(q.get('q') ?? '', q.get('filter') ?? 'all'));
    case 'batteries': return json(path[1] ? await ops.batteryDetail(decodeURIComponent(path[1])) : await ops.listBatteries(q.get('q') ?? '', q.get('status') ?? 'all'));
    case 'cabinets': return json(path[1] ? await ops.cabinetDetail(path[1]) : await ops.listCabinets());
    case 'yunku': return json(await ops.yunkuStatus());
    case 'hazards': return json(await ops.listHazards(q.get('status') ?? 'review'));
    case 'swaps': return json(await ops.listSwaps(q.get('status') ?? 'all'));
    case 'incidents': return json(await ops.listIncidents(q.get('status') ?? 'open'));
    case 'services': return json(await listServices(q.get('status') ?? 'open'));
    case 'faults': return json(path[1] ? await faultFiles(path[1]) : await listFaults(q.get('status') ?? 'open'));
    case 'centres': return json(await listCentres());
    case 'settings': return json(await ops.settings());
    case 'geofences': return json(await ops.listGeofences());
    case 'export': {
      if (!EXPORT.includes(_ctx.user.role)) return fail(403, "Your role can't export.");
      const x = await ops.exportRows(_ctx.user.sub, path[1] ?? '', q.get('status') ?? 'all');
      return csvResponse(x.file, [{ header: x.header, rows: x.rows }]);
    }
  }
  return fail(404, 'Not found');
}));

export const POST = withRoles(VIEW, handle(async (req, ctx, path) => {
  const b = await req.json().catch(() => ({}));
  const staff = ctx.user.sub;
  const role = ctx.user.role;
  const need = (roles: string[]) => {
    if (!roles.includes(role)) throw new ops.OpsError("Your role can't do this.", 403);
  };
  switch (path[0]) {
    case 'devices': need(CONTROL); return json(await ops.attachDevice(staff, b));
    case 'bikes':
      if (path[2] === 'detach') { need(CONTROL); await ops.detachDevice(staff, path[1], String(b.reason ?? '')); return json({}); }
      if (path[2] === 'sign-out') { need(CONTROL); return json(await ops.signRiderOut(staff, path[1], String(b.reason ?? ''))); }
      if (path[2] === 'recovered') { need(CONTROL); await ops.markRecovered(staff, path[1], String(b.reason ?? '')); return json({}); }
      if (path[2] === 'battery') { need(CONTROL); return json(await ops.fitBattery(staff, path[1], b)); }
      if (path[2] === 'cards') { need(CONTROL); await ops.addCard(staff, path[1], b); return json({}); }
      if (path[2] === 'commands') {
        need(['lock', 'unlock'].includes(b.kind) ? CONTROL : VIEW);
        return json(await ops.requestBikeCommand(staff, path[1], b));
      }
      break;
    case 'commands':
      if (path[2] === 'cancel') { need(CONTROL); await ops.cancelCommand(staff, path[1]); return json({}); }
      break;
    case 'cards':
      if (path[2] === 'remove') { need(CONTROL); await ops.removeCard(staff, path[1]); return json({}); }
      break;
    case 'services':
      need(CONTROL);
      if (path[1]) await ops.serviceAction(staff, path[1], b);
      else await ops.addServiceRecord(staff, b);
      return json({});
    case 'faults': need(CONTROL); await faultAction(staff, path[1], b); return json({});
    case 'centres': need(CONTROL); return json(await saveCentre(staff, path[1] ?? null, b));
    case 'batteries':
      need(CONTROL);
      if (!path[1]) return json(await ops.upsertBattery(staff, b));
      await ops.batteryAction(staff, decodeURIComponent(path[1]), b);
      return json({});
    case 'yunku': need(CONTROL); return json(await ops.yunkuAction(staff, b));
    case 'cabinets':
      need(CONTROL);
      if (path[2] === 'doors' && path[3]) { await ops.doorAction(staff, path[1], Number(path[3]), b); return json({}); }
      return json(await ops.saveCabinet(staff, path[1] ?? null, b));
    case 'hazards':
      if (b.action === 'merge') { await ops.mergeHazard(staff, path[1], String(b.intoId ?? '')); return json({}); }
      return json(await ops.hazardAction(staff, path[1], b));
    case 'geofences':
      need(CONTROL);
      if (path[2] === 'delete') { await ops.deleteGeofence(staff, path[1]); return json({}); }
      return json(await ops.saveGeofence(staff, path[1] ?? null, b));
    case 'incidents': await ops.incidentAction(staff, path[1], b); return json({});
    case 'settings':
      need(path[1] === 'pricing' ? PRICING : SETTINGS);
      await ops.saveSettings(staff, path[1], b);
      return json({});
  }
  return fail(404, 'Not found');
}));
