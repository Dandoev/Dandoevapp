import { supabase } from './supabase';
import type { RouteName } from '../navigation';

let nextRoute: RouteName = 'Welcome';

/**
 * Sign out on this phone and land on `route` instead of Welcome
 * (e.g. Forgot password after the customer says a sign-in wasn't them).
 */
export async function signOutTo(route: RouteName) {
  nextRoute = route;
  await supabase.auth.signOut({ scope: 'local' }).catch(() => null);
}

/** Where App should go after SIGNED_OUT; resets to Welcome for next time. */
export function takeSignedOutRoute(): RouteName {
  const r = nextRoute;
  nextRoute = 'Welcome';
  return r;
}
