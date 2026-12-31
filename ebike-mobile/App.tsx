import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Alert, AppState, Linking, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useFonts, InterTight_400Regular, InterTight_500Medium, InterTight_600SemiBold, InterTight_700Bold } from '@expo-google-fonts/inter-tight';
import { supabase } from './src/lib/supabase';
import { usePushNotifications } from './src/lib/usePushNotifications';
import { handleAuthLink } from './src/lib/deepLinks';
import { loadLoanTerms } from './src/lib/bnpl';
import { forgetUser, rememberedUser } from './src/lib/auth';
import { signOutTo, takeSignedOutRoute } from './src/lib/session';
import { Navigator, NavHandle, RouteName } from './src/navigation';
import { useTheme } from './src/theme';
import UpdateGate from './src/components/UpdateGate';
import SplashScreen from './src/screens/SplashScreen';
import LockScreen from './src/screens/LockScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import SignInScreen from './src/screens/SignInScreen';
import SignUpScreen from './src/screens/SignUpScreen';
import ForgotPasswordScreen from './src/screens/ForgotPasswordScreen';
import SetNewPasswordScreen from './src/screens/SetNewPasswordScreen';
import TermsScreen from './src/screens/TermsScreen';
import VerifyPhoneScreen from './src/screens/VerifyPhoneScreen';
import AboutYouScreen from './src/screens/AboutYouScreen';
import EditProfileScreen from './src/screens/EditProfileScreen';
import KycLevelDoneScreen from './src/screens/KycLevelDoneScreen';
import EnableBiometricsScreen from './src/screens/EnableBiometricsScreen';
import NotificationPermissionScreen from './src/screens/NotificationPermissionScreen';
import MainTabs from './src/screens/MainTabs';
import BikeDetailScreen from './src/screens/BikeDetailScreen';
import PlanPickerScreen from './src/screens/PlanPickerScreen';
import ApplyScreen from './src/screens/ApplyScreen';
import ApplicationStatusScreen from './src/screens/ApplicationStatusScreen';
import PickupScreen from './src/screens/PickupScreen';
import ContactSupportScreen from './src/screens/ContactSupportScreen';
import ScheduleScreen from './src/screens/ScheduleScreen';
import PayNowScreen from './src/screens/PayNowScreen';
import BuyOutrightScreen from './src/screens/BuyOutrightScreen';
import CartScreen from './src/screens/CartScreen';
import TopUpScreen from './src/screens/TopUpScreen';
import WithdrawScreen from './src/screens/WithdrawScreen';
import TransactionsScreen from './src/screens/TransactionsScreen';
import InvoicesScreen from './src/screens/InvoicesScreen';
import ActivityScreen from './src/screens/ActivityScreen';
import OrderScreen from './src/screens/OrderScreen';
import VerifyIdentityScreen from './src/screens/VerifyIdentityScreen';
import VerifyBvnScreen from './src/screens/VerifyBvnScreen';
import WorkDetailsScreen from './src/screens/WorkDetailsScreen';
import KycRiderScreen from './src/screens/KycRiderScreen';
import KycLevel1Screen from './src/screens/KycLevel1Screen';
import KycLevel2Screen from './src/screens/KycLevel2Screen';
import KycLevel3Screen from './src/screens/KycLevel3Screen';
import KycGuarantorsScreen from './src/screens/KycGuarantorsScreen';
import SignInActivityScreen from './src/screens/SignInActivityScreen';
import DeleteAccountScreen from './src/screens/DeleteAccountScreen';
import { clearResumeState, isSignedOutRoute, loadResumeState, restoredNavStack, saveNavStack } from './src/lib/resume';

const SCREENS: Record<RouteName, React.ComponentType> = {
  Welcome: WelcomeScreen,
  SignIn: SignInScreen,
  SignUp: SignUpScreen,
  ForgotPassword: ForgotPasswordScreen,
  SetNewPassword: SetNewPasswordScreen,
  Terms: TermsScreen,
  VerifyPhone: VerifyPhoneScreen,
  AboutYou: AboutYouScreen,
  EditProfile: EditProfileScreen,
  KycLevelDone: KycLevelDoneScreen,
  EnableBiometrics: EnableBiometricsScreen,
  NotificationPermission: NotificationPermissionScreen,
  Main: MainTabs,
  BikeDetail: BikeDetailScreen,
  PlanPicker: PlanPickerScreen,
  BuyOutright: BuyOutrightScreen,
  Cart: CartScreen,
  Apply: ApplyScreen,
  ApplicationStatus: ApplicationStatusScreen,
  Schedule: ScheduleScreen,
  PayNow: PayNowScreen,
  TopUp: TopUpScreen,
  Withdraw: WithdrawScreen,
  Transactions: TransactionsScreen,
  Invoices: InvoicesScreen,
  Activity: ActivityScreen,
  Order: OrderScreen,
  Pickup: PickupScreen,
  ContactSupport: ContactSupportScreen,
  VerifyIdentity: VerifyIdentityScreen,
  VerifyBvn: VerifyBvnScreen,
  WorkDetails: WorkDetailsScreen,
  KycRider: KycRiderScreen,
  KycLevel1: KycLevel1Screen,
  KycLevel2: KycLevel2Screen,
  KycLevel3: KycLevel3Screen,
  KycGuarantors: KycGuarantorsScreen,
  SignInActivity: SignInActivityScreen,
  DeleteAccount: DeleteAccountScreen,
};

