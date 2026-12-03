import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  SafeAreaView,
  Share,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as Clipboard from "expo-clipboard";
import { WebView } from "react-native-webview";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  ShieldCheck,
  AlertCircle,
  Clock,
  Users,
  Check,
  ShoppingBag,
  Calendar,
  Upload,
  BarChart3,
  Briefcase,
  Building,
  MapPin,
  Sparkles,
  X,
  FileText,
  Trash2,
  CreditCard,
  IdCard,
  Lock,
  Share2,
} from "lucide-react-native";
import { DemoProduct } from "../lib/product";
import { MobileApi } from "../lib/api";
import { APP_CONFIG } from "../lib/config";

type Guarantor = {
  fullName: string;
  email: string;
  phone: string;
  relationship: string;
};

type SubmittedLoanInfo = {
  loanId: string;
  bikeName: string;
  loanAmount: number;
  tenure: number;
  frequency: string;
  monthly: number;
  guarantors: Guarantor[];
  deliveryType: string;
  mandateStatus?: string;
  mandateUrl?: string;
  guarantorInvites: string[];
};

const EMPLOYMENT_STATUS_OPTIONS = [
  { id: "gig_rider", label: "Gig Economy / Logistics Courier", icon: "🛵", badge: "Recommended" },
  { id: "employed_full", label: "Employed (Full-Time)", icon: "💼" },
  { id: "employed_contract", label: "Employed (Contract / Dispatch)", icon: "📋" },
  { id: "self_employed", label: "Self-Employed / Business Owner", icon: "🏪" },
  { id: "independent_courier", label: "Independent Courier Rider", icon: "📦" },
];

const GIG_PLATFORMS = [
  "Chowdeck",
  "Bolt",
  "Glovo",
  "InDrive",
  "Lagride",
  "Waysdrop",
  "Fez Delivery",
  "Gokada",
  "Other Corporate Logistics",
];

const NIGERIAN_BANKS = [
  "Guaranty Trust Bank (GTBank)",
  "Access Bank",
  "Zenith Bank",
  "First Bank of Nigeria",
  "United Bank for Africa (UBA)",
  "Kuda Bank",
  "Opay",
  "Palmpay",
  "Fidelity Bank",
  "Stanbic IBTC Bank",
  "Sterling Bank",
  "Wema Bank / ALAT",
  "Moniepoint Microfinance Bank",
];

const NIGERIAN_STATES = [
  "Lagos",
  "Abuja (FCT)",
  "Ogun",
  "Oyo",
  "Rivers",
  "Kano",
  "Delta",
  "Kaduna",
  "Enugu",
  "Edo",
  "Anambra",
  "Akwa Ibom",
  "Ondo",
  "Kwara",
  "Imo",
  "Abia",
  "Plateau",
  "Other State",
];

const GENDER_OPTIONS = ["Male", "Female", "Other"];

