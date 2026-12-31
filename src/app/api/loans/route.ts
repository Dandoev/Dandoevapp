import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, withAuth, withIdempotency, withValidation, type ApiContext } from '@/lib/api-handler';
import { createLoanSchema, type CreateLoanInput } from '@/lib/schemas';
import prisma from '@/lib/prisma';
import { colourGone, orderedColour } from '@/lib/bike-colours';
import { getPickups } from '@/lib/pickup';
import { savingsInPayments } from '@/lib/loan-engine';
import { getKycProgress } from '@/lib/kyc-levels';
import logger from '@/lib/logger';
import { type TxClient } from '@/lib/prisma-types';
import { encryptField } from '@/lib/field-encryption';
import { checkApplicationAddress } from '@/lib/address-check';
import { applicantDeviceLabel } from '@/lib/device-label';
import { getLoanTerms, loanSnapshot } from '@/lib/loan-settings';
import { quotePlan, deliveryFeeFor, allowedFrequencies, defaultFrequency, frequencyOf } from '@/lib/loan-terms';
import { copyKycGuarantorsToLoan, newInviteToken, sendGuarantorInvites, INVITE_DAYS } from '@/lib/guarantor-invites';
import { staffView } from '@/lib/credit-check';
import { broadcastStockUpdates, OutOfStockError, reserveBikeStock, type StockUpdateEvent } from '@/lib/inventory';

/**
 * GET /api/loans — the signed-in person's own loans. Staff get everyone's only when they ask
 * with ?scope=all (the admin dashboard). A staff member who is also a customer sees just
 * their own plan in the app, never another customer's.
 */
export const GET = withAuth(
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      const isAdmin = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'].includes(ctx.user.role)
        && req.nextUrl.searchParams.get('scope') === 'all';
      const loans = await prisma.loan.findMany({
        // Staff: not deleted accounts (their records stay in Payments & Records, anonymised).
        where: isAdmin ? { user: { NOT: { email: { endsWith: '@deleted.invalid' } } } } : { userId: ctx.user.sub },
        include: {
          bike: { select: { name: true, brand: true, price: true, images: true } },
          guarantors: true,
          repayments: { orderBy: { dueDate: 'asc' } },
          // Staff see where the applicant applied from compared with their stated address.
          ...(isAdmin
            ? {
                // Who applied (shown on the admin Applications list).
                user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
                locationCheckpoints: {
                  where: { source: 'loan_application' as const },
                  orderBy: { recordedAt: 'desc' as const },
                  take: 1,
                  select: {
                    id: true, latitude: true, longitude: true, accuracyMeters: true, recordedAt: true,
                    statedAddress: true, statedLatitude: true, statedLongitude: true, statedPrecision: true,
                    distanceFromStatedKm: true, addressCheck: true, addressCheckedAt: true,
                  },
                },
                // Mono's affordability check on their bank account
                creditChecks: { orderBy: { createdAt: 'desc' as const } },
              }
            : { locationCheckpoints: { where: { source: 'loan_application' as const }, take: 1, select: { id: true } } }),
        },
        orderBy: { createdAt: 'desc' },
      });

      const maxBankAccounts = isAdmin ? (await getLoanTerms()).maxBankAccounts : 0;

      // Staff: when the customer accepted a plan staff offered (latest acceptance per application).
      const accepted = new Map<string, { at: Date; details: string | null }>();
      if (isAdmin && loans.length) {
        const logs = await prisma.auditLog.findMany({
          where: {
            resource: 'loan',
            resourceId: { in: loans.map((l: { id: string }) => l.id) },
            OR: [
              { action: 'loan_plan_offer_accepted' },
              // Older entries, from before acceptances had their own action.
              { action: 'loan_plan_changed', details: { contains: 'staff offer' } },
              { action: 'loan_plan_changed', details: { contains: 'accepted the plan staff offered' } },
            ],
          },
          orderBy: { createdAt: 'desc' },
          select: { resourceId: true, createdAt: true, details: true },
        });
        for (const l of logs) if (l.resourceId && !accepted.has(l.resourceId)) accepted.set(l.resourceId, { at: l.createdAt, details: l.details });
      }
      // The device each application was sent from, the location typed instead of shared, and when
      // staff last asked for the location (the customer only gets told that they asked).
      const devices = new Map<string, string | null>();
      const typedLocations = new Map<string, string | null>();
      const locationRequests = new Map<string, Date>();
      if (loans.length) {
        const logs = await prisma.auditLog.findMany({
          where: { resource: 'loan', resourceId: { in: loans.map((l: { id: string }) => l.id) }, action: { in: ['loan_application_submitted', 'loan_location_typed', 'loan_location_requested'] } },
          orderBy: { createdAt: 'asc' },
          select: { resourceId: true, action: true, details: true, createdAt: true },
        });
        for (const l of logs) {
          if (!l.resourceId) continue;
          if (l.action === 'loan_application_submitted') devices.set(l.resourceId, l.details);
          else if (l.action === 'loan_location_typed') typedLocations.set(l.resourceId, l.details);
          else locationRequests.set(l.resourceId, l.createdAt);
        }
      }
      // When approved riders come to pick up their bike.
      const pickups = await getPickups(loans.filter((l: { status: string; disbursedAt: Date | null }) => l.status === 'approved' && !l.disbursedAt).map((l: { id: string }) => l.id));
      // Amounts are stored in kobo as BigInt, which JSON can't carry: send staff the naira view.
      // The savings included in each payment (plans approved since riders pay them), so the app's
      // "repaid so far" can leave them out.
      const savingsIn = await savingsInPayments(prisma, loans.map((l: { id: string }) => l.id));
      const data = loans.map((l: any) => ({ ...l, savingsInPayment: savingsIn.get(l.id) ?? 0 })).map(({ creditChecks, locationCheckpoints, ...loan }: any) =>
        isAdmin
          ? {
              ...loan,
              locationCheckpoints,
              typedLocation: typedLocations.get(loan.id) ?? null,
              locationRequestedAt: locationRequests.get(loan.id) ?? null,
              pickup: pickups.get(loan.id) ?? null,
              // Every account the customer connected (unfinished links left out), newest first.
              creditChecks: (creditChecks ?? []).filter((c: any) => c.status !== 'link_started').map(staffView),
              creditCheck: creditChecks?.[0] ? staffView(creditChecks[0]) : null,
              maxBankAccounts,
              offerAccepted: accepted.get(loan.id) ?? null,
              applicationDevice: devices.get(loan.id) ?? null,
            }
          : {
              ...loan,
              pickup: pickups.get(loan.id) ?? null,
              // The app offers to add the location while the application is being reviewed.
              needsLocation: ['pending', 'under_review'].includes(loan.status) && !locationCheckpoints?.length,
              locationRequested: locationRequests.has(loan.id),
            }
      );

      return NextResponse.json({ success: true, data });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch loans');
      return NextResponse.json({ error: 'Failed to fetch loans' }, { status: 500 });
    }
  }
);