const MIN_SPLASH_MS = 1800; // long enough for the splash animation to play and settle
/** Ask for the password or biometric again after the app has been in the background this long. */
const RELOCK_AFTER_MS = 5 * 60_000;

type Root = { route: RouteName; params?: any; /** screens to reopen after the app was closed in the background */ stack?: { name: RouteName; params: unknown }[] | null };

function App() {
  const c = useTheme();
  const [root, setRoot] = useState<Root | null>(null);
  const [rootKey, setRootKey] = useState(0);
  const [splashDone, setSplashDone] = useState(false);
  const [locked, setLocked] = useState(false);
  const backgroundedAt = useRef<number | null>(null);
  const navHandle = useRef<NavHandle | null>(null);
  const [routes, setRoutes] = useState<RouteName[]>([]);
  // Set when a notification is tapped; Activity opens once the customer is signed in and unlocked.
  const [openActivity, setOpenActivity] = useState(false);

  usePushNotifications();

  const [fontsLoaded] = useFonts({ InterTight_400Regular, InterTight_500Medium, InterTight_600SemiBold, InterTight_700Bold });

  const goTo = useCallback((next: Root) => {
    setRoot(next);
    setRootKey(k => k + 1);
  }, []);

  /** A password-reset link signs in and opens "Set a new password". */
  const openLink = useCallback(async (url: string | null): Promise<boolean> => {
    const result = await handleAuthLink(url);
    if (result?.kind === 'recovery') {
      setLocked(false); // the emailed link already proves who this is
      goTo({ route: 'SetNewPassword', params: { email: result.email ?? undefined } });
      return true;
    }
    if (result?.kind === 'error') Alert.alert('Link not valid', result.message);
    return false;
  }, [goTo]);

  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), MIN_SPLASH_MS);
    loadLoanTerms(); // Admin → Loan Settings; ready long before the shop is shown

    (async () => {
      // Drafts and open screens from before the phone closed the app in the background.
      await loadResumeState();
      if (await openLink(await Linking.getInitialURL())) return;
      const { data } = await supabase.auth.getSession();
      // Every time the app is opened while signed in: password or fingerprint / Face ID.
      if (data.session) setLocked(true);
      // A returning customer who signed out goes straight to sign in, with their number filled in.
      setRoot({
        route: data.session ? 'Main' : (await rememberedUser()) ? 'SignIn' : 'Welcome',
        // Back where they were (behind the lock screen when signed in).
        stack: restoredNavStack(!!data.session),
      });
    })();

    const linkSub = Linking.addEventListener('url', ({ url }) => { openLink(url); });

    // When the session ends (signed out here or elsewhere, token revoked), leave the signed-in app.
    const { data: auth } = supabase.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') {
        setLocked(false);
        clearResumeState(); // nothing from their session stays on the phone
        goTo({ route: takeSignedOutRoute() });
      }
    });

    // A tapped notification: one that opened the app from closed, or one tapped while it was running.
    Notifications.getLastNotificationResponseAsync().then(response => {
      if (!response) return;
      setOpenActivity(true);
      Notifications.clearLastNotificationResponseAsync().catch(() => {});
    }).catch(() => {});
    const tapSub = Notifications.addNotificationResponseReceivedListener(() => setOpenActivity(true));

    const appSub = AppState.addEventListener('change', async state => {
      if (state === 'background') backgroundedAt.current = Date.now();
      if (state === 'active' && backgroundedAt.current) {
        const away = Date.now() - backgroundedAt.current;
        backgroundedAt.current = null;
        if (away < RELOCK_AFTER_MS) return;
        const { data } = await supabase.auth.getSession();
        if (data.session) setLocked(true);
      }
    });

    return () => { clearTimeout(t); linkSub.remove(); auth.subscription.unsubscribe(); appSub.remove(); tapSub.remove(); };
  }, [openLink, goTo]);

  // Waits while locked or signed out; fires once the signed-in app is showing.
  useEffect(() => {
    if (!openActivity || locked || !routes.includes('Main')) return;
    setOpenActivity(false);
    if (routes[routes.length - 1] !== 'Activity') navHandle.current?.nav.push('Activity');
  }, [openActivity, locked, routes]);

  if (!fontsLoaded || !root || !splashDone) {
    return <SplashScreen />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      <Navigator
        key={rootKey}
        initial={root.route}
        initialParams={root.params}
        initialStack={root.stack}
        screens={SCREENS}
        handle={navHandle}
        onChange={setRoutes}
        onStackChange={stack => saveNavStack(stack, !isSignedOutRoute(stack[0]?.name))}
      />
      {locked ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
          <LockScreen
            onUnlock={() => setLocked(false)}
            onSwitchAccount={async () => { await forgetUser(); signOutTo('SignIn'); }}
          />
        </View>
      ) : null}
      <UpdateGate />
    </View>
  );
}

/** Safe-area insets (notch, status bar, home indicator) for every screen. */
export default function Root() {
  return (
    <SafeAreaProvider>
      <App />
    </SafeAreaProvider>
  );
}
