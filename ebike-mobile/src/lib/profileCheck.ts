import { Alert } from 'react-native';
import { api } from './api';
import type { Me } from './types';
import type { Nav } from '../navigation';
import type { Bike } from './types';

/** The details a rider must have on their profile before choosing a plan. */
export function missingDetails(me: Pick<Me, 'dateOfBirth' | 'address' | 'city' | 'state'> | null | undefined): string[] {
  if (!me) return [];
  const missing: string[] = [];
  if (!me.dateOfBirth) missing.push('date of birth');
  if (!me.address || !me.city || !me.state) missing.push('home address');
  return missing;
}

/**
 * Before a plan: if the profile isn't complete, say so and offer "Edit profile".
 * Returns true when the rider can go on.
 */
export async function checkProfileBeforePlan(nav: Nav, bike?: Bike): Promise<boolean> {
  let me: Me | null = null;
  try {
    me = (await api<{ user: Me }>('/api/auth/me')).user;
  } catch {
    return true; // offline etc.: the application checks again later
  }
  const missing = missingDetails(me);
  if (!missing.length) return true;
  Alert.alert(
    'Your details are not complete',
    `You haven't added your ${missing.join(' and ')}. Please edit your profile to add ${missing.length > 1 ? 'them' : 'it'}, then you can choose a plan.`,
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Edit profile', onPress: () => nav.push('EditProfile', bike ? { thenPlan: bike } : undefined) },
    ],
  );
  return false;
}
