import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, SafeAreaView, ActivityIndicator, Alert } from 'react-native';
import { ChevronLeft, Trash2 } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { apiUrl } from '../lib/config';
import { ScreenType } from '../../App';

export default function DeleteAccountScreen({ navigateTo, token, setToken }: { navigateTo: (screen: ScreenType) => void, token: string | null, setToken: (t: string | null) => void }) {
  const [loading, setLoading] = useState(false);

  const deleteAccount = async () => {
    setLoading(true);
    try {
      // Prefer the live session token; fall back to the one held by the app.
      const { data: { session } } = await supabase.auth.getSession();
      const accessToken = session?.access_token || token;
      if (!accessToken) {
        Alert.alert('Session expired', 'Please sign in again to delete your account.');
        return;
      }

      const res = await fetch(apiUrl('/api/user/account'), {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        Alert.alert('Unable to delete account', data.error || 'Something went wrong. Please try again.');
        return;
      }

      await supabase.auth.signOut().catch(() => null);
      setToken(null);
      Alert.alert('Account deleted', 'Your DandoEv account has been permanently deleted.');
      navigateTo('SignIn');
    } catch (e) {
      Alert.alert('Connection error', 'We could not reach DandoEv. Check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const confirmDelete = () => {
    Alert.alert(
      'Delete account?',
      'This permanently deletes your DandoEv account. This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: deleteAccount },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigateTo('Dashboard')} style={styles.backButton} disabled={loading}>
          <ChevronLeft size={24} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Delete Account</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>WHAT GETS DELETED</Text>
          <Text style={styles.paragraph}>• Your login — you will no longer be able to sign in</Text>
          <Text style={styles.paragraph}>• Your profile, contact, employment and bank details</Text>
          <Text style={styles.paragraph}>• Your BVN, NIN and identity documents not linked to a loan</Text>
          <Text style={styles.paragraph}>• Your notifications, saved cards and push notification settings</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>WHAT WE MUST KEEP</Text>
          <Text style={styles.paragraph}>
            Records of past loans, repayments and payments are kept in de-identified form, as required by Nigerian financial record-keeping regulations.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>BEFORE YOU CONTINUE</Text>
          <View style={styles.warningBox}>
            <Text style={styles.warningText}>
              You can't delete your account while you have an open loan application, an outstanding loan balance, or money in your wallet. Complete your loan or withdraw your balance first.
            </Text>
          </View>
        </View>

        <TouchableOpacity style={[styles.deleteBtn, loading && { opacity: 0.7 }]} onPress={confirmDelete} disabled={loading}>
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Trash2 size={18} color="#FFFFFF" />
              <Text style={styles.deleteBtnText}>Permanently Delete Account</Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity style={styles.cancelBtn} onPress={() => navigateTo('Dashboard')} disabled={loading}>
          <Text style={styles.cancelBtnText}>Keep My Account</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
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
