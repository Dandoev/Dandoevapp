import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { ChevronRight, Trash2 } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { apiUrl } from '../lib/config';

import { ScreenType } from '../../App';

export default function DashboardScreen({ navigateTo, token, setToken }: { navigateTo: (screen: ScreenType) => void, token: string | null, setToken: (t: string | null) => void }) {
  const [savingsData, setSavingsData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    
    const fetchSavings = async () => {
      setLoading(true);
      try {
        const res = await fetch(apiUrl('/api/wallet/savings'), {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setSavingsData(data.data);
        }
      } catch (e) {
        console.error('Failed to fetch savings data', e);
      } finally {
        setLoading(false);
      }
    };

    fetchSavings();
  }, [token]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setToken(null);
    navigateTo('SignIn');
  };

  // ---- Real-time Notifications Subscription ----
  useEffect(() => {
    if (!token || !savingsData?.userId) return; // Wait for user info

    const channel = supabase
      .channel(`notifications:user:${savingsData.userId}`)
      .on('broadcast', { event: 'new_notification' }, ({ payload }) => {
        console.log('Real-time Notification Received:', payload);
        alert(`${payload.title}\n\n${payload.message}`);
        // This is hard to call since fetchSavings is scoped to the other useEffect
        // We might want to move it to a shared scope if we wanted to re-fetch
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [token, savingsData?.userId]);

  return (
    <ScrollView style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.greeting}>Hello, Buyer 👋</Text>
          <Text style={styles.balanceTitle}>Available Main Balance</Text>
          <Text style={styles.balance}>₦{savingsData?.mainBalance?.toLocaleString() || '0'}</Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={[styles.card, { alignItems: 'center' }]}>
            <ActivityIndicator size="large" color="#2E3192" />
            <Text style={{marginTop: 8, color: '#6B7280'}}>Loading Wallet & Loans...</Text>
        </View>
      ) : (
        <>
            <View style={[styles.card, { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB', borderWidth: 1 }]}>
                <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16}}>
                    <Text style={styles.cardTitle}>🔒 Compulsory Savings Vault</Text>
                </View>
                {savingsData?.savedSoFar > 0 ? (
                    <>
                        <Text style={{fontSize: 28, fontWeight: '800', fontFamily: 'InterTight_800ExtraBold', color: '#10B981', marginBottom: 4}}>
                            ₦{savingsData.savedSoFar.toLocaleString()}
                        </Text>
                        <Text style={{fontSize: 12, fontFamily: 'InterTight_400Regular', color: '#6B7280', marginBottom: 12}}>
                            Locked until: {savingsData.lockedUntil !== 'No active restriction' 
                                ? new Date(savingsData.lockedUntil).toLocaleDateString() 
                                : 'No lock - Available for unlock sweep!'}
                        </Text>

                        {/* Daily Collection Progress */}
                        {savingsData?.dailyStats && (
                            <View style={{ borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingTop: 12 }}>
                                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                                    <Text style={{ fontSize: 13, fontWeight: '600', fontFamily: 'InterTight_600SemiBold', color: '#374151' }}>Daily Collection Progress</Text>
                                    <Text style={{ fontSize: 13, fontWeight: '700', fontFamily: 'InterTight_700Bold', color: '#2E3192' }}>
                                        {savingsData.dailyStats.collected}/{savingsData.dailyStats.total} Days
                                    </Text>
                                </View>
                                <View style={{ height: 8, backgroundColor: '#E5E7EB', borderRadius: 4, overflow: 'hidden' }}>
                                    <View style={{ 
                                        height: '100%', 
                                        backgroundColor: '#10B981', 
                                        width: `${(savingsData.dailyStats.collected / (savingsData.dailyStats.total || 1)) * 100}%` 
                                    }} />
                                </View>
                                {savingsData.dailyStats.missed > 0 && (
                                    <Text style={{ fontSize: 11, fontFamily: 'InterTight_500Medium', color: '#EF4444', marginTop: 4, fontWeight: '500' }}>
                                        ⚠️ You have missed {savingsData.dailyStats.missed} days. Fund your wallet to catch up.
                                    </Text>
                                )}
                            </View>
                        )}
                    </>
                ) : (
                    <Text style={styles.subtext}>No compulsory savings actively locked.</Text>
                )}
            </View>

            <View style={styles.card}>
                <Text style={styles.cardTitle}>Active BNPL Loans</Text>
                <Text style={styles.subtext}>
                    {savingsData?.loanStatus !== 'none' 
                        ? `You have an active BNPL loan (Status: ${savingsData?.loanStatus})` 
                        : "You have no active loans right now."}
                </Text>
                {savingsData?.loanStatus === 'none' && (
                    <TouchableOpacity style={styles.actionBtn}>
                    <Text style={styles.actionBtnText}>Apply for a Bike</Text>
                    </TouchableOpacity>
                )}
            </View>
        </>
      )}


      <Text style={styles.sectionTitle}>Featured E-Bikes</Text>
      
      <View style={styles.bikeCard}>
        <View style={styles.bikeImagePlaceholder}>
            <Text style={{fontSize: 40}}>🏍️</Text>
        </View>
        <View style={styles.bikeInfo}>
          <Text style={styles.bikeName}>Dando S-Series</Text>
          <Text style={styles.bikePrice}>₦850,000</Text>
          <Text style={styles.bikeMonthly}>or ₦1,200/day</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Account Settings</Text>
        <TouchableOpacity style={styles.settingsRow} onPress={() => navigateTo('DeleteAccount')}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Trash2 size={18} color="#EF4444" />
            <Text style={styles.deleteAccountText}>Delete Account</Text>
          </View>
          <ChevronRight size={18} color="#9CA3AF" />
        </TouchableOpacity>
      </View>

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { padding: 24, backgroundColor: '#2E3192', borderBottomLeftRadius: 24, borderBottomRightRadius: 24, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  greeting: { color: '#D1D5DB', fontSize: 14, marginBottom: 8, fontFamily: 'InterTight_400Regular' },
  balanceTitle: { color: '#E5E7EB', fontSize: 12, fontFamily: 'InterTight_400Regular' },
  balance: { color: '#fff', fontSize: 32, fontWeight: '800', fontFamily: 'InterTight_800ExtraBold' },
  logoutBtn: { backgroundColor: 'rgba(255,255,255,0.2)', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16 },
  logoutText: { color: '#fff', fontSize: 12, fontWeight: '600', fontFamily: 'InterTight_600SemiBold' },
  card: { backgroundColor: '#fff', margin: 24, padding: 20, borderRadius: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, elevation: 3 },
  cardTitle: { fontSize: 18, fontWeight: '700', fontFamily: 'InterTight_700Bold', marginBottom: 8, color: '#1A1D5A' },
  subtext: { color: '#6B7280', fontSize: 14, fontFamily: 'InterTight_400Regular', marginBottom: 16 },
  actionBtn: { backgroundColor: '#F3F4F6', padding: 12, borderRadius: 8, alignItems: 'center' },
  actionBtnText: { color: '#2E3192', fontWeight: '700', fontFamily: 'InterTight_700Bold' },
  sectionTitle: { fontSize: 18, fontWeight: '700', fontFamily: 'InterTight_700Bold', marginHorizontal: 24, marginBottom: 12, color: '#374151' },
  bikeCard: { marginHorizontal: 24, backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', flexDirection: 'row', marginBottom: 16 },
  bikeImagePlaceholder: { width: 100, height: 100, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  bikeInfo: { padding: 16, flex: 1 },
  bikeName: { fontSize: 16, fontWeight: '700', fontFamily: 'InterTight_700Bold', color: '#111827', marginBottom: 4 },
  bikePrice: { fontSize: 14, color: '#4B5563', fontWeight: '500', fontFamily: 'InterTight_500Medium' },
  bikeMonthly: { fontSize: 12, color: '#10B981', fontWeight: '700', fontFamily: 'InterTight_700Bold', marginTop: 4 },
  settingsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#F3F4F6' },
  deleteAccountText: { fontSize: 15, color: '#EF4444', fontWeight: '600', fontFamily: 'InterTight_600SemiBold' }
});