/**
 * POST /api/loans — Submit a new BNPL application
 */
export const POST = withAuth(
  withIdempotency(
    withValidation(
      createLoanSchema,
      async (req: NextRequest, ctx: ApiContext & { validatedBody: CreateLoanInput }) => {
        const log = logger.child({ requestId: ctx.requestId, route: 'loans' });
        const data = ctx.validatedBody;

        try {
          // ---- One buy-now-pay-later application at a time: none while another is still being
          // decided. (Buying outright goes through /api/orders and isn't affected.)
          const open = await prisma.loan.findFirst({
            where: { userId: ctx.user.sub, status: { in: ['pending', 'under_review'] } },
            select: { id: true, bike: { select: { name: true } } },
          });
          if (open) {
            return NextResponse.json(
              {
                error: `Your application for the ${open.bike?.name ?? 'bike'} is still under review. You can apply for another bike on a payment plan once it has been decided. You can still buy a bike outright.`,
                code: 'APPLICATION_UNDER_REVIEW',
                loanId: open.id,
              },
              { status: 409 }
            );
          }

          // ---- Plan terms: worked out here from the bike's real price and today's Loan Settings.
          // The figures the app sends are only what the customer saw; they are never trusted.
          const [terms, bike] = await Promise.all([
            getLoanTerms(),
            prisma.bike.findUnique({ where: { id: data.bikeId }, select: { name: true, price: true, availability: true, stockQuantity: true, colors: true } }),
          ]);
          if (!bike) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });
          if (bike.availability === 'out_of_stock' || (bike.availability === 'in_stock' && bike.stockQuantity < 1)) {
            return NextResponse.json({ error: `${bike.name} is currently out of stock.` }, { status: 409 });
          }
          const bikeColor = orderedColour(bike.colors, data.color);
          if (bikeColor === undefined) {
            return NextResponse.json({ error: colourGone(bike.name, bike.colors, data.color!), code: 'COLOUR_GONE' }, { status: 409 });
          }
          if (!terms.tenureOptions.includes(data.tenure)) {
            return NextResponse.json({ error: `Choose a plan of ${terms.tenureOptions.join(', ')} months.` }, { status: 400 });
          }
          // How often they pay: their choice, if it is one the admin offers.
          const offered = allowedFrequencies(terms);
          if (data.repaymentIntervalDays != null && !offered.includes(data.repaymentIntervalDays)) {
            return NextResponse.json({ error: `Paying ${frequencyOf(data.repaymentIntervalDays).noun} isn't offered right now. Choose ${offered.map((d) => frequencyOf(d).label.toLowerCase()).join(' or ')}.` }, { status: 400 });
          }
          const intervalDays = data.repaymentIntervalDays ?? defaultFrequency(terms);
          // Two guarantors: one family member or friend, and one working person.
          const kinds = (data.guarantors ?? []).map((g) => g.kind).filter(Boolean);
          if (kinds.length && !(data.guarantors!.length === 2 && kinds.includes('family_friend') && kinds.includes('professional'))) {
            return NextResponse.json({ error: 'Add 2 guarantors: one family member or friend, and one working person.' }, { status: 400 });
          }
          const principal = Number(bike.price) - (data.downPayment || 0);
          if (principal < terms.minLoanAmount || principal > terms.maxLoanAmount) {
            return NextResponse.json({ error: 'This bike is outside the amounts we can finance right now.' }, { status: 400 });
          }
          // Complete KYC (no levels) is required before applying for BNPL.
          const kyc = await getKycProgress(ctx.user.sub);
          if (kyc.details.state !== 'verified') {
            return NextResponse.json(
              { error: `Your details are not complete. Please add your ${kyc.details.missing.join(' and ')} in your profile or KYC screen.`, code: 'PROFILE_INCOMPLETE' },
              { status: 412 }
            );
          }
          // Older app versions add the guarantors with the application instead of in KYC step 6.
          const bringsGuarantors = (data.guarantors?.length ?? 0) >= 2;
          if (!kyc.kycCompleted && !(kyc.nextStep === 'guarantors' && bringsGuarantors)) {
            return NextResponse.json(
              { error: kyc.nextStep === 'guarantors'
                  ? 'Please add your 2 guarantors (KYC step 6) before applying for Buy Now, Pay Later.'
                  : 'Please complete your KYC verification (work details, selfie & NIN, BVN, proof of address and guarantors) before applying for Buy Now, Pay Later.', code: 'KYC_REQUIRED' },
              { status: 412 }
            );
          }
          if (data.monthlyIncome && data.monthlyIncome < terms.minMonthlyIncome) {
            return NextResponse.json({ error: 'Your monthly income is below the minimum for a plan.' }, { status: 400 });
          }
          // A frozen account can't apply; applying would also overwrite its suspended status.
          const account = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { customerStatus: true } });
          if (account?.customerStatus === 'suspended') {
            return NextResponse.json({ error: 'Your account is frozen, so you can\'t apply for a plan. Call DandoEv to sort it out.' }, { status: 403 });
          }
          const deliveryFee = deliveryFeeFor(data.deliveryType, data.deliveryState, terms);
          // Savings are never part of a bike plan: customers start one on the Savings page if they
          // want to. A savings plan sent by an older app version is ignored.
          const effectiveTerms = { ...terms, repaymentIntervalDays: intervalDays, savingsPerDay: 0 };
          const quote = quotePlan(principal, data.tenure, effectiveTerms, deliveryFee);
          if (Math.abs(quote.installmentAmount - data.monthlyRepayment) > 1) {
            // Terms changed since the customer's page loaded; they get the current terms.
            log.info({ shown: data.monthlyRepayment, actual: quote.installmentAmount }, 'Plan figures differ from what the customer saw');
          }

          // ---- Create loan and reserve 1 unit in a transaction ----
          let applicationCheckpointId: string | null = null;
          let stockUpdate: StockUpdateEvent | null = null;
          const result = await prisma.$transaction(async (tx: TxClient) => {
            stockUpdate = await reserveBikeStock(tx, data.bikeId, 1, { allowPreOrderWithoutStock: true });

            const applicant = await tx.user.findUnique({
              where: { id: ctx.user.sub },
              select: { bvnVerified: true, ninVerified: true },
            });

            // Create the loan
            const loan = await tx.loan.create({
              data: {
                userId: ctx.user.sub,
                bikeId: data.bikeId,
                bikeColor,
                downPayment: data.downPayment,
                loanAmount: principal,
                tenure: data.tenure,
                monthlyRepayment: quote.installmentAmount,
                totalRepayable: quote.totalRepayable,
                numberOfInstallments: quote.numberOfInstallments,
                ...loanSnapshot(effectiveTerms, deliveryFee, principal),
                status: 'under_review',
                // BVN confirmed through Mono; document and selfie checks are still reviewed by staff.
                kycVerified: applicant?.bvnVerified ?? false,
                guarantorsVerified: false,
              },
            });

            // Update user profile with financial data if provided
            const userUpdate: Record<string, unknown> = {
              customerStatus: 'bnpl_applicant',
            };
            if (data.dateOfBirth) userUpdate.dateOfBirth = new Date(data.dateOfBirth);
            if (data.address) userUpdate.address = data.address;
            if (data.state) userUpdate.state = data.state;
            if (data.city) userUpdate.city = data.city;
            if (data.employmentStatus) userUpdate.employmentStatus = data.employmentStatus;
            if (data.monthlyIncome) userUpdate.monthlyIncome = data.monthlyIncome;
            if (data.employerName) userUpdate.employerName = data.employerName;
            if (data.employerAddress) userUpdate.employerAddress = data.employerAddress;
            // Sensitive identifiers are stored encrypted. A BVN confirmed through Mono is never
            // overwritten by a typed-in value.
            if (data.bvn && !applicant?.bvnVerified) userUpdate.bvn = encryptField(data.bvn);
            if (data.ninNumber && !applicant?.ninVerified) userUpdate.ninNumber = encryptField(data.ninNumber);
            if (data.bankName) userUpdate.bankName = data.bankName;
            if (data.bankAccountNumber) userUpdate.bankAccountNumber = encryptField(data.bankAccountNumber);
            if (data.bankAccountName) userUpdate.bankAccountName = data.bankAccountName;

            await tx.user.update({
              where: { id: ctx.user.sub },
              data: userUpdate,
            });

            // Guarantors: the customer's own (added once in KYC) are copied onto the application;
            // older app versions send them with the application instead.
            if (!data.guarantors?.length) {
              const { allVerified } = await copyKycGuarantorsToLoan(tx, ctx.user.sub, loan.id);
              if (allVerified) await tx.loan.update({ where: { id: loan.id }, data: { guarantorsVerified: true } });
            }
            if (data.guarantors?.length) {
              await tx.guarantor.createMany({
                data: data.guarantors.map((g) => ({
                  inviteToken: newInviteToken(),
                  inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
                  loanId: loan.id,
                  applicantUserId: ctx.user.sub,
                  fullName: g.fullName,
                  email: g.email || null,
                  phone: g.phone,
                  relationship: g.relationship,
                  kind: g.kind ?? null,
                  jobType: g.kind === 'professional' ? g.jobType ?? null : null,
                  status: 'invited',
                })),
              });
            }

            // One-time application location
            if (data.applicationLocation) {
              applicationCheckpointId = (await tx.locationCheckpoint.create({
                data: {
                  userId: ctx.user.sub,
                  loanId: loan.id,
                  source: 'loan_application',
                  latitude: data.applicationLocation.latitude,
                  longitude: data.applicationLocation.longitude,
                  accuracyMeters: data.applicationLocation.accuracy ?? null,
                },
                select: { id: true },
              })).id;
            } else if (data.typedLocation) {
              // Not shared: what they typed instead. Staff see the application flagged.
              await tx.auditLog.create({
                data: { userId: ctx.user.sub, action: 'loan_location_typed', resource: 'loan', resourceId: loan.id, details: data.typedLocation },
              });
            }

            // The device it was sent from (details is shown to staff as is)
            const userAgent = req.headers.get('user-agent')?.slice(0, 500) || null;
            await tx.auditLog.create({
              data: {
                userId: ctx.user.sub,
                action: 'loan_application_submitted',
                resource: 'loan',
                resourceId: loan.id,
                details: applicantDeviceLabel(data.device, userAgent),
                ipAddress: getClientIp(req),
                userAgent,
              },
            });

            // Attach the KYC documents the customer uploaded (POST /api/kyc/documents).
            // Document links sent in the request body are ignored: files must come from our own storage.
            await tx.kycDocument.updateMany({
              where: { userId: ctx.user.sub, loanId: null },
              data: { loanId: loan.id },
            });

            return loan;
          });

          log.info({ loanId: result.id }, 'BNPL application submitted');

          await broadcastStockUpdates([stockUpdate]);

          // Guarantors sent with the application (older app versions) get their link now. Guarantors
          // from KYC were texted when they were added, so they aren't texted again.
          if (data.guarantors?.length) {
            await sendGuarantorInvites(result.id).catch((error) => log.error({ error }, 'Guarantor invites failed'));
          }

          // Compare where they applied with the address they gave (never blocks the application).
          if (applicationCheckpointId) {
            await checkApplicationAddress(applicationCheckpointId).catch(() => null);
          }

          return NextResponse.json(
            { success: true, loanId: result.id, message: 'Application submitted for review' },
            { status: 201 }
          );
        } catch (error) {
          if (error instanceof OutOfStockError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
          }
          log.error({ error }, 'Loan submission error');
          return NextResponse.json({ error: 'Failed to submit BNPL application' }, { status: 500 });
        }
      }
    )
  )
);
