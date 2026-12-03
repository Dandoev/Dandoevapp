import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  RefreshControl,
  Linking,
  Share,
} from "react-native";
import { MobileApi } from "../lib/api";
import * as WebBrowser from "expo-web-browser";

type Repayment = {
  id: string;
  installmentNumber: number;
  amount: string | number;
  dueDate: string;
  status: string;
};
type Guarantor = {
  id: string;
  fullName: string;
  status: string;
  inviteExpiresAt?: string;
  inviteUrl?: string;
  inviteDeliveryStatus?: string;
  inviteDeliveryChannel?: string;
};
type Transaction = {
  id: string;
  amount: string | number;
  status: string;
  provider?: string;
  createdAt: string;
  providerRef?: string;
};
type Document = {
  id: string;
  type: string;
  fileUrl: string;
  verificationStatus: string;
};
type Loan = {
  id: string;
  status: string;
  rejectionReason?: string;
  bike?: { name?: string };
  totalRepayable?: string | number;
  tenure?: number;
  repayments?: Repayment[];
  guarantors?: Guarantor[];
  guarantorsVerified?: boolean;
  transactions?: Transaction[];
  documents?: Document[];
  monoMandateStatus?: string;
  monoMandateId?: string | null;
  monoAssessment?: {
    verifiedMonthlyInflow?: string | number;
    verifiedMonthlyOutflow?: string | number;
    dtiRatioPercent?: string | number;
    creditScore?: number;
    riskTier?: string;
    underwritingDecision?: string;
  };
};

