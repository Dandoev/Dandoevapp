import { z } from 'zod';
import prisma from './prisma';
import { BNPL_CONFIG } from './constants';

export const systemParametersSchema = z.object({
  monthlyInterestPercent: z.number().min(0).max(10),
  maxTenureMonths: z.number().int().refine((value) => [6, 12, 18].includes(value), 'Choose 6, 12, or 18 months'),
  lateFeePercent: z.number().min(0).max(10),
  gracePeriodDays: z.number().int().min(0).max(30),
  maxDebitRetries: z.number().int().min(1).max(5),
}).strict();

export type SystemParameters = z.infer<typeof systemParametersSchema>;

export const DEFAULT_SYSTEM_PARAMETERS: SystemParameters = {
  monthlyInterestPercent: BNPL_CONFIG.interestRate,
  maxTenureMonths: Math.max(...BNPL_CONFIG.tenureOptions),
  lateFeePercent: BNPL_CONFIG.lateFeePercent,
  gracePeriodDays: BNPL_CONFIG.gracePeriodDays,
  maxDebitRetries: 3,
};

export async function getSystemParameters(): Promise<SystemParameters> {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: Object.keys(DEFAULT_SYSTEM_PARAMETERS) } },
    select: { key: true, value: true },
  });
  const values = { ...DEFAULT_SYSTEM_PARAMETERS } as Record<string, number>;
  for (const row of rows) values[row.key] = Number(row.value);
  return systemParametersSchema.parse(values);
}