const GUARANTOR_RELATIONSHIPS = [
  "Parent",
  "Spouse / Partner",
  "Brother / Sister",
  "Other Relative",
  "Friend",
  "Colleague / Fellow Rider",
  "Employer / Supervisor",
  "Landlord",
  "Community / Union Leader",
  "Other",
];

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export default function BnplApplicationScreen({
  token,
  product,
  resumeStep,
  initialIdentity,
  onRequestKyc,
  onBack,
  onComplete,
  designPreviewStep,
}: {
  token: string;
  product: DemoProduct;
  resumeStep?: number | null;
  initialIdentity?: { nin: string; bvn: string };
  onRequestKyc?: (identity: { nin: string; bvn: string; phone: string }) => void;
  onBack: () => void;
  onComplete: () => void;
  designPreviewStep?: number;
}) {
  // Pure in-app step state: 0 = Profile & Work, 1 = Identity & NIN, 2 = Bank & Repayment, 3 = Guarantors, 4 = Review & Agreement
  const [step, setStep] = useState(__DEV__ && token === 'design-preview' ? designPreviewStep ?? 0 : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submittedLoan, setSubmittedLoan] = useState<SubmittedLoanInfo | null>(null);
  const [applicationKey] = useState(
    () => `bnpl-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );

  // Step 0: Applicant & Gig Details
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");

  // Employment & Gig details
  const [employmentStatus, setEmploymentStatus] = useState("");
  const [employerName, setEmployerName] = useState("");
  const [customEmployerName, setCustomEmployerName] = useState("");
  const [joinedDate, setJoinedDate] = useState("");
  const [showJoinDatePicker, setShowJoinDatePicker] = useState(false);
  const [employerAddress, setEmployerAddress] = useState("");

  // Courier Dashboard Screenshot

  // Delivery Option
  const deliveryType = "pickup" as const;

  // Step 1: In-App Identity & NIN
  const [idNumber, setIdNumber] = useState(initialIdentity?.nin || "");
  const [bvn, setBvn] = useState(initialIdentity?.bvn || "");
  const [faceVerified, setFaceVerified] = useState(false);
  const [lookupVerified, setLookupVerified] = useState(false);

  // Step 2: In-App Bank & Repayment Mandate
  const [bankName, setBankName] = useState("");
  const [supportedBanks, setSupportedBanks] = useState<string[]>([]);
  const [monoBanks, setMonoBanks] = useState<Array<{ name: string; bankCode: string; nipCode: string }>>([]);
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [frequency, setFrequency] = useState("weekly");
  const [tenure, setTenure] = useState(12);
  const [bnplParameters, setBnplParameters] = useState({ monthlyInterestPercent: 4, maxTenureMonths: 18 });
  useEffect(() => {
    let active = true;
    MobileApi.getBnplParameters().then((result) => {
      if (!active || !result.data) return;
      setBnplParameters(result.data);
      setTenure((current) => Math.min(current, result.data.maxTenureMonths));
    }).catch(() => { if (active) setError('Current BNPL pricing is unavailable. Check your connection before submitting.'); });
    return () => { active = false; };
  }, []);

  // Step 3: Guarantors
  const [guarantors, setGuarantors] = useState<Guarantor[]>([
    { fullName: "", email: "", phone: "", relationship: "" },
    { fullName: "", email: "", phone: "", relationship: "" },
  ]);

  // Step 4: Agreement
  const [accepted, setAccepted] = useState(false);

  // In-App Modals
  const [showDobPicker, setShowDobPicker] = useState(false);
  const [dobYear, setDobYear] = useState(1996);
  const [dobMonth, setDobMonth] = useState(9); // 0-indexed: 9 = Oct
  const [dobDay, setDobDay] = useState(14);
  const [showStatePicker, setShowStatePicker] = useState(false);
  const [showBankPicker, setShowBankPicker] = useState(false);
  const [showPlatformPicker, setShowPlatformPicker] = useState(false);
  // Generic dropdown used by Employment Status, Gender and Guarantor Relationship.
  const [optionPicker, setOptionPicker] = useState<{
    title: string;
    options: string[];
    value: string;
    onSelect: (value: string) => void;
  } | null>(null);
  const [dashboardFile, setDashboardFile] = useState<{ name: string; uri?: string; url?: string; size?: string } | null>(null);
  const [uploadingDashboard, setUploadingDashboard] = useState(false);
  const [workId, setWorkId] = useState<{ name: string; url: string } | null>(null);
  const [uploadingWorkId, setUploadingWorkId] = useState(false);
  const [proofOfAddress, setProofOfAddress] = useState<{ name: string; url?: string } | null>(null);
  const [uploadingAddress, setUploadingAddress] = useState(false);
  const [accountChecking, setAccountChecking] = useState(false);
  const [accountVerified, setAccountVerified] = useState(false);
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectUrl, setConnectUrl] = useState<string | null>(null);
  const [connectReference, setConnectReference] = useState<string | null>(null);
  const [connectMessage, setConnectMessage] = useState("");
  const [connectedAssessment, setConnectedAssessment] = useState<Awaited<ReturnType<typeof MobileApi.getMonoFinancial>>["data"] | null>(null);

  const refreshConnectStatus = async () => {
    let result = await MobileApi.getMonoFinancial(token);
    const retryReference = result.data?.pendingReference || connectReference;
    const needsAssessment = Boolean((result.data as any)?.needsAssessment);
    if (retryReference && needsAssessment && accountNumber.length === 10 && bankName) {
      try {
        const completion = await MobileApi.completeMonoLinkedAccount(retryReference, token, {
          accountNumber, bankName, tenureMonths: tenure, deductionFrequency: "weekly", proposedMonthlyRepayment: monthly,
        });
        if (completion.pending) {
          setConnectMessage(completion.message || "Mono is preparing your bank statement. Tap Refresh connection status again in a moment.");
        } else {
          setConnectMessage("");
          result = await MobileApi.getMonoFinancial(token);
        }
      } catch (completionErr) {
        // The heavy pipeline (statement + underwriting) may time out or fail
        // while Mono is still syncing. Show a user-friendly retry message
        // instead of a network error.
        setConnectMessage("Mono is still processing your bank data. Tap Refresh connection status again in a moment.");
      }
    }
    setConnectedAssessment(result.data || null);
    if (result.data?.connectedAccountLast4) {
      if ((result.data as any).accountNumber) setAccountNumber((result.data as any).accountNumber);
      if (result.data.accountName) {
        setAccountName(result.data.accountName);
        setAccountVerified(true);
      }
      if (result.data.bankName) setBankName(result.data.bankName);
    }
    return result.data;
  };
  useEffect(() => {
    if (step !== 2 || !token || token === "design-preview") return;
    void refreshConnectStatus().catch(() => setConnectedAssessment(null));
  // Refresh persisted Mono assessment when returning to bank details.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, token]);

  const connectBankWithMono = async () => {
    if (accountNumber.length !== 10 || !bankName) {
      setError("Select your repayment bank and enter its 10-digit account number before connecting with Mono.");
      return;
    }
    setConnectBusy(true);
    setError("");
    try {
      const redirectUrl = `${APP_CONFIG.apiBaseUrl}/mono-connect/mobile-return`;
      const session = await MobileApi.initiateMonoConnect(redirectUrl, token);
      const url = session.data?.url || session.data?.mono_url;
      if (!url || !/^https:\/\//i.test(url)) throw new Error("Mono did not return a valid bank connection link. Please retry.");
      setConnectReference(session.data?.reference || null);
      if (Platform.OS === "web") {
        const monoWindow = window.open(url, "_blank", "noreferrer");
        setConnectMessage("Mono opened in a secure browser tab. Complete your bank connection there, then return here.");
        // Auto-poll: when the Mono tab closes or focus returns, try refreshing.
        const pollId = setInterval(async () => {
          try {
            if (monoWindow && monoWindow.closed) {
              clearInterval(pollId);
              setConnectMessage("Checking your bank connection…");
              // Give the webhook a moment to arrive and set monoAccountId
              await new Promise((r) => setTimeout(r, 3000));
              await refreshConnectStatus().catch(() => {});
              // Retry once more after a short delay if still pending
              await new Promise((r) => setTimeout(r, 5000));
              const finalResult = await refreshConnectStatus().catch(() => null);
              if (!finalResult?.monoAccountId || (finalResult as any)?.needsAssessment) {
                setConnectMessage("Mono is confirming your bank connection. Tap Refresh connection status if this takes more than a minute.");
              }
              return;
            }
          } catch { /* ignore polling errors */ }
        }, 2000);
        // Stop polling after 10 minutes to avoid leaks
        setTimeout(() => clearInterval(pollId), 10 * 60 * 1000);
        return;
      }
      setConnectUrl(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Bank connection failed. Please try again.");
    } finally {
      setConnectBusy(false);
    }
  };

  const handleMonoConnectNavigation = async (url: string) => {
    if (!url.includes("/mono-connect/mobile-return") && !url.startsWith("dandoev://mono-connect-callback")) return;
    const parsed = new URL(url);
    const returnStatus = parsed.searchParams.get("status")?.toLowerCase();
    const code = parsed.searchParams.get("code");
    const reference = parsed.searchParams.get("reference") || parsed.searchParams.get("ref") || connectReference;
    setConnectUrl(null);
    if (returnStatus === "failed" || returnStatus === "error" || returnStatus === "cancelled") {
      setError("Mono could not connect your bank. Check your bank login and try again.");
      return;
    }
    try {
      if (code) {
        await MobileApi.completeMonoFinancial(code, token, {
          accountNumber,
          bankName,
          tenureMonths: tenure,
          deductionFrequency: "weekly",
          proposedMonthlyRepayment: monthly,
        });
      } else if (reference) {
        const completion = await MobileApi.completeMonoLinkedAccount(reference, token, {
          accountNumber,
          bankName,
          tenureMonths: tenure,
          deductionFrequency: "weekly",
          proposedMonthlyRepayment: monthly,
        });
        if (completion.pending) {
          setConnectMessage(completion.message || "Mono is preparing your bank statement. Tap Refresh connection status again in a moment.");
        }
      }
    } catch {
      // The heavy pipeline can fail on initial callback; the user can retry
      // with the Refresh button once Mono finishes syncing.
      setConnectMessage("Mono is still processing your bank data. Tap Refresh connection status again in a moment.");
    }
    const assessment = await refreshConnectStatus().catch(() => null);
    if (!assessment?.monoAccountId) setConnectMessage("Mono is confirming your bank and preparing its statement. Tap Refresh connection status again in a moment.");
  };

  const draftKey = `@dandoev_bnpl_draft_${product.id}`;

  useEffect(() => {
    if (resumeStep === 1) {
      setStep(1);
    }
  }, [resumeStep]);

  useEffect(() => {
    let active = true;
    MobileApi.getProfile(token)
      .then((result) => {
        if (active) {
          const profile = (result as any).user ?? result.data;
          // Overall KYC status can come from Lookup/Connect. Facial
          // verification is a separate Mono Prove status.
          setFaceVerified(profile?.faceVerified === true);
          setLookupVerified(profile?.identityLookupVerified === true);
          // Restore the server-side proof-of-address document as the source
          // of truth. Local drafts can be cleared between sessions, but an
          // uploaded document must not require the applicant to upload it
          // again.
          if (profile?.proofOfAddress?.fileUrl) {
            setProofOfAddress({
              name: profile.proofOfAddress.fileName || "proof-of-address",
              url: profile.proofOfAddress.fileUrl,
            });
          }
          // Reuse the authenticated profile details so an email-only account
          // cannot reach submission with an empty applicant phone number.
          if (profile?.firstName && !firstName) setFirstName(profile.firstName);
          if (profile?.lastName && !lastName) setLastName(profile.lastName);
          if (profile?.phone && !phone) setPhone(profile.phone);
        }
      })
      .catch(() => {
        if (active) setFaceVerified(false);
      });
    return () => { active = false; };
  }, [token, resumeStep]);

  useEffect(() => {
    let active = true;
    MobileApi.getMonoSupportedBanks(token)
      .then((result) => {
        const banks = (result.data || []).filter((bank) => bank.name && /^\d{6}$/.test(bank.nipCode));
        if (active) {
          setMonoBanks(banks);
          setSupportedBanks(banks.map((bank) => bank.name));
          if (!banks.length) setError("The bank directory is unavailable. Please reopen this application to retry.");
        }
      })
      .catch(() => {
        if (active) setError("Unable to load supported banks. Check your connection and reopen this application to retry.");
      });
    return () => { active = false; };
  }, [token]);

  // Restore Draft
  useEffect(() => {
    AsyncStorage.getItem(draftKey)
      .then((raw) => {
        if (!raw) return;
        try {
          const draft = JSON.parse(raw);
          if (draft.firstName) setFirstName(draft.firstName);
          if (draft.lastName) setLastName(draft.lastName);
          if (draft.phone) setPhone(draft.phone);
          if (draft.dateOfBirth) {
            setDateOfBirth(draft.dateOfBirth);
            const [y, m, d] = draft.dateOfBirth.split("-").map(Number);
            if (y && m && d) {
              setDobYear(y);
              setDobMonth(m - 1);
              setDobDay(d);
            }
          }
          if (draft.gender) setGender(draft.gender);
          if (draft.address) setAddress(draft.address);
          if (draft.city) setCity(draft.city);
          if (draft.state) setState(draft.state);
          if (draft.employmentStatus) setEmploymentStatus(draft.employmentStatus);
          if (draft.employerName) setEmployerName(draft.employerName);
          if (draft.joinedDate) setJoinedDate(draft.joinedDate);
          if (draft.employerAddress) setEmployerAddress(draft.employerAddress);
          if (draft.bankName) setBankName(draft.bankName);
          if (draft.accountNumber) setAccountNumber(draft.accountNumber);
          if (draft.accountName) setAccountName(draft.accountName);
          if (draft.proofOfAddress?.url) setProofOfAddress(draft.proofOfAddress);
          if (draft.dashboardFile?.url) setDashboardFile(draft.dashboardFile);
          if (draft.workId?.url) setWorkId(draft.workId);
          if (draft.tenure) setTenure(draft.tenure);
          setFrequency("weekly");
          // Resume at the last locally saved step rather than always
          // restarting at identity after returning from KYC.
          if (Number.isInteger(draft.step) && draft.step >= 0 && draft.step <= 4) {
            setStep(Math.max(1, draft.step));
          }
        } catch {
          /* ignore corrupt draft */
        }
      })
      .catch(() => {});
  }, [draftKey]);

  // Auto-Save Draft
  useEffect(() => {
    if (submittedLoan) return;
    AsyncStorage.setItem(
      draftKey,
      JSON.stringify({
        step,
        firstName,
        lastName,
        phone,
        dateOfBirth,
        gender,
        address,
        city,
        state,
        employmentStatus,
        employerName,
        joinedDate,
        employerAddress,
        // Identity numbers are never written to the local form draft.
        bankName,
        accountNumber,
        accountName,
        proofOfAddress,
        dashboardFile: dashboardFile?.url ? { name: dashboardFile.name, url: dashboardFile.url, size: dashboardFile.size } : null,
        workId,
        tenure,
        frequency,
      }),
    ).catch(() => {});
  }, [
    draftKey,
    step,
    firstName,
    lastName,
    phone,
    dateOfBirth,
    gender,
    address,
    city,
    state,
    employmentStatus,
    employerName,
    joinedDate,
    employerAddress,
    bankName,
    accountNumber,
    accountName,
    proofOfAddress,
    dashboardFile,
    workId,
    tenure,
    frequency,
    submittedLoan,
  ]);

  const price = Number(product.price || 0);
  const loanAmount = price;
  const totalEstimate = loanAmount + Math.round(loanAmount * (bnplParameters.monthlyInterestPercent / 100) * tenure)
    + Math.round(loanAmount * 0.10) + Math.round(loanAmount * 0.075) + 20000;
  const monthly = Math.max(1, Math.round(totalEstimate / tenure));
  const weekly = Math.round(monthly / 4);

  const calculateAge = (year: number, month: number, day: number) => {
    const today = new Date();
    let age = today.getFullYear() - year;
    const m = today.getMonth() - month;
    if (m < 0 || (m === 0 && today.getDate() < day)) age--;
    return age;
  };

  const handleConfirmDob = () => {
    const formatted = `${dobYear}-${String(dobMonth + 1).padStart(2, "0")}-${String(dobDay).padStart(2, "0")}`;
    setDateOfBirth(formatted);
    setShowDobPicker(false);
  };

  const handleConfirmJoinDate = () => {
    setJoinedDate(`${dobYear}-${String(dobMonth + 1).padStart(2, "0")}-${String(dobDay).padStart(2, "0")}`);
    setShowJoinDatePicker(false);
  };

  const handlePickDashboard = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ["image/jpeg", "image/png", "application/pdf"], copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      const file = result.assets[0];
      const fileName = file.name || file.uri.split(/[\\/]/).pop() || "earning-dashboard";
      const lowerName = fileName.toLowerCase();
      const mimeType = lowerName.endsWith(".pdf") ? "application/pdf" : lowerName.endsWith(".png") ? "image/png" : "image/jpeg";
      setUploadingDashboard(true);
      setError("");
      const uploaded = await MobileApi.uploadDocument({ uri: file.uri, name: fileName, mimeType }, token);
      if (!uploaded.data?.url) throw new Error("Earnings proof was not saved. Please try again.");
      setDashboardFile({ name: fileName, url: uploaded.data.url, size: file.size ? `${Math.round(file.size / 1024)} KB` : undefined });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Earnings proof upload failed. Please try again.");
    } finally {
      setUploadingDashboard(false);
    }
  };

  const handlePickWorkId = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ["image/jpeg", "image/png", "application/pdf"], copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      const file = result.assets[0];
      const fileName = file.name || file.uri.split(/[\\/]/).pop() || "work-id";
      const lowerName = fileName.toLowerCase();
      const mimeType = lowerName.endsWith(".pdf") ? "application/pdf" : lowerName.endsWith(".png") ? "image/png" : "image/jpeg";
      setUploadingWorkId(true);
      setError("");
      const uploaded = await MobileApi.uploadDocument({ uri: file.uri, name: fileName, mimeType }, token, "bnpl-work-ids");
      if (!uploaded.data?.url) throw new Error("Work ID was not saved. Please try again.");
      setWorkId({ name: fileName, url: uploaded.data.url });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Work ID upload failed. Please try again.");
    } finally {
      setUploadingWorkId(false);
    }
  };

  const handlePickProofOfAddress = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ["image/jpeg", "image/png", "application/pdf"], copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      const file = result.assets[0];
      const fileName = file.name || file.uri.split(/[\\/]/).pop() || "proof-of-address";
      setUploadingAddress(true);
      setError("");
      const uploaded = await MobileApi.uploadProofOfAddress({
        uri: file.uri,
        name: fileName,
        mimeType: file.mimeType || (fileName.toLowerCase().endsWith(".pdf") ? "application/pdf" : fileName.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg"),
      }, token);
      setProofOfAddress({ name: fileName, url: uploaded.data.url });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Proof of address upload failed. Please try again.");
    } finally {
      setUploadingAddress(false);
    }
  };

  const verifyBankAccount = async () => {
    if (!bankName || accountNumber.length !== 10) {
      setError("Select your bank and enter the 10-digit account number first.");
      return;
    }
    setAccountChecking(true);
    setError("");
    try {
      const selectedBank = monoBanks.find((bank) => bank.name === bankName);
      if (!selectedBank) throw new Error("Please select your bank from the current bank directory.");
      const result = await MobileApi.verifyMonoBankAccount({ accountNumber, bankName, bankCode: selectedBank.nipCode, firstName, lastName }, token);
      const details = result.data || {};
      setAccountName(details.accountName || details.account_name || "");
      setAccountVerified(Boolean(details.verified ?? details.accountName ?? details.account_name));
      if (!details.accountName && !details.account_name) setError("Mono could not confirm this account. Check the bank and account number.");
    } catch (cause) {
      setAccountVerified(false);
      setError(cause instanceof Error ? cause.message : "Account verification failed. Please try again.");
    } finally {
      setAccountChecking(false);
    }
  };

  // Step 0 Validator
  const validateStep0 = () => {
    if (!firstName.trim() || !lastName.trim()) {
      return "Please enter your legal first and last name.";
    }
    if (!/^\+?\d{10,15}$/.test(phone.replace(/[\s()-]/g, ""))) {
      return "Please enter a valid phone number (e.g. 08012345678).";
    }
    if (!dateOfBirth) {
      return "Please select your date of birth.";
    }
    if (!joinedDate) return "Please select when you joined your courier or delivery platform.";
    const [y, m, d] = dateOfBirth.split("-").map(Number);
    if (calculateAge(y, m - 1, d) < 18) {
      return "Applicant must be at least 18 years old to qualify for BNPL.";
    }
    if (!address.trim() || !city.trim() || !state.trim()) {
      return "Please complete your residential street address.";
    }
    return null;
  };

  // Step 1 Validator
  const validateStep1 = () => {
    return null;
  };

  // Step 2 Validator
  const validateStep2 = () => {
    if (!bankName.trim() || !accountNumber.trim() || accountNumber.length !== 10) {
      return "Please select your bank and enter a valid 10-digit NUBAN account number.";
    }
    if (!connectedAssessment?.monoAccountId)
      return "Connect this repayment account with Mono so we can assess your bank statement.";
    if ((connectedAssessment as any).needsAssessment || !connectedAssessment.statementMonthsAnalysed)
      return "Mono is still preparing this account's statement. Refresh the connection before continuing.";
    if (connectedAssessment.connectedAccountLast4 && accountNumber.slice(-4) !== connectedAssessment.connectedAccountLast4) {
      return "The selected account does not match the connected bank account. Check the number or reconnect with Mono.";
    }
    const assessmentBank = (connectedAssessment.bankName || "").trim().toLowerCase();
    const selectedBank = bankName.trim().toLowerCase();
    const bankMatches =
      !assessmentBank ||
      assessmentBank === selectedBank ||
      assessmentBank.includes(selectedBank) ||
      selectedBank.includes(assessmentBank) ||
      assessmentBank.split(/[\s()]+/)[0] === selectedBank.split(/[\s()]+/)[0];
    if (connectedAssessment.bankName && !bankMatches)
      return "Reconnect your selected repayment bank with Mono before continuing.";
    if (!accountName && connectedAssessment.accountName) {
      setAccountName(connectedAssessment.accountName);
    } else if (!accountName) {
      return "Refresh your Mono connection to confirm the account holder's name.";
    }
    return null;
  };

  // Step 3 Validator
  const validateStep3 = () => {
    const valid = guarantors.every(
      (g) =>
        g.fullName.trim().length >= 2 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g.email.trim()) &&
        /^\+?\d{7,15}$/.test(g.phone.replace(/[\s()-]/g, "")) &&
        g.relationship.trim().length >= 2,
    );
    return valid ? null : "Please provide a valid name, email address, phone number, and relationship for both guarantors.";
  };

  const updateGuarantor = (index: number, key: keyof Guarantor, value: string) => {
    setGuarantors((items) =>
      items.map((item, i) => (i === index ? { ...item, [key]: value } : item)),
    );
  };

  // Final In-App Submission
  const handleSubmit = async () => {
    const personalError = validateStep0();
    if (personalError) { setStep(0); setError(personalError); return; }
    const bankError = validateStep2();
    if (bankError) { setStep(2); setError(bankError); return; }
    const guarantorError = validateStep3();
    if (guarantorError) { setStep(3); setError(guarantorError); return; }
    setBusy(true);
    setError("");
    try {
      const finalEmployer = employerName === "Other Corporate Logistics" && customEmployerName ? customEmployerName : employerName;
      let uploadedDocuments: Array<{ type: string; fileName: string; fileUrl: string }> = [];
      if (dashboardFile?.url) {
        uploadedDocuments.push({ type: "earning_dashboard", fileName: dashboardFile.name, fileUrl: dashboardFile.url });
      }
      // Proof of address is uploaded immediately when selected. Reuse the saved
      // storage URL instead of forcing the applicant to upload it again.
      if (proofOfAddress?.url) {
        uploadedDocuments.push({ type: "utility_bill", fileName: proofOfAddress.name, fileUrl: proofOfAddress.url });
      }
      if (workId?.url) {
        uploadedDocuments.push({ type: "work_id", fileName: workId.name, fileUrl: workId.url });
      }
      const res = await MobileApi.applyForLoan(
        {
          bikeId: product.id,
          bikeName: product.name,
          bikePrice: price,
          downPayment: 0,
          loanAmount,
          interestRate: bnplParameters.monthlyInterestPercent,
          insuranceFee: 60000,
          serviceFee: 20000,
          deliveryType,
          deliveryFee: 0,
          deductionFrequency: frequency,
          tenure,
          monthlyRepayment: monthly,
          totalRepayable: monthly * tenure,
          firstName,
          lastName,
          phone,
          dateOfBirth,
          gender,
          employmentStatus,
          employerName: finalEmployer,
          employerAddress,
          joinedDate,
          address,
          city,
          state,
          deliveryAddress: "Plot 770 Festac Link Rd, Amuwo Odofin",
          deliveryCity: "Amuwo Odofin",
          deliveryState: "Lagos",
          ...(idNumber ? { ninNumber: idNumber } : {}),
          ...(bvn ? { bvn } : {}),
          bankName,
          bankAccountNumber: accountNumber,
          bankAccountName: accountName,
          documents: uploadedDocuments.length ? uploadedDocuments : undefined,
          agreementAccepted: true,
          agreementVersion: "bnpl-v1",
          guarantors,
        },
        token,
        applicationKey,
      );

      await AsyncStorage.removeItem(draftKey);
      const mandateUrl = res.data?.mandate?.authorizationUrl;
      setSubmittedLoan({
        loanId: res.loanId || `APP-${Date.now().toString(36).toUpperCase()}`,
        bikeName: product.name,
        loanAmount,
        tenure,
        frequency,
        monthly,
        guarantors,
        deliveryType,
        mandateStatus: res.data?.mandate?.status || "pending",
        mandateUrl,
        guarantorInvites: res.data?.guarantorInvites || [],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to submit your application. Please check your network and try again.");
    } finally {
      setBusy(false);
    }
  };

  // ==========================================
  // CONFIRMATION VIEW (SUCCESS SCREEN)
  // ==========================================
  if (submittedLoan) {
    const shortRef = submittedLoan.loanId.slice(0, 8).toUpperCase();
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.successCard}>
            <View style={styles.successIconCircle}>
              <CheckCircle2 size={44} color="#10B981" />
            </View>
            <Text style={styles.successEyebrow}>APPLICATION SUBMITTED</Text>
            <Text style={styles.successTitle}>Underwriting In Progress! 🎉</Text>
            <Text style={styles.successSub}>
              Your BNPL application for{" "}
              <Text style={{ fontWeight: "800", color: "#0A154F" }}>{submittedLoan.bikeName}</Text>{" "}
              has been securely logged. Guarantor verification links are being dispatched by SMS and email.
            </Text>

            <View style={styles.refPill}>
              <Text style={styles.refPillLabel}>APPLICATION ID:</Text>
              <Text style={styles.refPillVal}>{shortRef}</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Repayment authorization</Text>
            <Text style={styles.helperText}>Mono Sweep authorization will appear in Your plans after credit approval. No repayment mandate is created while your application is under review.</Text>
          </View>

          {/* Guarantors Dispatched */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Users size={18} color="#2E3192" />
              <Text style={styles.cardTitle}>Guarantor Verification</Text>
            </View>
            <Text style={styles.helperText}>Links are sent by SMS and email. You can also copy or share each secure link directly:</Text>
            {submittedLoan.guarantors.map((g, idx) => (
              <View key={idx} style={styles.guarantorItem}>
                <View style={styles.guarantorAvatar}>
                  <Text style={styles.guarantorInitial}>{g.fullName[0]?.toUpperCase() || "G"}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.guarantorName}>{g.fullName}</Text>
                  <Text style={styles.guarantorSub}>{g.relationship} • {g.phone}</Text>
                </View>
                <View style={styles.invitedBadge}>
                  <Clock size={11} color="#D97706" />
                  <Text style={styles.invitedBadgeText}>Invited</Text>
                </View>
                {!!submittedLoan.guarantorInvites[idx] && <TouchableOpacity
                  style={styles.shareInviteButton}
                  onPress={async () => {
                    const invite = submittedLoan.guarantorInvites[idx];
                    await Clipboard.setStringAsync(invite);
                    await Share.share({ message: `DandoEv guarantor verification link for ${g.fullName}: ${invite}` }).catch(() => {});
                  }}
                  accessibilityLabel={`Copy and share ${g.fullName}'s invitation link`}
                >
                  <Share2 size={14} color="#2E3192" />
                  <Text style={styles.shareInviteText}>Copy / Share</Text>
                </TouchableOpacity>}
              </View>
            ))}
          </View>

          {/* Timeline */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>What Happens Next?</Text>
            <View style={styles.timelineList}>
              <View style={styles.timelineItem}>
                <View style={[styles.timelineDot, styles.timelineDotDone]}>
                  <Check size={11} color="#FFFFFF" strokeWidth={3} />
                </View>
                <View style={styles.timelineBody}>
                  <Text style={styles.timelineTitle}>1. Profile & Bank Mandate Logged</Text>
                  <Text style={styles.timelineSub}>Affordability and weekly deduction schedule scheduled.</Text>
                </View>
              </View>

              <View style={styles.timelineItem}>
                <View style={[styles.timelineDot, styles.timelineDotActive]}>
                  <Text style={styles.timelineNum}>2</Text>
                </View>
                <View style={styles.timelineBody}>
                  <Text style={styles.timelineTitle}>2. Guarantor Digital Sign-Off</Text>
                  <Text style={styles.timelineSub}>Guarantors click their invite link to confirm identity.</Text>
                </View>
              </View>

              <View style={styles.timelineItem}>
                <View style={styles.timelineDot}>
                  <Text style={styles.timelineNum}>3</Text>
                </View>
                <View style={styles.timelineBody}>
                  <Text style={styles.timelineTitle}>3. Credit Approval (Within 24 Hours)</Text>
                  <Text style={styles.timelineSub}>Our team reviews your identity, finances, and guarantors.</Text>
                </View>
              </View>

              <View style={[styles.timelineItem, { borderLeftWidth: 0, paddingBottom: 0 }]}>
                <View style={styles.timelineDot}>
                  <Text style={styles.timelineNum}>4</Text>
                </View>
                <View style={styles.timelineBody}>
                  <Text style={styles.timelineTitle}>4. Vehicle Handover & Keys</Text>
                  <Text style={styles.timelineSub}>Pick up at Plot 770 Festac Link Rd, Amuwo Odofin, Lagos.</Text>
                </View>
              </View>
            </View>
          </View>

          <TouchableOpacity style={styles.primaryBtn} onPress={onComplete} activeOpacity={0.85}>
            <Text style={styles.primaryBtnText}>View in My Plans</Text>
            <ChevronRight size={18} color="#0A154F" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryBtn} onPress={onBack} activeOpacity={0.85}>
            <Text style={styles.secondaryBtnText}>Back to Product Catalog</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ==========================================
  // IN-APP MULTI-STEP MOBILE SCREEN FLOW
  // ==========================================
  return (
    <SafeAreaView style={styles.container}>
      <Modal visible={Boolean(connectUrl)} animationType="slide" onRequestClose={() => setConnectUrl(null)}>
        <SafeAreaView style={styles.container}>
          <View style={styles.topNav}>
            <TouchableOpacity style={styles.navBtn} onPress={() => setConnectUrl(null)}>
              <X size={20} color="#0A154F" />
            </TouchableOpacity>
            <Text style={styles.navTitle}>Secure bank connection</Text>
            <View style={{ width: 40 }} />
          </View>
          {connectUrl ? (
            <WebView
              source={{ uri: connectUrl }}
              startInLoadingState
              renderLoading={() => <ActivityIndicator style={{ flex: 1 }} size="large" color="#2E3192" />}
              onShouldStartLoadWithRequest={(request) => {
                if (request.url.startsWith("dandoev://mono-connect-callback") || request.url.includes("/mono-connect/mobile-return")) {
                  void handleMonoConnectNavigation(request.url).catch((cause) => {
                    setConnectUrl(null);
                    setError(cause instanceof Error ? cause.message : "Mono could not complete the bank connection. Please try again.");
                  });
                  return false;
                }
                return true;
              }}
            />
          ) : null}
        </SafeAreaView>
      </Modal>
      {/* Mobile Top Navigation Bar */}
      <View style={styles.topNav}>
        <TouchableOpacity
          style={styles.navBtn}
          onPress={() => {
            if (step > 0) setStep(step - 1);
            else onBack();
          }}
          activeOpacity={0.7}
        >
          <ArrowLeft size={20} color="#0A154F" />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text style={styles.navTitle}>BNPL Application</Text>
          <Text style={styles.navSub}>Step {step + 1} of 5</Text>
        </View>
        <TouchableOpacity
          onPress={onBack}
          style={styles.navCloseBtn}
          activeOpacity={0.7}
        >
          <X size={18} color="#64748B" />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 24}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* Selected Product Mini Header Card */}
        <View style={styles.productHeaderCard}>
          <View style={styles.productHeaderLeft}>
            <View style={styles.zeroDepositBadge}>
              <Sparkles size={11} color="#047857" />
              <Text style={styles.zeroDepositText}>0% Down Payment</Text>
            </View>
            <Text style={styles.productName}>{product.name}</Text>
            <Text style={styles.productWeekly}>
              ₦{weekly.toLocaleString()}<Text style={styles.productWeeklySub}> / week estimate</Text>
            </Text>
          </View>
          <View style={styles.productHeaderRight}>
            <View style={styles.verifiedFleetPill}>
              <ShieldCheck size={12} color="#2E3192" />
              <Text style={styles.verifiedFleetText}>Fleet Lease</Text>
            </View>
          </View>
        </View>

        <View style={styles.progressHeading}>
          <Text style={styles.progressEyebrow}>YOUR APPLICATION</Text>
          <Text style={styles.progressCount}>Step {step + 1} of 5</Text>
        </View>
        <Text style={styles.progressTitle}>{["Tell us about yourself", "Verify your identity", "Set up repayment", "Add your guarantors", "Review and apply"][step]}</Text>
        {/* In-App Mobile Step Progress Indicators */}
        <View style={styles.progressRow}>
          {[
            { label: "Profile & Work", index: 0 },
            { label: "Identity", index: 1 },
            { label: "Bank Repayment", index: 2 },
            { label: "Guarantors", index: 3 },
            { label: "Submit", index: 4 },
          ].map((item) => (
            <TouchableOpacity
              key={item.index}
              style={[
                styles.progressSegment,
                step === item.index && styles.progressSegmentActive,
                step > item.index && styles.progressSegmentDone,
              ]}
              onPress={() => {
                if (item.index < step) setStep(item.index);
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.progressSegmentText,
                  step === item.index && styles.progressSegmentTextActive,
                  step > item.index && styles.progressSegmentTextDone,
                ]}
              >
                {step > item.index ? "✓" : item.index + 1}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.progressLabels}>
          {["Details", "Identity", "Bank", "Guarantor", "Review"].map((label, index) => (
            <Text key={label} style={[styles.progressLabel, index === step && styles.progressLabelActive]}>{label}</Text>
          ))}
        </View>

        {/* Error Alert Banner */}
        {error ? (
          <View style={styles.errorCard}>
            <View style={styles.errorHeader}>
              <AlertCircle size={18} color="#DC2626" />
              <Text style={styles.errorTitle}>Attention Needed</Text>
            </View>
            <Text style={styles.errorBody}>{error}</Text>
            <TouchableOpacity style={styles.errorDismissBtn} onPress={() => setError("")}>
              <Text style={styles.errorDismissText}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* ========================================================= */}
        {/* STEP 0: APPLICANT PROFILE AND WORK */}
        {/* ========================================================= */}
        {step === 0 && (
          <>
            {/* 1. PERSONAL DETAILS */}
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <Text style={{ fontSize: 16 }}>👤</Text>
                </View>
                <View>
                  <Text style={styles.cardTitle}>Personal Information</Text>
                  <Text style={styles.cardSub}>Legal details matching your government ID</Text>
                </View>
              </View>

              <View style={styles.rowTwoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>First Name</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Legal first name"
                    placeholderTextColor="#94A3B8"
                    value={firstName}
                    onChangeText={setFirstName}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Last Name</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Legal last name"
                    placeholderTextColor="#94A3B8"
                    value={lastName}
                    onChangeText={setLastName}
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>BNPL Contact Phone Number</Text>
              <Text style={styles.helperText}>Use your account number or another reachable WhatsApp/SMS number for this application.</Text>
              <TextInput
                style={styles.input}
                placeholder="0801 234 5678"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
              />

              {/* DATE OF BIRTH WITH IN-APP MODAL PICKER */}
              <Text style={styles.inputLabel}>Date of Birth (18+ Required)</Text>
              <TouchableOpacity
                style={styles.selectorTrigger}
                onPress={() => setShowDobPicker(true)}
                activeOpacity={0.8}
              >
                <View style={styles.selectorTriggerLeft}>
                  <Calendar size={18} color="#2E3192" />
                  <Text style={[styles.selectorTriggerText, !dateOfBirth && styles.selectorPlaceholder]}>
                    {dateOfBirth
                      ? `${dobDay} ${MONTHS[dobMonth]} ${dobYear} (${calculateAge(dobYear, dobMonth, dobDay)} years)`
                      : "Select Date of Birth"}
                  </Text>
                </View>
                <ChevronDown size={16} color="#64748B" />
              </TouchableOpacity>

              <Text style={styles.inputLabel}>Gender</Text>
              <TouchableOpacity
                style={styles.selectorTrigger}
                onPress={() => setOptionPicker({ title: "Select Gender", options: GENDER_OPTIONS, value: gender, onSelect: setGender })}
                activeOpacity={0.8}
              >
                <Text style={[styles.selectorTriggerText, !gender && styles.selectorPlaceholder]}>{gender || "Select gender"}</Text>
                <ChevronDown size={16} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* 2. RESIDENTIAL ADDRESS */}
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <MapPin size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Residential Address</Text>
                  <Text style={styles.cardSub}>Current living address in Nigeria</Text>
                </View>
              </View>

              <Text style={styles.inputLabel}>Home Street Address</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. 14 Commercial Avenue, Yaba"
                placeholderTextColor="#94A3B8"
                value={address}
                onChangeText={setAddress}
              />

              <View style={styles.rowTwoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>City / Area</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Yaba"
                    placeholderTextColor="#94A3B8"
                    value={city}
                    onChangeText={setCity}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>State</Text>
                  <TouchableOpacity
                    style={styles.selectorTrigger}
                    onPress={() => setShowStatePicker(true)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.selectorTriggerText}>{state || "Select State"}</Text>
                    <ChevronDown size={14} color="#64748B" />
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* 3. EMPLOYMENT & GIG PLATFORM DETAILS (NO MONTHLY INCOME) */}
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <Briefcase size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Employment & Dispatch Work</Text>
                  <Text style={styles.cardSub}>Select your primary line of work</Text>
                </View>
              </View>

              {/* Employment Status Options */}
              <Text style={styles.inputLabel}>Employment Status</Text>
              <TouchableOpacity
                style={styles.selectorTrigger}
                onPress={() => setOptionPicker({
                  title: "Employment Status",
                  options: EMPLOYMENT_STATUS_OPTIONS.map((opt) => opt.label),
                  value: employmentStatus,
                  onSelect: setEmploymentStatus,
                })}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Employment status dropdown"
                accessibilityHint="Opens a list of employment options"
              >
                <Text style={[styles.selectorTriggerText, !employmentStatus && styles.selectorPlaceholder]}>
                  {employmentStatus || "Select employment status"}
                </Text>
                <ChevronDown size={16} color="#64748B" />
              </TouchableOpacity>

              <Text style={[styles.inputLabel, { marginTop: 14 }]}>Courier / Delivery Platform</Text>
              <TouchableOpacity
                style={styles.selectorTrigger}
                onPress={() => setShowPlatformPicker(true)}
                accessibilityRole="button"
                accessibilityLabel="Courier or delivery platform dropdown"
                accessibilityHint="Opens a list of delivery platforms"
              >
                <Text style={[styles.selectorTriggerText, !employerName && styles.selectorPlaceholder]}>{employerName || "Select your platform"}</Text>
                <ChevronDown size={16} color="#64748B" />
              </TouchableOpacity>

              {employerName === "Other Corporate Logistics" && (
                <View style={{ marginTop: 10 }}>
                  <Text style={styles.inputLabel}>Company Name</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Enter company or logistics hub"
                    placeholderTextColor="#94A3B8"
                    value={customEmployerName}
                    onChangeText={setCustomEmployerName}
                  />
                </View>
              )}

              <View style={styles.rowTwoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>When Did You Join?</Text>
                  <TouchableOpacity
                    style={styles.selectorTrigger}
                    onPress={() => { const currentYear = new Date().getFullYear(); setDobYear(joinedDate ? Number(joinedDate.slice(0, 4)) : currentYear); setShowJoinDatePicker(true); }}
                    accessibilityRole="button"
                    accessibilityLabel="Courier platform start date dropdown"
                    accessibilityHint="Opens the date selector"
                  >
                    <View style={styles.selectorTriggerLeft}><Calendar size={17} color="#167E83" /><Text style={[styles.selectorTriggerText, !joinedDate && styles.selectorPlaceholder]}>{joinedDate || "Select date"}</Text></View>
                    <ChevronDown size={16} color="#64748B" />
                  </TouchableOpacity>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Dispatch Hub / Office</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Ikeja Hub"
                    placeholderTextColor="#94A3B8"
                    value={employerAddress}
                    onChangeText={setEmployerAddress}
                  />
                </View>
              </View>

              <View style={styles.dashboardUploadCard}>
                <Text style={styles.inputLabel}>Earning dashboard proof</Text>
                <Text style={styles.helperText}>Upload a clear screenshot or PDF showing recent rider or courier earnings.</Text>
                <TouchableOpacity style={styles.uploadButton} onPress={() => void handlePickDashboard()} disabled={uploadingDashboard} accessibilityRole="button" accessibilityLabel="Upload earnings dashboard proof">
                  {uploadingDashboard ? <ActivityIndicator color="#0A154F" /> : <Upload size={18} color="#0A154F" />}
                  <Text style={styles.uploadButtonText}>{dashboardFile ? `Uploaded: ${dashboardFile.name}` : "Choose screenshot or PDF"}</Text>
                </TouchableOpacity>
                {dashboardFile?.url && <Text style={styles.uploadSuccess}>✓ Saved securely for your application{dashboardFile.size ? ` · ${dashboardFile.size}` : ""}</Text>}
              </View>

              <View style={styles.dashboardUploadCard}>
                <Text style={styles.inputLabel}>Work ID</Text>
                <Text style={styles.helperText}>If you have an employer or courier platform ID, upload a clear photo or PDF for the review team.</Text>
                <TouchableOpacity style={styles.uploadButton} onPress={() => void handlePickWorkId()} disabled={uploadingWorkId} accessibilityRole="button" accessibilityLabel="Upload work ID">
                  {uploadingWorkId ? <ActivityIndicator color="#0A154F" /> : <Upload size={18} color="#0A154F" />}
                  <Text style={styles.uploadButtonText}>{workId ? `Uploaded: ${workId.name}` : "Upload work ID"}</Text>
                </TouchableOpacity>
                {workId && <Text style={styles.uploadSuccess}>✓ Saved securely for your application</Text>}
              </View>

            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <ShoppingBag size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Office collection</Text>
                  <Text style={styles.cardSub}>All BNPL bikes are collected from the DandoEv office.</Text>
                </View>
              </View>

              <View style={styles.officeNotice}>
                <MapPin size={18} color="#167E83" />
                <Text style={styles.officeNoticeText}>
                  Office collection{`\n`}
                  Plot 770 Festac Link Rd, Amuwo Odofin, Lagos.{`\n`}
                  Collection is free. No delivery fee is added.
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                const msg = validateStep0();
                if (msg) setError(msg);
                else {
                  setError("");
                  setStep(1);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Continue to Identity Verification</Text>
              <ChevronRight size={18} color="#0A154F" />
            </TouchableOpacity>
          </>
        )}

        {/* ========================================================= */}
        {/* STEP 1: IN-APP IDENTITY & GOVERNMENT ID (NIN) */}
        {/* ========================================================= */}
        {step === 1 && (
          <>
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <IdCard size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Identity Verification</Text>
                  <Text style={styles.cardSub}>Government identification verification</Text>
                </View>
              </View>

              <Text style={styles.bodyText}>Confirm your identity before we review your application. Your details are sent securely for verification.</Text>

              <Text style={styles.helperText}>Mono Prove securely collects your BVN and NIN and checks your identity and face in one session.</Text>

              <View style={styles.verifiedNoticeBox}>
                <ShieldCheck size={18} color="#10B981" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.verifiedNoticeTitle}>{faceVerified ? "Facial verification complete" : "Facial verification required"}</Text>
                  <Text style={styles.verifiedNoticeSub}>
                    {faceVerified ? "Your Mono Prove identity check is complete." : "Continue to Mono Prove for a secure face check, then return to this form."}
                  </Text>
                </View>
              </View>

              {faceVerified && (
                <View style={styles.dashboardUploadCard}>
                  <Text style={styles.inputLabel}>Proof of address</Text>
                  <Text style={styles.helperText}>Upload a recent utility bill, bank statement, tenancy document, or official correspondence showing your residential address.</Text>
                  <TouchableOpacity style={styles.uploadButton} onPress={() => void handlePickProofOfAddress()} disabled={uploadingAddress}>
                    {uploadingAddress ? <ActivityIndicator color="#0A154F" /> : <Upload size={18} color="#0A154F" />}
                    <Text style={styles.uploadButtonText}>{proofOfAddress ? `Uploaded: ${proofOfAddress.name}` : "Upload proof of address"}</Text>
                  </TouchableOpacity>
                  {proofOfAddress && <Text style={styles.uploadSuccess}>✓ Uploaded securely and pending review</Text>}
                </View>
              )}
            </View>

            <TouchableOpacity
              style={styles.primaryBtn}
              disabled={busy}
              onPress={async () => {
                const msg = validateStep1();
                if (msg) setError(msg);
                else if (!faceVerified) {
                  setError("");
                  setBusy(true);
                  try {
                    if (faceVerified) setStep(2);
                    else onRequestKyc?.({ nin: idNumber, bvn, phone: phone.trim() });
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "Identity verification could not start. Please retry.");
                  } finally {
                    setBusy(false);
                  }
                } else {
                  if (!proofOfAddress) {
                    setError("Upload your proof of address before continuing to bank details.");
                    return;
                  }
                  setError("");
                  setStep(2);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>{busy ? "Checking identity…" : faceVerified ? (proofOfAddress ? "Continue to bank details" : "Upload proof of address") : "Verify identity and face"}</Text>
              <ChevronRight size={18} color="#0A154F" />
            </TouchableOpacity>
          </>
        )}

        {/* ========================================================= */}
        {/* STEP 2: IN-APP BANK ACCOUNT & DIRECT DEBIT MANDATE */}
        {/* ========================================================= */}
        {step === 2 && (
          <>
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <Building size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Repayment Bank Account</Text>
                  <Text style={styles.cardSub}>Set up automated weekly repayment sweeps</Text>
                </View>
              </View>

              <Text style={styles.bodyText}>
                Select the bank account where your courier earnings are received. Mono Connect checks its statement for affordability. Repayment debit authorization happens separately after application submission.
              </Text>

              <Text style={styles.inputLabel}>Bank Name</Text>
              <TouchableOpacity
                style={styles.selectorTrigger}
                onPress={() => setShowBankPicker(true)}
                activeOpacity={0.8}
              >
                <View style={styles.selectorTriggerLeft}>
                  <Building size={16} color="#2E3192" />
                  <Text style={styles.selectorTriggerText}>{bankName || "Select Bank"}</Text>
                </View>
                <ChevronDown size={14} color="#64748B" />
              </TouchableOpacity>

              <Text style={styles.inputLabel}>10-Digit NUBAN Account Number</Text>
              <TextInput
                style={styles.input}
                placeholder="0123456789"
                placeholderTextColor="#94A3B8"
                keyboardType="numeric"
                maxLength={10}
                value={accountNumber}
                onChangeText={(value) => { setAccountNumber(value.replace(/\D/g, "")); setAccountVerified(false); }}
              />
              <TouchableOpacity style={styles.verifyAccountButton} onPress={() => void verifyBankAccount()} disabled={accountChecking}>
                {accountChecking ? <ActivityIndicator color="#0A154F" /> : <ShieldCheck size={17} color="#0A154F" />}
                <Text style={styles.verifyAccountText}>{accountChecking ? "Checking with Mono…" : accountVerified ? "Account confirmed by Mono" : "Confirm account with Mono"}</Text>
              </TouchableOpacity>

              <Text style={styles.inputLabel}>Account Name (Auto-Verified)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: "#F1F5F9" }]}
                placeholder="Account name"
                placeholderTextColor="#94A3B8"
                value={accountName}
                editable={false}
              />
              <Text style={styles.helperText}>If account lookup is unavailable, connecting the account with Mono below will confirm its name.</Text>
            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}><BarChart3 size={18} color="#2E3192" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Bank statement with Mono Connect</Text>
                  <Text style={styles.cardSub}>Secure financial assessment for your BNPL application</Text>
                </View>
              </View>
              <Text style={styles.bodyText}>Connect the repayment account above. Mono shares its transaction history with DandoEv so we can assess affordability. This step does not authorize repayment debits.</Text>
              {connectedAssessment?.monoAccountId ? (
                <View style={styles.repaymentSummaryBox}>
                  <Text style={styles.verifyAccountText}>Bank connected · Account ending {connectedAssessment.connectedAccountLast4 || accountNumber.slice(-4)}</Text>
                  <Text style={styles.helperText}>{(connectedAssessment as any).needsAssessment ? "Statement processing" : `${connectedAssessment.statementMonthsAnalysed} months assessed · ${connectedAssessment.underwritingDecision === "MANUAL_REVIEW" ? "Manual review required" : connectedAssessment.underwritingDecision?.replace(/_/g, " ") || "Assessment completed"}`}</Text>
                </View>
              ) : <Text style={styles.helperText}>Bank statement not connected yet.</Text>}
              {!!connectMessage && <Text style={styles.helperText}>{connectMessage}</Text>}
              <TouchableOpacity style={styles.primaryBtn} onPress={() => void connectBankWithMono()} disabled={connectBusy || accountNumber.length !== 10 || !bankName} activeOpacity={0.85}>
                {connectBusy ? <ActivityIndicator color="#0A154F" /> : <Building size={18} color="#0A154F" />}
                <Text style={styles.primaryBtnText}>{connectBusy ? "Connecting bank…" : connectedAssessment?.monoAccountId ? "Reconnect bank with Mono" : "Connect bank with Mono"}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ paddingVertical: 12, alignItems: "center" }}
                onPress={async () => {
                  setError("");
                  setConnectMessage("Refreshing connection status…");
                  try {
                    const data = await refreshConnectStatus();
                    if (data?.monoAccountId) {
                      setConnectMessage("");
                    }
                  } catch {
                    setConnectMessage("Could not refresh connection. Please check your internet and tap to try again.");
                  }
                }}
              >
                <Text style={[styles.helperText, { color: "#2E3192", fontWeight: "600" }]}>↻ Refresh connection status</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <CreditCard size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Repayment Duration & Schedule</Text>
                  <Text style={styles.cardSub}>Tailored for daily rider cashflow</Text>
                </View>
              </View>

              <Text style={styles.inputLabel}>Tenure Duration (Months)</Text>
              <View style={styles.choiceRow}>
                {[6, 12, 18].filter((t) => t <= bnplParameters.maxTenureMonths).map((t) => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.choiceBtn, tenure === t && styles.choiceBtnActive]}
                    onPress={() => setTenure(t)}
                  >
                    <Text style={[styles.choiceBtnText, tenure === t && styles.choiceBtnTextActive]}>
                      {t} Months
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={[styles.inputLabel, { marginTop: 14 }]}>Deduction Cadence</Text>
              <View style={[styles.choiceBtn, styles.choiceBtnActive, { alignSelf: "flex-start" }] }>
                <Text style={[styles.choiceBtnText, styles.choiceBtnTextActive]}>WEEKLY</Text>
              </View>

              <View style={styles.repaymentSummaryBox}>
                <View style={styles.repaymentSummaryRow}>
                  <Text style={styles.repaymentSummaryLabel}>Weekly Deduction:</Text>
                  <Text style={styles.repaymentSummaryVal}>₦{weekly.toLocaleString()}/week</Text>
                </View>
                <View style={styles.repaymentSummaryRow}>
                  <Text style={styles.repaymentSummaryLabel}>Total Financed:</Text>
                  <Text style={styles.repaymentSummaryVal}>₦{loanAmount.toLocaleString()}</Text>
                </View>
                <View style={styles.repaymentSummaryRow}>
                  <Text style={styles.repaymentSummaryLabel}>Initial Deposit:</Text>
                  <Text style={[styles.repaymentSummaryVal, { color: "#047857" }]}>₦0 (Zero Down)</Text>
                </View>
              </View>
            </View>

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                const msg = validateStep2();
                if (msg) setError(msg);
                else {
                  setError("");
                  setStep(3);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Continue to Guarantors</Text>
              <ChevronRight size={18} color="#0A154F" />
            </TouchableOpacity>
          </>
        )}

        {/* ========================================================= */}
        {/* STEP 3: NOMINATED GUARANTORS */}
        {/* ========================================================= */}
        {step === 3 && (
          <>
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <Users size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Nominated Guarantors</Text>
                  <Text style={styles.cardSub}>Two credible contacts (Colleague, Union, Family)</Text>
                </View>
              </View>
              <Text style={styles.bodyText}>
                Each guarantor will receive the secure verification link by SMS and email. You can also copy or share the link after submitting.
              </Text>
            </View>

            {guarantors.map((g, i) => (
              <View key={i} style={styles.card}>
                <Text style={styles.cardTitle}>Guarantor {i + 1}</Text>
                <Text style={styles.inputLabel}>Full Legal Name</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Chief Babatunde Johnson"
                  placeholderTextColor="#94A3B8"
                  value={g.fullName}
                  onChangeText={(v) => updateGuarantor(i, "fullName", v)}
                />

                <Text style={styles.inputLabel}>Phone Number</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0802 334 5566"
                  placeholderTextColor="#94A3B8"
                  keyboardType="phone-pad"
                  value={g.phone}
                  onChangeText={(v) => updateGuarantor(i, "phone", v)}
                />

                <Text style={styles.inputLabel}>Email Address</Text>
                <TextInput
                  style={styles.input}
                  placeholder="guarantor@example.com"
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={g.email}
                  onChangeText={(v) => updateGuarantor(i, "email", v)}
                />

                <Text style={styles.inputLabel}>Relationship</Text>
                <TouchableOpacity
                  style={styles.selectorTrigger}
                  onPress={() => setOptionPicker({
                    title: "Relationship to you",
                    options: GUARANTOR_RELATIONSHIPS,
                    value: g.relationship,
                    onSelect: (v) => updateGuarantor(i, "relationship", v),
                  })}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.selectorTriggerText, !g.relationship && styles.selectorPlaceholder]}>
                    {g.relationship || "Select relationship"}
                  </Text>
                  <ChevronDown size={16} color="#64748B" />
                </TouchableOpacity>
              </View>
            ))}

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                const msg = validateStep3();
                if (msg) setError(msg);
                else {
                  setError("");
                  setStep(4);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Review Agreement & Terms</Text>
              <ChevronRight size={18} color="#0A154F" />
            </TouchableOpacity>
          </>
        )}

        {/* ========================================================= */}
        {/* STEP 4: REVIEW & DIGITAL AGREEMENT */}
        {/* ========================================================= */}
        {step === 4 && (
          <>
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <View style={styles.iconCircle}>
                  <FileText size={18} color="#2E3192" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Application Review</Text>
                  <Text style={styles.cardSub}>Confirm all details before submission</Text>
                </View>
              </View>

              <View style={styles.reviewItem}>
                <Text style={styles.reviewItemLabel}>Vehicle:</Text>
                <Text style={styles.reviewItemVal}>{product.name}</Text>
              </View>
              <View style={styles.reviewItem}>
                <Text style={styles.reviewItemLabel}>Repayment Cadence:</Text>
                <Text style={styles.reviewItemVal}>₦{weekly.toLocaleString()} / week</Text>
              </View>
              <View style={styles.reviewItem}>
                <Text style={styles.reviewItemLabel}>Tenure Duration:</Text>
                <Text style={styles.reviewItemVal}>{tenure} Months</Text>
              </View>
              <View style={styles.reviewItem}>
                <Text style={styles.reviewItemLabel}>Repayment Bank:</Text>
                <Text style={styles.reviewItemVal}>{bankName} ({accountNumber})</Text>
              </View>
              <View style={styles.reviewItem}>
          <Text style={styles.reviewItemLabel}>Collection:</Text>
                <Text style={styles.reviewItemVal}>
                  "DandoEv Office, Plot 770 Festac Link Rd, Amuwo Odofin, Lagos (Free)"
                </Text>
              </View>
              <View style={[styles.reviewItem, { borderBottomWidth: 0 }]}>
                <Text style={styles.reviewItemLabel}>Rider Platform:</Text>
                <Text style={styles.reviewItemVal}>{employerName}</Text>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Digital Consent & Mandate</Text>
              <Text style={styles.bodyText}>
                I confirm that my personal identity, delivery platform information, and bank details are accurate. I authorize DandoEv to initiate scheduled weekly sweeps via NIBSS/direct debit upon bike release.
              </Text>

              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setAccepted(!accepted)}
                activeOpacity={0.8}
              >
                <View style={[styles.checkboxBox, accepted && styles.checkboxBoxChecked]}>
                  {accepted && <Check size={16} color="#FFFFFF" strokeWidth={3} />}
                </View>
                <Text style={[styles.bodyText, { marginTop: 0, flex: 1, fontWeight: "600" }]}>
                  I accept the DandoEv Commercial E-Bike BNPL Agreement (bnpl-v1)
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, (!accepted || busy) && styles.disabled]}
              onPress={() => void handleSubmit()}
              disabled={!accepted || busy}
              activeOpacity={0.85}
            >
              {busy ? (
                <ActivityIndicator color="#0A154F" />
              ) : (
                <>
                  <Text style={styles.primaryBtnText}>Submit BNPL Application</Text>
                  <CheckCircle2 size={18} color="#0A154F" />
                </>
              )}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>

      {/* ========================================================= */}
      {/* IN-APP DATE OF BIRTH PICKER MODAL */}
      {/* ========================================================= */}
      <Modal visible={showDobPicker || showJoinDatePicker} transparent animationType="slide" onRequestClose={() => { setShowDobPicker(false); setShowJoinDatePicker(false); }}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>{showJoinDatePicker ? "When did you join?" : "Select Date of Birth"}</Text>
                <Text style={styles.modalSub}>{showJoinDatePicker ? "Choose the date you started with this platform." : "Must be at least 18 years old to apply"}</Text>
              </View>
              <TouchableOpacity onPress={() => { setShowDobPicker(false); setShowJoinDatePicker(false); }} style={styles.modalCloseBtn}>
                <X size={20} color="#0A154F" />
              </TouchableOpacity>
            </View>

            {/* Live Age Indicator */}
            {!showJoinDatePicker && <View style={styles.ageIndicatorBox}>
              <Sparkles size={16} color="#047857" />
              <Text style={styles.ageIndicatorText}>
                {dobDay} {MONTHS[dobMonth]} {dobYear} • {calculateAge(dobYear, dobMonth, dobDay)} Years Old (Eligible)
              </Text>
            </View>}

            {/* Year Selector */}
            <Text style={styles.pickerSectionLabel}>Year</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalChips}>
              {Array.from({ length: showJoinDatePicker ? 60 : 50 }, (_, i) => (showJoinDatePicker ? new Date().getFullYear() : 2008) - i).map((yr) => (
                <TouchableOpacity
                  key={yr}
                  style={[styles.chipItem, dobYear === yr && styles.chipItemActive]}
                  onPress={() => setDobYear(yr)}
                >
                  <Text style={[styles.chipText, dobYear === yr && styles.chipTextActive]}>{yr}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {/* Month Selector */}
            <Text style={styles.pickerSectionLabel}>Month</Text>
            <View style={styles.monthsGrid}>
              {MONTHS.map((m, idx) => (
                <TouchableOpacity
                  key={m}
                  style={[styles.monthCell, dobMonth === idx && styles.monthCellActive]}
                  onPress={() => setDobMonth(idx)}
                >
                  <Text style={[styles.monthCellText, dobMonth === idx && styles.monthCellTextActive]}>
                    {m.slice(0, 3)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Day Selector */}
            <Text style={styles.pickerSectionLabel}>Day</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalChips}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <TouchableOpacity
                  key={d}
                  style={[styles.dayChip, dobDay === d && styles.dayChipActive]}
                  onPress={() => setDobDay(d)}
                >
                  <Text style={[styles.dayChipText, dobDay === d && styles.dayChipTextActive]}>{d}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <TouchableOpacity style={styles.primaryBtn} onPress={showJoinDatePicker ? handleConfirmJoinDate : handleConfirmDob}>
              <Text style={styles.primaryBtnText}>{showJoinDatePicker ? "Confirm start date" : "Confirm Date of Birth"}</Text>
              <Check size={18} color="#0A154F" strokeWidth={2.5} />
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showPlatformPicker} transparent animationType="fade" onRequestClose={() => setShowPlatformPicker(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { maxHeight: "75%" }]}>
            <View style={styles.modalHeader}><View><Text style={styles.modalTitle}>Select platform</Text><Text style={styles.modalSub}>Choose the platform where you earn.</Text></View><TouchableOpacity onPress={() => setShowPlatformPicker(false)} style={styles.modalCloseBtn}><X size={20} color="#0A154F" /></TouchableOpacity></View>
            <ScrollView>
              {GIG_PLATFORMS.map((platform) => <TouchableOpacity key={platform} style={styles.platformOption} onPress={() => { setEmployerName(platform); setShowPlatformPicker(false); }}><Text style={styles.platformOptionText}>{platform}</Text>{employerName === platform && <Check size={18} color="#167E83" />}</TouchableOpacity>)}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ========================================================= */}
      {/* IN-APP NIGERIAN STATE SELECTOR MODAL */}
      {/* ========================================================= */}
      <Modal visible={showStatePicker} transparent animationType="fade" onRequestClose={() => setShowStatePicker(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { maxHeight: "75%" }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select State</Text>
              <TouchableOpacity onPress={() => setShowStatePicker(false)} style={styles.modalCloseBtn}>
                <X size={20} color="#0A154F" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ marginTop: 10 }}>
              {NIGERIAN_STATES.map((st) => (
                <TouchableOpacity
                  key={st}
                  style={[styles.sheetItem, state === st && styles.sheetItemActive]}
                  onPress={() => {
                    setState(st);
                    setShowStatePicker(false);
                  }}
                >
                  <Text style={[styles.sheetItemText, state === st && styles.sheetItemTextActive]}>{st}</Text>
                  {state === st && <Check size={16} color="#2E3192" />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ========================================================= */}
      {/* IN-APP NIGERIAN BANK SELECTOR MODAL */}
      {/* ========================================================= */}
      <Modal visible={showBankPicker} transparent animationType="fade" onRequestClose={() => setShowBankPicker(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { maxHeight: "75%" }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Repayment Bank</Text>
              <TouchableOpacity onPress={() => setShowBankPicker(false)} style={styles.modalCloseBtn}>
                <X size={20} color="#0A154F" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ marginTop: 10 }}>
              {supportedBanks.map((b) => (
                <TouchableOpacity
                  key={b}
                  style={[styles.sheetItem, bankName === b && styles.sheetItemActive]}
                  onPress={() => {
                    setBankName(b);
                    setShowBankPicker(false);
                  }}
                >
                  <Text style={[styles.sheetItemText, bankName === b && styles.sheetItemTextActive]}>{b}</Text>
                  {bankName === b && <Check size={16} color="#2E3192" />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Generic dropdown (Gender, Employment Status, Guarantor Relationship) */}
      <Modal visible={optionPicker !== null} transparent animationType="fade" onRequestClose={() => setOptionPicker(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { maxHeight: "75%" }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{optionPicker?.title}</Text>
              <TouchableOpacity onPress={() => setOptionPicker(null)} style={styles.modalCloseBtn}>
                <X size={20} color="#0A154F" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ marginTop: 10 }}>
              {optionPicker?.options.map((opt) => {
                const selected = optionPicker.value === opt;
                return (
                  <TouchableOpacity
                    key={opt}
                    style={[styles.sheetItem, selected && styles.sheetItemActive]}
                    onPress={() => {
                      optionPicker.onSelect(opt);
                      setOptionPicker(null);
                    }}
                  >
                    <Text style={[styles.sheetItemText, selected && styles.sheetItemTextActive]}>{opt}</Text>
                    {selected && <Check size={16} color="#2E3192" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F2F7FA" },
  topNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
  },
  navBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 18 },
  navCloseBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 18 },
  navTitle: { color: "#0A154F", fontSize: 16, fontWeight: "900", fontFamily: "PlusJakartaSans_800ExtraBold" },
  navSub: { color: "#64748B", fontSize: 13, fontWeight: "600", marginTop: 1 },

  scrollContent: { padding: 20, paddingBottom: 80 },
  progressHeading: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  progressEyebrow: { color: "#167E83", fontSize: 13, fontWeight: "800", letterSpacing: 1.4 },
  progressCount: { color: "#466176", fontSize: 15, fontWeight: "700" },
  progressTitle: { color: "#0A154F", fontSize: 23, lineHeight: 30, fontFamily: "PlusJakartaSans_800ExtraBold", marginBottom: 16 },
  progressLabels: { flexDirection: "row", marginTop: -5, marginBottom: 24 },
  progressLabel: { flex: 1, textAlign: "center", color: "#70859A", fontSize: 12, fontWeight: "600" },
  progressLabelActive: { color: "#0A154F", fontWeight: "800" },

  // Product Mini Header Card
  productHeaderCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 22,
    padding: 20,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  productHeaderLeft: { flex: 1 },
  zeroDepositBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#ECFDF5",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: "flex-start",
    marginBottom: 6,
  },
  zeroDepositText: { color: "#047857", fontSize: 12, fontWeight: "800" },
  productName: { color: "#0A154F", fontSize: 19, fontFamily: "PlusJakartaSans_800ExtraBold", marginBottom: 4 },
  productWeekly: { color: "#167E83", fontSize: 17, fontWeight: "800" },
  productWeeklySub: { color: "#64748B", fontSize: 14, fontWeight: "600" },
  productHeaderRight: { alignItems: "flex-end" },
  verifiedFleetPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#EEF2FF",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  verifiedFleetText: { color: "#2E3192", fontSize: 13, fontWeight: "700" },

  // Mobile In-App Progress Segment Row
  progressRow: { flexDirection: "row", gap: 8, marginBottom: 12 },
  progressSegment: {
    flex: 1,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
  },
  progressSegmentActive: { backgroundColor: "#0A154F" },
  progressSegmentDone: { backgroundColor: "#32CBAA" },
  progressSegmentText: { color: "#64748B", fontSize: 14, fontWeight: "800" },
  progressSegmentTextActive: { color: "#FFFFFF" },
  progressSegmentTextDone: { color: "#FFFFFF" },

  // Cards
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 22,
    padding: 20,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 2,
  },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 18 },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#EEF2FF",
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: { color: "#0A154F", fontSize: 18, fontFamily: "PlusJakartaSans_700Bold" },
  cardSub: { color: "#64748B", fontSize: 15, lineHeight: 19, marginTop: 2 },
  bodyText: { color: "#475569", fontSize: 16, lineHeight: 22, marginBottom: 12 },

  // Inputs & Selectors
  inputLabel: { color: "#0A154F", fontSize: 16, fontWeight: "700", marginTop: 14, marginBottom: 7 },
  helperText: { color: "#64748B", fontSize: 14, marginBottom: 8, lineHeight: 18 },
  dashboardUploadCard: { marginTop: 18, paddingTop: 14, borderTopWidth: 1, borderTopColor: "#E6EEF2" },
  uploadButton: { minHeight: 54, borderWidth: 1.5, borderColor: "#52CDB5", borderStyle: "dashed", borderRadius: 14, backgroundColor: "#F0FCF8", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, paddingHorizontal: 12 },
  uploadButtonText: { color: "#0A154F", fontSize: 16, fontWeight: "700", flexShrink: 1 },
  uploadSuccess: { color: "#087F67", fontSize: 14, fontWeight: "700", marginTop: 8 },
  officeNotice: { flexDirection: "row", alignItems: "flex-start", gap: 10, backgroundColor: "#ECFBF7", borderRadius: 14, padding: 14 },
  officeNoticeText: { flex: 1, color: "#145C62", fontSize: 15, lineHeight: 21, fontWeight: "600" },
  verifyAccountButton: { marginTop: 10, minHeight: 46, borderRadius: 12, backgroundColor: "#DDF7EF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  verifyAccountText: { color: "#0A154F", fontSize: 16, fontWeight: "800" },
  platformOption: { minHeight: 52, borderBottomWidth: 1, borderBottomColor: "#E6EEF2", flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  platformOptionText: { color: "#0A154F", fontSize: 17, fontWeight: "700" },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
    color: "#0A154F",
    backgroundColor: "#FFFFFF",
    fontSize: 16,
    fontWeight: "500",
  },
  rowTwoCol: { flexDirection: "row", gap: 12, flexWrap: "wrap" },

  selectorTrigger: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: "#F8FAFC",
  },
  selectorTriggerLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  selectorTriggerText: { color: "#0A154F", fontSize: 15, fontWeight: "600" },
  selectorPlaceholder: { color: "#94A3B8", fontWeight: "400" },

  // Choice Buttons
  choiceRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  choiceBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  choiceBtnActive: { backgroundColor: "#EEF2FF", borderColor: "#2E3192" },
  choiceBtnText: { color: "#64748B", fontSize: 14, fontWeight: "700" },
  choiceBtnTextActive: { color: "#2E3192" },

  // Employment List
  employmentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    padding: 11,
    backgroundColor: "#F8FAFC",
  },
  employmentRowActive: { borderColor: "#2E3192", backgroundColor: "#EEF2FF" },
  employmentRowLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  employmentRowText: { color: "#0A154F", fontSize: 14, fontWeight: "700" },
  employmentRowTextActive: { color: "#2E3192" },
  optBadge: { backgroundColor: "#FEF3C7", paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, marginTop: 2, alignSelf: "flex-start" },
  optBadgeText: { color: "#92400E", fontSize: 11, fontWeight: "700" },
  radioDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: "#CBD5E1",
    alignItems: "center",
    justifyContent: "center",
  },
  radioDotActive: { borderColor: "#2E3192" },
  radioDotInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#2E3192" },

  // Platform Grid
  platformGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  platformChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 100,
    paddingHorizontal: 11,
    paddingVertical: 7,
    backgroundColor: "#FFFFFF",
  },
  platformChipActive: { backgroundColor: "#0A154F", borderColor: "#0A154F" },
  platformChipText: { color: "#0A154F", fontSize: 13, fontWeight: "600" },
  platformChipTextActive: { color: "#FFFFFF", fontWeight: "700" },

  // Dashboard Upload Dropzone
  dashboardSection: { marginTop: 14, borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 12 },
  uploadDropzone: {
    borderWidth: 1.5,
    borderColor: "#CBD5E1",
    borderStyle: "dashed",
    borderRadius: 14,
    padding: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F8FAFC",
    marginTop: 4,
  },
  uploadCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#EEF2FF",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  uploadTitle: { color: "#0A154F", fontSize: 14, fontWeight: "700", textAlign: "center" },
  uploadSub: { color: "#64748B", fontSize: 12, marginTop: 2, textAlign: "center" },

  uploadedCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: "#A7F3D0",
    borderRadius: 12,
    padding: 10,
    backgroundColor: "#ECFDF5",
    marginTop: 6,
  },
  uploadedLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  uploadedThumb: { width: 40, height: 40, borderRadius: 8 },
  uploadedFileName: { color: "#0A154F", fontSize: 14, fontWeight: "700" },
  uploadedBadgeRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 },
  uploadedBadgeText: { color: "#047857", fontSize: 12, fontWeight: "600" },
  uploadedActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  replaceBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: "#FFFFFF",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#CBD5E1",
  },
  replaceBtnText: { color: "#0A154F", fontSize: 12, fontWeight: "700" },
  removeBtn: { padding: 4 },

  // Delivery
  deliveryRow: { flexDirection: "row", gap: 6, marginTop: 4 },
  deliveryCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    padding: 8,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  deliveryCardActive: { backgroundColor: "#EEF2FF", borderColor: "#2E3192" },
  deliveryCardTitle: { color: "#64748B", fontSize: 12, fontWeight: "700", textAlign: "center" },
  deliveryCardTitleActive: { color: "#2E3192", fontWeight: "800" },
  deliveryCardPrice: { color: "#94A3B8", fontSize: 11, marginTop: 2, textAlign: "center" },
  deliveryCardPriceActive: { color: "#047857", fontWeight: "700" },

  // Verification Notice
  verifiedNoticeBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#ECFDF5",
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#A7F3D0",
  },
  verifiedNoticeTitle: { color: "#065F46", fontSize: 14, fontWeight: "800" },
  verifiedNoticeSub: { color: "#047857", fontSize: 12, lineHeight: 14, marginTop: 1 },

  // Repayment Summary
  repaymentSummaryBox: { backgroundColor: "#F8FAFC", borderRadius: 12, padding: 12, marginTop: 14, gap: 6 },
  repaymentSummaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  repaymentSummaryLabel: { color: "#64748B", fontSize: 14 },
  repaymentSummaryVal: { color: "#0A154F", fontSize: 14, fontWeight: "800" },

  // Review Items
  reviewItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  reviewItemLabel: { color: "#64748B", fontSize: 14 },
  reviewItemVal: { color: "#0A154F", fontSize: 14, fontWeight: "700" },

  // Checkbox
  checkboxRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14 },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: "#CBD5E1",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxBoxChecked: { backgroundColor: "#0A154F", borderColor: "#0A154F" },

  // Primary & Secondary Buttons
  primaryBtn: {
    backgroundColor: "#52E0C1",
    borderRadius: 14,
    padding: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 12,
    marginBottom: 8,
  },
  primaryBtnText: { color: "#0A154F", fontWeight: "800", fontSize: 16 },
  secondaryBtn: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    marginBottom: 20,
  },
  secondaryBtnText: { color: "#64748B", fontWeight: "700", fontSize: 15 },
  disabled: { opacity: 0.5 },

  // Error Card
  errorCard: {
    backgroundColor: "#FEF2F2",
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#FECDD3",
  },
  errorHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 },
  errorTitle: { color: "#991B1B", fontWeight: "800", fontSize: 14 },
  errorBody: { color: "#B91C1C", fontSize: 13, lineHeight: 16 },
  errorDismissBtn: { alignSelf: "flex-end", marginTop: 4 },
  errorDismissText: { color: "#991B1B", fontWeight: "700", fontSize: 12 },

  // Success Screen
  successCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 22,
    alignItems: "center",
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  successIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#ECFDF5",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  successEyebrow: { color: "#10B981", fontSize: 13, fontWeight: "800", letterSpacing: 1, marginBottom: 4 },
  successTitle: { color: "#0A154F", fontSize: 20, fontWeight: "900", textAlign: "center", marginBottom: 6 },
  successSub: { color: "#64748B", fontSize: 14, lineHeight: 18, textAlign: "center", marginBottom: 14 },
  refPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F1F5F9",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  refPillLabel: { color: "#64748B", fontSize: 12, fontWeight: "700" },
  refPillVal: { color: "#0A154F", fontSize: 14, fontWeight: "800" },

  // Guarantors
  guarantorItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  guarantorAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#EEF2FF",
    alignItems: "center",
    justifyContent: "center",
  },
  guarantorInitial: { color: "#2E3192", fontWeight: "800", fontSize: 15 },
  guarantorName: { color: "#0A154F", fontSize: 14, fontWeight: "700" },
  guarantorSub: { color: "#64748B", fontSize: 13, marginTop: 1 },
  invitedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  invitedBadgeText: { color: "#92400E", fontSize: 12, fontWeight: "700" },
  shareInviteButton: { flexDirection: "row", alignItems: "center", gap: 4, marginLeft: 8, paddingVertical: 7, paddingHorizontal: 8, borderRadius: 8, backgroundColor: "#EEF2FF" },
  shareInviteText: { color: "#2E3192", fontSize: 11, fontWeight: "800" },

  // Timeline
  timelineList: { marginTop: 4 },
  timelineItem: {
    flexDirection: "row",
    gap: 12,
    paddingLeft: 4,
    paddingBottom: 14,
    borderLeftWidth: 2,
    borderLeftColor: "#E2E8F0",
    marginLeft: 10,
  },
  timelineDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: -12,
  },
  timelineDotDone: { backgroundColor: "#10B981" },
  timelineDotActive: { backgroundColor: "#2E3192" },
  timelineNum: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  timelineBody: { flex: 1, marginTop: -2 },
  timelineTitle: { color: "#0A154F", fontSize: 14, fontWeight: "800" },
  timelineSub: { color: "#64748B", fontSize: 13, lineHeight: 15, marginTop: 1 },

  // Modals
  modalOverlay: { flex: 1, backgroundColor: "rgba(10, 21, 79, 0.6)", justifyContent: "flex-end" },
  modalSheet: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, maxHeight: "85%" },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  modalTitle: { color: "#0A154F", fontSize: 17, fontWeight: "800" },
  modalSub: { color: "#64748B", fontSize: 13, marginTop: 1 },
  modalCloseBtn: { padding: 4 },
  ageIndicatorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#ECFDF5",
    padding: 9,
    borderRadius: 8,
    marginBottom: 10,
  },
  ageIndicatorText: { color: "#047857", fontSize: 13, fontWeight: "700" },
  pickerSectionLabel: { color: "#0A154F", fontSize: 13, fontWeight: "800", marginTop: 8, marginBottom: 5 },
  horizontalChips: { flexDirection: "row", marginBottom: 4 },
  chipItem: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8, backgroundColor: "#F1F5F9", marginRight: 6 },
  chipItemActive: { backgroundColor: "#0A154F" },
  chipText: { color: "#475569", fontSize: 13, fontWeight: "700" },
  chipTextActive: { color: "#FFFFFF" },
  monthsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginBottom: 4 },
  monthCell: { width: "23%", paddingVertical: 7, borderRadius: 8, backgroundColor: "#F1F5F9", alignItems: "center" },
  monthCellActive: { backgroundColor: "#0A154F" },
  monthCellText: { color: "#475569", fontSize: 13, fontWeight: "700" },
  monthCellTextActive: { color: "#FFFFFF" },
  dayChip: { width: 34, height: 34, borderRadius: 17, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center", marginRight: 5 },
  dayChipActive: { backgroundColor: "#0A154F" },
  dayChipText: { color: "#475569", fontSize: 13, fontWeight: "700" },
  dayChipTextActive: { color: "#FFFFFF" },

  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  sheetItemActive: { backgroundColor: "#F8FAFC" },
  sheetItemText: { color: "#0A154F", fontSize: 15, fontWeight: "600" },
  sheetItemTextActive: { color: "#2E3192", fontWeight: "800" },
});