export default function RealLoansScreen({ token, onFundWallet }: { token: string; onFundWallet?: () => void }) {
  const [loans, setLoans] = useState<Loan[] | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [mandateBusy, setMandateBusy] = useState<string | null>(null);
  const [mandateError, setMandateError] = useState<string | null>(null);
  const [cancellingLoan, setCancellingLoan] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancelLoan = async (loanId: string) => {
    setCancellingLoan(loanId);
    setCancelError(null);
    try {
      await MobileApi.cancelLoan(loanId, token);
      await loadLoans();
    } catch (cause) {
      setCancelError(cause instanceof Error ? cause.message : "Unable to cancel this application.");
    } finally { setCancellingLoan(null); }
  };
  const authorizeMandate = async (loanId: string) => {
    setMandateBusy(loanId);
    setMandateError(null);
    try {
      const result = await MobileApi.authorizeMonoMandate(loanId, token);
      const url = result.data.authorizationUrl;
      if (!url?.startsWith("https://")) throw new Error("Mono did not provide an authorization link. Refresh and try again.");
      await WebBrowser.openAuthSessionAsync(url, "dandoev://payment-callback");
      await MobileApi.getMonoMandate(loanId, token);
      await loadLoans();
    } catch (cause) {
      setMandateError(cause instanceof Error ? cause.message : "Unable to authorize repayment. Please retry.");
    } finally { setMandateBusy(null); }
  };
  const loadLoans = useCallback(async () => {
    setError(false);
    try {
      const result = await MobileApi.getMyLoans(token);
      // Refresh every approved loan that has a mandate, including the initial
      // `awaiting_authorization` state. Previously that state was skipped, so
      // webhook changes could remain stale until the user manually retried.
      const pending = (result.data ?? []).filter((loan: Loan) => loan.status === "approved" && !!loan.monoMandateId && loan.monoMandateStatus !== "active");
      if (pending.length) await Promise.allSettled(pending.map((loan: Loan) => MobileApi.getMonoMandate(loan.id, token)));
      setLoans(pending.length ? (await MobileApi.getMyLoans(token)).data ?? [] : result.data ?? []);
    } catch {
      setError(true);
      setLoans((current) => current ?? []);
    }
  }, [token]);
  useEffect(() => {
    let active = true;
    loadLoans().catch(() => {});
    return () => {
      active = false;
    };
  }, [loadLoans]);
  const refresh = async () => {
    setRefreshing(true);
    await loadLoans();
    setRefreshing(false);
  };
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          colors={["#2E3192"]}
        />
      }
    >
      <Text style={styles.heading}>Your plans</Text>
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.body}>Unable to load your plans.</Text>
          <Text style={styles.retry} onPress={refresh}>
            Tap to retry
          </Text>
        </View>
      ) : loans === null ? (
        <ActivityIndicator color="#2E3192" />
      ) : loans.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.title}>No BNPL application yet</Text>
          <Text style={styles.body}>
            Applications and repayments will appear here when you apply.
          </Text>
        </View>
      ) : (
        loans.map((loan) => (
          <View key={loan.id} style={styles.card}>
            <Text style={styles.label}>
              {loan.status.replace(/_/g, " ").toUpperCase()}
            </Text>
            <Text style={styles.title}>
              {loan.bike?.name || "E-bike financing"}
            </Text>
            <Text style={styles.body}>Reference: {loan.id}</Text>
            <Text style={styles.body}>
              Total repayable: ₦
              {Number(loan.totalRepayable || 0).toLocaleString()}
            </Text>
            <Text style={styles.body}>Term: {loan.tenure || "—"} months</Text>
            {["pending", "under_review"].includes(loan.status) && (
              <TouchableOpacity style={styles.cancelAction} onPress={() => Alert.alert("Cancel application?", "This application will be closed. You can start a new BNPL application afterward.", [{ text: "Keep application", style: "cancel" }, { text: "Cancel application", style: "destructive", onPress: () => void cancelLoan(loan.id) }])} disabled={cancellingLoan === loan.id}>
                <Text style={styles.cancelActionText}>{cancellingLoan === loan.id ? "Cancelling…" : "Cancel application and re-apply"}</Text>
              </TouchableOpacity>
            )}
            {!!cancelError && <Text style={styles.cancelError}>{cancelError}</Text>}
            {loan.status === "rejected" && (
              <View style={styles.rejectedBox}>
                <Text style={styles.title}>Application declined</Text>
                <Text style={styles.body}>
                  {loan.rejectionReason || "The application was not approved. Please contact support if you need clarification."}
                </Text>
              </View>
            )}
            {loan.status === "approved" && (
              <View style={styles.summary}>
                <Text style={styles.title}>One secure step to activate your plan</Text>
                <Text style={styles.body}>Your application is approved. Authorize Mono Sweep so DandoEv can collect your weekly repayment from the connected account. Your schedule starts only after Mono confirms authorization.</Text>
                <View style={styles.infoBox}><Text style={styles.infoTitle}>What happens next</Text><Text style={styles.infoText}>1. Complete the secure Mono authorization.</Text><Text style={styles.infoText}>2. We activate your plan and show every weekly due date.</Text><Text style={styles.infoText}>3. Keep your wallet funded; wallet balance is used first, with the active mandate as fallback.</Text></View>
                <TouchableOpacity style={styles.primaryAction} onPress={() => void authorizeMandate(loan.id)} disabled={mandateBusy === loan.id}>
                  <Text style={styles.primaryActionText}>
                  {mandateBusy === loan.id ? "Opening Mono…" : "Authorize Mono Sweep"}
                  </Text>
                </TouchableOpacity>
                <Text style={styles.retry} onPress={() => void MobileApi.getMonoMandate(loan.id, token).then(loadLoans).catch((cause) => setMandateError(cause instanceof Error ? cause.message : "Unable to refresh mandate status."))}>Refresh authorization status</Text>
                <Text style={styles.helperText}>You will be returned here after completing or cancelling the secure verification.</Text>
                {!!mandateError && <Text style={styles.body}>{mandateError}</Text>}
              </View>
            )}
            <View style={styles.timeline}>
              <Text style={styles.title}>Application timeline</Text>
              {[
                "Application submitted",
                "Mono assessment",
                "Guarantors verified",
                "Admin decision",
                "Repayment authorized and bike assigned",
              ].map((label, index) => (
                <View key={label} style={styles.timelineRow}>
                  <View
                    style={[
                      styles.timelineDot,
                      index === 0 ||
                      (index === 1 && loan.monoAssessment) ||
                      (index === 2 && loan.guarantorsVerified) ||
                      (index === 3 &&
                        ["approved", "active", "completed"].includes(
                          loan.status,
                        )) ||
                      (index === 4 && ["active", "completed"].includes(loan.status))
                        ? styles.timelineDone
                        : null,
                    ]}
                  />
                  <Text style={styles.body}>{label}</Text>
                </View>
              ))}
            </View>
            <View style={styles.summary}>
              <Text style={styles.title}>Financial & mandate summary</Text>
              <Text style={styles.body}>
                Mono Sweep: {loan.monoMandateStatus || "Not started"}
              </Text>
              {loan.status === "active" && <><Text style={styles.body}>Repayment cadence: Weekly</Text><Text style={styles.body}>Wallet funding: Fund your wallet before each due date for the smoothest deduction.</Text>{onFundWallet && <TouchableOpacity style={styles.walletAction} onPress={onFundWallet}><Text style={styles.walletActionText}>Fund wallet</Text></TouchableOpacity>}</>}
              {loan.monoAssessment && (
                <>
                  <Text style={styles.body}>
                    Income: ₦
                    {Number(
                      loan.monoAssessment.verifiedMonthlyInflow || 0,
                    ).toLocaleString()}
                  </Text>
                  <Text style={styles.body}>
                    DTI:{" "}
                    {Number(loan.monoAssessment.dtiRatioPercent || 0).toFixed(
                      1,
                    )}
                    %
                  </Text>
                  <Text style={styles.body}>
                    Decision:{" "}
                    {loan.monoAssessment.underwritingDecision || "Under review"}
                  </Text>
                </>
              )}
            </View>
            {!!loan.guarantors?.length && (
              <View style={styles.guarantors}>
                <Text style={styles.title}>Guarantor verification</Text>
                {loan.guarantors.map((guarantor) => (
                  <View key={guarantor.id} style={styles.guarantorRow}>
                    <View style={styles.guarantorDetails}>
                      <Text style={styles.body}>{guarantor.fullName}</Text>
                      <Text style={styles.deliveryStatus}>
                        Invite: {(guarantor.inviteDeliveryStatus || "pending").replace(/_/g, " ")}
                        {guarantor.inviteDeliveryChannel ? ` · ${guarantor.inviteDeliveryChannel.replace(/,/g, " + ")}` : ""}
                      </Text>
                    </View>
                    <View style={styles.guarantorActions}>
                      <Text style={styles.guarantorStatus}>
                        {guarantor.status.replace(/_/g, " ")}
                      </Text>
                      {!!guarantor.inviteUrl && guarantor.status !== "accepted" && (
                        <TouchableOpacity
                          style={styles.shareInviteAction}
                          onPress={() => void Share.share({ message: `DandoEv guarantor verification link for ${guarantor.fullName}: ${guarantor.inviteUrl}` })}
                          accessibilityLabel={`Share ${guarantor.fullName}'s guarantor invitation`}
                        >
                          <Text style={styles.shareInviteActionText}>Share link</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            )}
            {!!loan.transactions?.length && (
              <View style={styles.schedule}>
                <Text style={styles.title}>Payment history</Text>
                {loan.transactions.map((transaction) => (
                  <View key={transaction.id} style={styles.row}>
                    <Text style={styles.body}>
                      ₦{Number(transaction.amount).toLocaleString()} ·{" "}
                      {transaction.status}
                    </Text>
                    <Text style={styles.body}>
                      {new Date(transaction.createdAt).toLocaleDateString()} ·{" "}
                      {transaction.provider || "Mono"}
                    </Text>
                  </View>
                ))}
              </View>
            )}
            {!!loan.documents?.length && (
              <View style={styles.schedule}>
                <Text style={styles.title}>Documents</Text>
                {loan.documents.map((document) => (
                  <Text
                    key={document.id}
                    style={styles.documentLink}
                    onPress={() => void Linking.openURL(document.fileUrl)}
                  >
                    Download {document.type.replace(/_/g, " ")} ·{" "}
                    {document.verificationStatus}
                  </Text>
                ))}
              </View>
            )}
            {loan.status === "active" && !!loan.repayments?.length && (
              <View style={styles.schedule}>
                <Text style={styles.title}>Repayment schedule</Text>
                {loan.repayments.map((item) => (
                  <View key={item.id} style={styles.row}>
                    <Text style={styles.body}>
                      #{item.installmentNumber} ·{" "}
                      {new Date(item.dueDate).toLocaleDateString()}
                    </Text>
                    <Text style={styles.body}>
                      ₦{Number(item.amount).toLocaleString()} · {item.status}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))
      )}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F6F7FC" },
  content: { padding: 18, paddingBottom: 40 },
  heading: {
    fontSize: 25,
    color: "#0A154F",
    fontFamily: "PlusJakartaSans_800ExtraBold",
    marginBottom: 20,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#DBE2F0",
  },
  label: {
    color: "#2E3192",
    fontFamily: "Inter_600SemiBold",
    fontSize: 13,
    marginBottom: 8,
  },
  title: {
    color: "#0A154F",
    fontSize: 17,
    fontFamily: "PlusJakartaSans_800ExtraBold",
    marginBottom: 8,
  },
  body: { color: "#66728A", fontFamily: 'Inter_500Medium', lineHeight: 21 },
  errorBox: {
    backgroundColor: "#FEE4E2",
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  rejectedBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#FFF1F2",
    borderWidth: 1,
    borderColor: "#FECDD3",
  },
  retry: { color: "#B42318", fontFamily: "Inter_600SemiBold", marginTop: 6 },
  timeline: { marginTop: 18 },
  timelineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#CBD5E1",
  },
  timelineDone: { backgroundColor: "#117F78" },
  summary: {
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: "#EDF2FA",
  },
  infoBox: {
    backgroundColor: "#EFFAF7",
    borderRadius: 14,
    padding: 14,
    marginTop: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#B7E9DC",
  },
  infoTitle: {
    color: "#087F73",
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    marginBottom: 6,
  },
  infoText: {
    color: "#3D665F",
    fontFamily: "Inter_500Medium",
    fontSize: 13,
    lineHeight: 20,
    marginTop: 3,
  },
  primaryAction: {
    backgroundColor: "#41D5B5",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 2,
  },
  primaryActionText: {
    color: "#07164F",
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
  },
  helperText: {
    color: "#7A879B",
    fontFamily: "Inter_500Medium",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
  walletAction: {
    alignSelf: "flex-start",
    backgroundColor: "#EEF0FF",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 10,
  },
  walletActionText: {
    color: "#2E3192",
    fontFamily: "Inter_700Bold",
    fontSize: 13,
  },
  cancelAction: {
    alignSelf: "flex-start",
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#F4B4B0",
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  cancelActionText: {
    color: "#B42318",
    fontFamily: "Inter_700Bold",
    fontSize: 12,
  },
  cancelError: {
    color: "#B42318",
    fontFamily: "Inter_600SemiBold",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
  documentLink: {
    color: "#2E3192",
    fontFamily: "Inter_600SemiBold",
    paddingVertical: 7,
    textTransform: "capitalize",
  },
  guarantors: { marginTop: 18 },
  guarantorRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#EDF2FA",
  },
  guarantorDetails: { flex: 1, paddingRight: 12 },
  guarantorActions: { alignItems: "flex-end", gap: 6 },
  deliveryStatus: {
    color: "#7A879B",
    fontFamily: "Inter_500Medium",
    fontSize: 12,
    marginTop: 3,
    textTransform: "capitalize",
  },
  shareInviteAction: {
    backgroundColor: "#EEF0FF",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  shareInviteActionText: {
    color: "#2E3192",
    fontFamily: "Inter_700Bold",
    fontSize: 12,
  },
  guarantorStatus: {
    color: "#117F78",
    fontFamily: "Inter_600SemiBold",
    fontSize: 14,
    textTransform: "capitalize",
  },
  schedule: { marginTop: 18 },
  row: {
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#EDF2FA",
  },
});
