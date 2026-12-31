import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';
import { api } from './api';

export type Invoice = {
  number: string;
  /** The day the rider picked up the bike; null until they have. */
  date: string | null;
  voided: boolean;
  viewUrl: string;
};

/** A fresh copy each time: its link only lasts a few days. */
export const getInvoice = (loanId: string) => api<{ data: Invoice }>(`/api/loans/${loanId}/invoice`).then(r => r.data);

async function invoiceHtml(loanId: string): Promise<string> {
  const { viewUrl } = await getInvoice(loanId);
  const res = await fetch(`${viewUrl}&pdf=1`).catch(() => null);
  if (!res?.ok) throw new Error("We couldn't get your invoice. Check your connection and try again.");
  return res.text();
}

export async function viewInvoice(loanId: string) {
  const { viewUrl } = await getInvoice(loanId);
  await WebBrowser.openBrowserAsync(viewUrl);
}

/** Send the invoice as a PDF (WhatsApp, email…). On iPhone the same sheet has "Save to Files". */
export async function shareInvoice(loanId: string) {
  const { uri } = await Print.printToFileAsync({ html: await invoiceHtml(loanId), width: 595, height: 842 });
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this phone. Use View instead.");
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'DandoEv invoice' });
}

/** Keep the PDF on the phone: Android's print screen has "Save as PDF"; iPhone's share sheet has "Save to Files". */
export async function downloadInvoice(loanId: string) {
  if (Platform.OS === 'android') await Print.printAsync({ html: await invoiceHtml(loanId) });
  else await shareInvoice(loanId);
}
