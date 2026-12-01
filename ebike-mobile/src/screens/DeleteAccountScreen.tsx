import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, SafeAreaView, ActivityIndicator, Alert, TextInput } from 'react-native';
import { ChevronLeft, Trash2, Clock } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { apiUrl } from '../lib/config';
import { ScreenType } from '../../App';

type DeletionRequest = {
  id: string;
  status: 'pending' | 'completed' | 'rejected' | 'cancelled';
  rejectionReason: string | null;
  requestedAt: string;
};

const BLOCKER_TEXT: Record<string, string> = {
  OPEN_LOAN: 'You have an open loan application or active loan.',
  OUTSTANDING_BALANCE: 'You have unpaid installments.',
  DEFAULTED: 'Your loan is in default.',
  RECOVERY_CASE: 'You have an open recovery case.',
  WALLET_BALANCE: 'Your wallet still holds money that needs to be paid out.',
};

export default function DeleteAccountScreen({ navigateTo, token }: { navigateTo: (screen: ScreenType) => void, token: string | null, setToken: (t: string | null) => void }) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [request, setRequest] = useState<DeletionRequest | null>(null);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [reviewDays, setReviewDays] = useState(7);
  const [reason, setReason] = useState('');

  const getAccessToken = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || token;
  };

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const accessToken = await getAccessToken();
      if (!accessToken) return;
      const res = await fetch(apiUrl('/api/user/account/deletion-request'), {
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const { data } = await res.json();
        setRequest(data.request);
        setBlockers(data.blockers || []);
        setReviewDays(data.reviewDays || 7);
      }
    } catch (e) {
      console.error('Failed to load deletion request status', e);
    } finally {
      setLoadingStatus(false);
    }
  }, [token]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const callApi = async (method: 'POST' | 'DELETE', body?: object) => {
    setSubmitting(true);
    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        Alert.alert('Session expired', 'Please sign in again.');
        return false;
      }
      const res = await fetch(apiUrl('/api/user/account/deletion-request'), {
        method,
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        Alert.alert('Something went wrong', data.error || 'Please try again.');
        return false;
      }
      if (data.message) Alert.alert(method === 'POST' ? 'Account deletion submitted' : 'Deletion cancelled', data.message);
      await loadStatus();
      return true;
    } catch (e) {
      Alert.alert('Connection error', 'We could not reach DandoEv. Check your internet connection and try again.');
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const confirmRequest = () => {
    Alert.alert(
      'Are you sure you want to delete your account?',
      `Your account will be permanently deleted within ${reviewDays} days, once our team confirms you have no outstanding loan balance. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => { callApi('POST', { reason: reason.trim() || undefined }); } },
      ]
    );
  };

  const confirmCancel = () => {
    Alert.alert('Cancel your request?', 'Your account will be kept.', [
      { text: 'No', style: 'cancel' },
      { text: 'Yes, keep my account', onPress: () => { callApi('DELETE'); } },
    ]);
  };

  const isPending = request?.status === 'pending';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigateTo('Dashboard')} style={styles.backButton} disabled={submitting}>
          <ChevronLeft size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Delete Account</Text>
        <View style={{ width: 40 }} />
      </View>

      {loadingStatus ? (
        <View style={{ padding: 48, alignItems: 'center' }}>
          <ActivityIndicator size="large" color="#2E3192" />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {isPending ? (
            <View style={styles.section}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <Clock size={20} color="#2E3192" />
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>REQUEST UNDER REVIEW</Text>
              </View>
              <Text style={styles.paragraph}>
                You requested deletion on {new Date(request!.requestedAt).toLocaleDateString()}. Our team will review your account and complete the deletion within {reviewDays} days. We'll email you when it's done.
              </Text>
              <Text style={styles.paragraph}>You can keep using DandoEv until then.</Text>
            </View>
          ) : (
            <>
              {request?.status === 'rejected' && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>PREVIOUS REQUEST NOT APPROVED</Text>
                  <View style={styles.warningBox}>
                    <Text style={styles.warningText}>{request.rejectionReason || 'Please contact support for details.'}</Text>
                  </View>
                  <Text style={[styles.paragraph, { marginTop: 12, marginBottom: 0 }]}>Once this is resolved you can submit a new request below.</Text>
                </View>
              )}

              <View style={styles.section}>
                <Text style={styles.sectionTitle}>HOW IT WORKS</Text>
                <Text style={styles.paragraph}>1. You submit a deletion request here.</Text>
                <Text style={styles.paragraph}>2. Our team checks that you have no outstanding loan balance and are not in default.</Text>
                <Text style={styles.paragraph}>3. Your account is permanently deleted within {reviewDays} days and we email you to confirm.</Text>
              </View>

              <View style={styles.section}>
                <Text style={styles.sectionTitle}>WHAT GETS DELETED</Text>
                <Text style={styles.paragraph}>• Your login — you will no longer be able to sign in</Text>
                <Text style={styles.paragraph}>• Your profile, contact, employment and bank details</Text>
                <Text style={styles.paragraph}>• Your BVN, NIN and identity documents not linked to a loan</Text>
                <Text style={styles.paragraph}>• Your notifications, saved cards and push notification settings</Text>
                <Text style={[styles.paragraph, { marginTop: 8 }]}>
                  Records of past loans, repayments and payments are kept in de-identified form, as required by Nigerian financial record-keeping regulations.
                </Text>
              </View>

              {blockers.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>BEFORE WE CAN APPROVE</Text>
                  <View style={styles.warningBox}>
                    {blockers.map((code) => (
                      <Text key={code} style={styles.warningText}>• {BLOCKER_TEXT[code] || 'Your account has an open item to resolve.'}</Text>
                    ))}
                  </View>
                  <Text style={[styles.paragraph, { marginTop: 12, marginBottom: 0 }]}>
                    You can still submit a request, but it can only be approved once these are resolved.
                  </Text>
                </View>
              )}

              <View style={styles.section}>
                <Text style={styles.sectionTitle}>REASON (OPTIONAL)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Tell us why you're leaving"
                  placeholderTextColor="#9CA3AF"
                  value={reason}
                  onChangeText={setReason}
                  multiline
                  maxLength={1000}
                  editable={!submitting}
                />
              </View>
            </>
          )}

          {isPending ? (
            <TouchableOpacity style={[styles.cancelBtn, submitting && { opacity: 0.7 }]} onPress={confirmCancel} disabled={submitting}>
              {submitting ? <ActivityIndicator color="#2E3192" /> : <Text style={styles.cancelBtnText}>Cancel Deletion Request</Text>}
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity style={[styles.deleteBtn, submitting && { opacity: 0.7 }]} onPress={confirmRequest} disabled={submitting}>
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Trash2 size={18} color="#FFFFFF" />
                    <Text style={styles.deleteBtnText}>Delete Account</Text>
                  </>
                )}
              </TouchableOpacity>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => navigateTo('Dashboard')} disabled={submitting}>
                <Text style={styles.cancelBtnText}>Keep My Account</Text>
              </TouchableOpacity>
            </>
          )}

          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  header: {
    padding: 24,
    paddingTop: 16,
    backgroundColor: '#2E3192',
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  backButton: {
    padding: 8,
    marginRight: 16,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    fontFamily: 'InterTight_700Bold',
    color: '#FFFFFF',
  },
  content: {
    padding: 24,
  },
  section: {
    marginBottom: 24,
    backgroundColor: '#FFFFFF',
    padding: 20,
    borderRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 3,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    fontFamily: 'InterTight_800ExtraBold',
    color: '#2E3192',
    marginBottom: 12,
    letterSpacing: 0.5,
  },
  paragraph: {
    fontSize: 14,
    color: '#4B5563',
    fontFamily: 'InterTight_400Regular',
    lineHeight: 22,
    marginBottom: 8,
  },
  warningBox: {
    backgroundColor: '#FEF2F2',
    padding: 16,
    borderRadius: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#EF4444',
  },
  warningText: {
    fontSize: 13,
    color: '#991B1B',
    lineHeight: 20,
    fontWeight: '500',
    fontFamily: 'InterTight_500Medium',
  },
  input: {
    minHeight: 80,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    fontFamily: 'InterTight_400Regular',
    color: '#111827',
    textAlignVertical: 'top',
  },
  deleteBtn: {
    backgroundColor: '#EF4444',
    paddingVertical: 16,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  deleteBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    fontFamily: 'InterTight_700Bold',
  },
  cancelBtn: {
    marginTop: 12,
    backgroundColor: '#F3F4F6',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#2E3192',
    fontSize: 16,
    fontWeight: '700',
    fontFamily: 'InterTight_700Bold',
  },
});
