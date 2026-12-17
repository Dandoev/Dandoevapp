// ============================================================
// Pickup appointment: when an approved rider comes to collect their bike.
//
// Flow: staff approve the application and set a pickup date (and where). The rider is told
// "come on <date> to pick up your bike". On the day staff unbox the bike in front of them,
// assign it (enter the chassis, battery, charger, IMEI… numbers), then the rider scans the
// handover QR code to confirm pickup (see handover.ts). Staff can move the date; the rider
// is told again.
//
// Stored in system_configs as `pickup:<loanId>`.
// ============================================================
import prisma from './prisma';
import { enqueueNotification } from './queue';

const PREFIX = 'pickup:';

export type Pickup = { at: string; place: string | null; note: string | null; setBy: string; setAt: string };

/** "Friday 12 December 2026, 10:00 am" in Lagos time. */
export function pickupWhen(at: string): string {
  return new Date(at).toLocaleString('en-NG', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos',
  });
}

export async function getPickup(loanId: string): Promise<Pickup | null> {
  const row = await prisma.systemConfig.findUnique({ where: { key: PREFIX + loanId } });
  if (!row) return null;
  try { return JSON.parse(row.value) as Pickup; } catch { return null; }
}

/** Pickup appointments for several plans at once (loan id → appointment). */
export async function getPickups(loanIds: string[]): Promise<Map<string, Pickup>> {
  if (!loanIds.length) return new Map();
  const rows = await prisma.systemConfig.findMany({ where: { key: { in: loanIds.map((id) => PREFIX + id) } } });
  const out = new Map<string, Pickup>();
  for (const r of rows) {
    try { out.set(r.key.slice(PREFIX.length), JSON.parse(r.value) as Pickup); } catch { /* skip */ }
  }
  return out;
}

/** Save the appointment. `notify` tells the rider (push and email). */
export async function setPickup(
  loanId: string,
  input: { at: string; place?: string | null; note?: string | null },
  staffId: string,
  notify: 'set' | 'moved' | false,
): Promise<Pickup> {
  const p: Pickup = { at: new Date(input.at).toISOString(), place: input.place?.trim() || null, note: input.note?.trim() || null, setBy: staffId, setAt: new Date().toISOString() };
  const v = JSON.stringify(p);
  await prisma.systemConfig.upsert({ where: { key: PREFIX + loanId }, create: { key: PREFIX + loanId, value: v }, update: { value: v } });

  if (notify) {
    const loan = await prisma.loan.findUnique({ where: { id: loanId }, select: { userId: true, bike: { select: { name: true } } } });
    if (loan) {
      const where = p.place ? ` at ${p.place}` : '';
      const extra = p.note ? ` ${p.note}` : '';
      // Direct debit is part of the plan and checked at handover: if it isn't set up yet, the
      // pickup message carries the link (and goes by SMS too), so it's done before they arrive.
      const dd = await import('./direct-debit');
      const needsDirectDebit = (await dd.directDebitRequired()) && !(await dd.hasApprovedOrReadyDirectDebit(loan.userId));
      const ddText = needsDirectDebit
        ? ` Before you come, set up automatic payments from your bank: it's part of your plan agreement, and we can't hand over the bike until it's done. It takes about 2 minutes (your bank may ask for a small verification transfer): ${dd.directDebitLink(loan.userId)}`
        : '';
      await enqueueNotification({
        userId: loan.userId,
        type: 'pickup_scheduled',
        title: notify === 'moved' ? 'Your pickup date has changed' : 'Come and pick up your bike',
        message: `Please come on ${pickupWhen(p.at)}${where} to pick up your ${loan.bike.name}. We'll unbox it with you, record its numbers, and you'll scan a QR code in the app to confirm you've got it. Your first payment is due that day.${extra}${ddText}`,
        channels: needsDirectDebit ? ['email', 'push', 'sms'] : ['email', 'push'],
      });
      if (needsDirectDebit) await dd.markDirectDebitLinkSent(loan.userId);
    }
  }
  return p;
}
