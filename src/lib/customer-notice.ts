// ============================================================
// Customer notices — an Activity entry plus a phone push.
//
// The entry is written inside the caller's database transaction, so it only
// exists if the money movement did. The push is queued after the transaction
// commits, so a rolled-back payment never buzzes anyone's phone.
// ============================================================
import { enqueueNotification } from './queue';
import logger from './logger';
import type { TxClient } from './prisma-types';

export interface Notice {
  userId: string;
  type: string;
  title: string;
  message: string;
}

/** Save the Activity entry (inside a transaction) and remember it for pushing. */
export async function saveNotice(tx: TxClient, notice: Notice, outbox: Notice[]) {
  await tx.notification.create({ data: notice });
  outbox.push(notice);
}

/** Push saved notices to the customer's phone. Never throws. */
export function pushNotices(outbox: Notice[]) {
  for (const n of outbox) {
    enqueueNotification({ ...n, channels: ['push'], inApp: false }).catch((error) =>
      logger.error({ error: error.message, userId: n.userId, type: n.type }, 'Could not queue push notification')
    );
  }
}

/** The first entry in a new customer's Activity. */
export function welcomeNotice(userId: string, firstName?: string | null): Notice {
  const name = firstName && firstName !== 'DandoEv' ? `, ${firstName}` : '';
  return {
    userId,
    type: 'welcome',
    title: `Welcome to DandoEv${name}`,
    message: 'Choose an electric bike, pick a plan that suits you and pay in small amounts. When you choose your plan you can also add optional savings: a little put aside with each payment, earning interest, yours to keep. Updates on your payments, savings and pickup will show up here.',
  };
}

export const naira =(amount: number) => `₦${amount.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
