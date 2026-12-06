import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';

/**
 * Service to manage defaulted loan recovery cases.
 */
export async function transitionRecoveryStage(
  caseId: string, 
  newStage: string, 
  actorId?: string, 
  notes?: string
) {
  const log = logger.child({ service: 'recovery-service', caseId, newStage });
  log.info('Transitioning recovery stage');

  try {
    const recoveryCase = await prisma.recoveryCase.update({
      where: { id: caseId },
      data: {
        stage: newStage as any,
        activities: {
          create: {
            action: `stage_transition`,
            actorId,
            notes: `Stage changed to ${newStage.replace('_', ' ')}. ${notes || ''}`
          }
        }
      },
      include: { loan: { include: { user: true } } }
    });

    // Handle stage-specific side effects
    switch (newStage) {
      case 'guarantor_escalation':
        await notifyGuarantorsOfEscalation(recoveryCase.loanId);
        break;
      case 'demand_letter':
        // logic to generate and send PDF
        break;
      case 'legal_action':
        await notifyBuyerOfLegalAction(recoveryCase.loan.userId);
        break;
    }

    return recoveryCase;
  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to transition recovery stage');
    throw error;
  }
}

async function notifyGuarantorsOfEscalation(loanId: string) {
  const guarantors = await prisma.guarantor.findMany({
    where: { loanId, status: 'accepted' }
  });

  for (const g of guarantors) {
    if (!g.email && !g.phone) continue;
    await enqueueNotification({
      userId: g.applicantUserId, // context only: delivered to the guarantor below
      to: { email: g.email, phone: g.phone },
      type: 'recovery_guarantor_escalation',
      title: 'A plan you guaranteed needs urgent attention',
      message: `Hello ${g.fullName.split(' ')[0]}, the DandoEv bike plan you guaranteed is still unpaid and has been passed to our recovery team. Please contact the customer as soon as possible to help them settle it.`,
      channels: ['email', 'whatsapp', 'sms']
    });
  }
}

async function notifyBuyerOfLegalAction(userId: string) {
  await enqueueNotification({
    userId,
    type: 'recovery_legal_action',
    title: 'Your plan has been passed to our legal team',
    message: 'Your unpaid balance has been passed to our legal recovery team, and legal action may follow if it is not settled. Pay now in the app, or contact us to agree a way forward.',
    channels: ['email', 'push', 'whatsapp', 'sms']
  });
}
