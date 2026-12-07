import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

/**
 * Open a Paystack checkout inside the app (Safari View Controller on iPhone, Chrome
 * Custom Tabs on Android), not in a separate browser. When Paystack is done it sends the
 * rider to dandoev://payment-done (see the server's /app-return page), which closes the
 * in-app page. Resolves when the page is closed, so the screen can check the payment.
 */
export async function openPaystackCheckout(url: string): Promise<void> {
  const sub = Linking.addEventListener('url', ({ url: link }) => {
    if (link.startsWith('dandoev://payment-done')) WebBrowser.dismissBrowser();
  });
  try {
    await WebBrowser.openBrowserAsync(url, {
      dismissButtonStyle: 'close',
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.FULL_SCREEN,
      controlsColor: '#2E3192',
      enableBarCollapsing: false,
      showTitle: true,
    });
  } finally {
    sub.remove();
  }
}
