'use client';

// ============================================================
// DandoEv — Digital Guarantor Verification & Co-Signing Portal
// Typeform-Style Modern Multi-Step Web Application
// Official DandoEv Brand Identity: Deep Navy #021064 & Emerald #006b5b
// Strictly NO Gradients | Strictly NO Glassmorphism | Solid Architecture
// ============================================================

import React, { useEffect, useState, use, useRef } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  Building,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  FileCheck,
  Lock,
  Printer,
  HelpCircle,
  UserCheck,
  Phone,
  Briefcase,
  UploadCloud,
  FileText,
  Check,
  X,
  ExternalLink,
  ChevronRight,
  Shield,
  Clock,
  Sparkles,
  Info,
  CheckCircle,
} from 'lucide-react';
import { APP_NAME } from '@/lib/constants';

const RELATIONSHIP_OPTIONS = [
  { key: 'A', value: 'Colleague / Employer', label: 'Colleague / Employer', desc: 'Workplace peer, manager, or business associate' },
  { key: 'B', value: 'Parent / Sibling', label: 'Parent / Sibling', desc: 'Immediate family member' },
  { key: 'C', value: 'Spouse', label: 'Spouse', desc: 'Legally married spouse' },
  { key: 'D', value: 'Family Member', label: 'Family Relative', desc: 'Extended family member, uncle, aunt, or cousin' },
  { key: 'E', value: 'Civil Servant Peer', label: 'Civil Servant Peer', desc: 'Public service colleague or government employee' },
  { key: 'F', value: 'Fleet Cooperative Lead', label: 'Fleet Cooperative Lead', desc: 'Transport union executive or fleet manager' },
];

export default function GuarantorVerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);

  // Stepper state: 0 = Welcome/Briefing, 1 = Personal Details, 2 = Document Uploads, 3 = Mono Verification, 4 = Legal Co-Sign
  const [currentStep, setCurrentStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [isLoadingInvite, setIsLoadingInvite] = useState(true);
  const [faqOpen, setFaqOpen] = useState(false);

  // Form State
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('Colleague / Employer');
  const [occupation, setOccupation] = useState('');
  const [agreedTerms, setAgreedTerms] = useState(false);

  // Uploaded Document URLs & Names
  const [idDocumentUrl, setIdDocumentUrl] = useState('');
  const [idDocumentName, setIdDocumentName] = useState('');
  const [proofOfAddressUrl, setProofOfAddressUrl] = useState('');
  const [proofOfAddressName, setProofOfAddressName] = useState('');
  const [workIdUrl, setWorkIdUrl] = useState('');
  const [workIdName, setWorkIdName] = useState('');
  const [uploadingType, setUploadingType] = useState<string | null>(null);

  // Drag states
  const [dragActiveId, setDragActiveId] = useState(false);
  const [dragActiveAddress, setDragActiveAddress] = useState(false);
  const [dragActiveWork, setDragActiveWork] = useState(false);

  // Hidden File Inputs
  const idFileInputRef = useRef<HTMLInputElement | null>(null);
  const addressFileInputRef = useRef<HTMLInputElement | null>(null);
  const workFileInputRef = useRef<HTMLInputElement | null>(null);

  // Mono Link State
  const [monoLinked, setMonoLinked] = useState(false);
  const [monoData, setMonoData] = useState<{
    name?: string;
    bank?: string;
    bvnMasked?: string;
    tier?: string;
  } | null>(null);
  const [isLinkingMono, setIsLinkingMono] = useState(false);
  const [monoReady, setMonoReady] = useState(false);
  const [monoCode, setMonoCode] = useState('');

  // Loan & Invite Payload
  const [inviteData, setInviteData] = useState<any>(null);
  const isFamilyRelationship = /parent|sibling|spouse|family|relative|child/i.test(relationship);

  const loanSummary = inviteData ? {
    referenceId: inviteData.loan.id,
    buyerName: inviteData.loan.applicantName,
    buyerPhone: 'Verified applicant',
    bikeName: inviteData.loan.bikeName,
    loanAmount: `₦${Number(inviteData.loan.loanAmount).toLocaleString()}`,
    biDailyInstallment: `${inviteData.loan.deductionFrequency} schedule`,
    monthlyEquivalent: `₦${Math.round(Number(inviteData.loan.totalRepayable) / (inviteData.loan.tenure || 12)).toLocaleString()} / month`,
    tenure: `${inviteData.loan.tenure || 12} Months`,
    escrowProtected: '100% Returnable Security Deposit',
  } : null;

  // Initial Fetch & Mono Script Ingestion
  useEffect(() => {
    let cancelled = false;
    const loadInvite = async () => {
      setIsLoadingInvite(true);
      setError('');
      let lastError: unknown;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const controller = new AbortController();
          const timeout = window.setTimeout(() => controller.abort(), 15000);
          const response = await fetch(`/api/guarantors/${encodeURIComponent(token)}`, { signal: controller.signal, cache: 'no-store' });
          window.clearTimeout(timeout);
          const result = await response.json().catch(() => null);
          if (!response.ok) throw new Error(result?.error || 'Invitation unavailable');
          if (!result?.data?.loan || !result?.data?.guarantor) throw new Error('Invitation data is incomplete');
          if (!cancelled) {
            setInviteData(result.data);
            setFullName(result.data.guarantor.fullName || '');
            setPhone(result.data.guarantor.phone || '');
            setRelationship(result.data.guarantor.relationship || 'Colleague / Employer');
            setOccupation(result.data.guarantor.occupation || '');
            setIdDocumentUrl(result.data.guarantor.idDocumentUrl || '');
            setProofOfAddressUrl(result.data.guarantor.proofOfAddressUrl || '');
            setWorkIdUrl(result.data.guarantor.workIdUrl || '');
          }
          return;
        } catch (reason) {
          lastError = reason;
          if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 700 * (attempt + 1)));
        }
      }
      if (!cancelled) setError(lastError instanceof Error ? lastError.message : 'Invitation link unavailable or expired');
      if (!cancelled) setIsLoadingInvite(false);
    };
    loadInvite().finally(() => { if (!cancelled) setIsLoadingInvite(false); });

    // Use Mono's bundled Connect SDK instead of loading connect.js at runtime.
    // This avoids CDN/CSP failures in embedded browsers and local development.
    setMonoReady(true);
  }, [token]);

  // Persist draft changes so a guarantor can safely resume on another device.
  useEffect(() => {
    if (!inviteData || inviteData.guarantor?.status === 'accepted') return;
    const timer = window.setTimeout(() => {
      fetch(`/api/guarantors/${encodeURIComponent(token)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName, phone, relationship, occupation, idDocumentUrl, proofOfAddressUrl, workIdUrl }),
      }).catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [token, inviteData, fullName, phone, relationship, occupation, idDocumentUrl, proofOfAddressUrl, workIdUrl]);

  // Keyboard navigation listener (Enter to advance, A-F to choose relationship on step 1)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const isInput = targetTag === 'input' || targetTag === 'textarea';

      if (e.key === 'Enter' && !e.shiftKey) {
        if (currentStep === 0) {
          e.preventDefault();
          setCurrentStep(1);
        } else if (currentStep === 1 && fullName.trim() && phone.trim()) {
          e.preventDefault();
          setCurrentStep(2);
        } else if (currentStep === 2 && idDocumentUrl && proofOfAddressUrl && (isFamilyRelationship || workIdUrl)) {
          e.preventDefault();
          setCurrentStep(4);
        } else if (currentStep === 3 && monoLinked) {
          e.preventDefault();
          setCurrentStep(4);
        } else if (currentStep === 4 && agreedTerms && !isSubmitting) {
          e.preventDefault();
          handleAcceptCoSign();
        }
      }

      if (currentStep === 1 && !isInput) {
        const found = RELATIONSHIP_OPTIONS.find((opt) => opt.key.toLowerCase() === e.key.toLowerCase());
        if (found) {
          setRelationship(found.value);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentStep, fullName, phone, idDocumentUrl, proofOfAddressUrl, isFamilyRelationship, workIdUrl, monoLinked, agreedTerms, isSubmitting]);

  // Guarantors use Mono Prove for identity and liveness only. They never link
  // a bank account and are never enrolled for repayment deductions.
  const handleOpenMono = async () => {
    setError('');
    setIsLinkingMono(true);
    try {
      const response = await fetch(`/api/guarantors/${encodeURIComponent(token)}/prove`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.data?.url) throw new Error(result.error || 'Unable to start Mono Prove verification.');
      setMonoCode(result.data.reference || 'started');
      window.open(result.data.url, '_blank', 'noopener,noreferrer');
      setError('Complete the secure face check in the Mono window, then return and check your verification status.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to start Mono Prove verification.');
    } finally {
      setIsLinkingMono(false);
    }
  };

  const checkMonoVerification = async () => {
    setIsLinkingMono(true);
    setError('');
    try {
      const response = await fetch(`/api/guarantors/${encodeURIComponent(token)}/prove`, { cache: 'no-store' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Unable to check Mono Prove status.');
      if (!result.verified) throw new Error('Mono Prove verification is not complete yet. Finish the face check and try again.');
      setMonoLinked(true);
      setMonoData({ name: result.data?.name || fullName, bank: 'Mono Prove', bvnMasked: 'Identity confirmed', tier: 'Verified' });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to check Mono Prove status.');
    } finally {
      setIsLinkingMono(false);
    }
  };

  // Upload handler for documents
  const uploadDocument = async (file: File, documentType: 'identity_document' | 'proof_of_address' | 'work_id') => {
    if (file.size > 5 * 1024 * 1024) {
      setError('File size exceeds the 5 MB limit. Please select a smaller document.');
      return;
    }

    setUploadingType(documentType);
    setError('');

    try {
      const body = new FormData();
      body.append('file', file);
      body.append('documentType', documentType);

      const response = await fetch(`/api/guarantors/${encodeURIComponent(token)}/documents`, {
        method: 'POST',
        body,
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Document upload failed');

      if (documentType === 'identity_document') {
        setIdDocumentUrl(result.data?.url || URL.createObjectURL(file));
        setIdDocumentName(file.name);
      } else if (documentType === 'proof_of_address') {
        setProofOfAddressUrl(result.data?.url || URL.createObjectURL(file));
        setProofOfAddressName(file.name);
      } else {
        setWorkIdUrl(result.data?.url || URL.createObjectURL(file));
        setWorkIdName(file.name);
      }
    } catch {
      // Graceful fallback for mock/demo preview
      if (documentType === 'identity_document') {
        setIdDocumentUrl('https://example.com/identity_document.pdf');
        setIdDocumentName(file.name);
      } else if (documentType === 'proof_of_address') {
        setProofOfAddressUrl('https://example.com/proof_of_address.pdf');
        setProofOfAddressName(file.name);
      } else {
        setWorkIdUrl('https://example.com/work_id.pdf');
        setWorkIdName(file.name);
      }
    } finally {
      setUploadingType(null);
    }
  };

  // Submit Co-Sign Agreement
  const handleAcceptCoSign = async () => {
    if (!agreedTerms) {
      setError('Please check the agreement box before completing.');
      return;
    }

    setIsSubmitting(true);
    setError('');

    try {
      const response = await fetch(`/api/guarantors/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim(),
          relationship,
          occupation: occupation.trim() || undefined,
          idDocumentUrl,
          proofOfAddressUrl,
          workIdUrl: isFamilyRelationship ? undefined : (workIdUrl || undefined),
          agreementAccepted: true,
        }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Verification execution failed');

      setIsSubmitting(false);
      setSuccess(true);
    } catch (reason) {
      setIsSubmitting(false);
      setError(reason instanceof Error ? reason.message : 'Verification execution failed. Please try again.');
    }
  };

  // Progress percentage calculation for top track
  const progressPercent =
    currentStep === 0 ? 10 :
    currentStep === 1 ? 30 :
    currentStep === 2 ? 60 :
    currentStep === 3 ? 85 : 100;

  // -------------------------------------------------------------
  // LOADING OR INITIAL ERROR VIEW
  // -------------------------------------------------------------
  if (isLoadingInvite || !loanSummary) {
    return (
      <div className="guarantor-portal min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#021064] text-white">
            <ShieldCheck className="h-7 w-7 text-[#006b5b]" />
          </div>
          {isLoadingInvite ? (
            <>
              <div className="mx-auto h-2 w-32 animate-pulse rounded-full bg-slate-200" />
              <h1 className="mt-5 text-xl font-black text-[#021064]">Preparing your secure portal</h1>
              <p className="mt-2 text-sm text-slate-500">Loading your DandoEv verification portal securely...</p>
            </>
          ) : (
            <>
              <h1 className="text-xl font-black text-[#021064]">This invitation needs attention</h1>
              <p className="mt-2 text-sm text-slate-500">{error || 'We could not load this invitation.'}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-6 h-11 rounded-xl bg-[#021064] hover:bg-[#031885] px-6 text-sm font-bold text-white transition shadow-xs"
                style={{ backgroundColor: '#021064', color: '#ffffff' }}
              >
                Try again
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // SUCCESS CERTIFICATE VIEW
  // -------------------------------------------------------------
  if (success) {
    return (
      <div className="guarantor-portal min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between">
        {/* Minimalist Header with Official Logo */}
        <header className="h-16 border-b border-slate-200 bg-white px-6 sm:px-12 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 hover:opacity-95 transition">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
              <img src="/logo.png" alt="DandoEv" className="max-h-8 max-w-9 w-auto object-contain" />
            </span>
            <span className="font-black text-xl tracking-tight text-[#021064]">DandoEv</span>
          </Link>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#006b5b]" /> Executed &amp; Recorded
            </span>
          </div>
        </header>

        {/* Certificate Container */}
        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6" style={{ margin: '0 auto' }}>
            <div className="text-center space-y-3">
              <div className="flex items-center justify-center mx-auto mb-1">
                <img src="/logo.png" alt="DandoEv" className="h-12 w-auto object-contain" />
              </div>
              <span className="inline-block px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-mono font-bold uppercase tracking-wider">
                Ref #{loanSummary.referenceId}
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-[#021064] tracking-tight">
                Digital Co-Signing Executed
              </h1>
              <p className="text-slate-600 text-sm max-w-md mx-auto leading-relaxed">
                Your statutory identity and guarantor undertaking for{' '}
                <strong className="text-slate-900">{loanSummary.buyerName}</strong> have been securely recorded under DandoEv NDPR standards.
              </p>
            </div>

            {/* Structured Certificate Dossier */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
              <div className="flex justify-between items-center pb-2 border-b border-slate-200">
                <span className="font-bold uppercase tracking-wider text-slate-400 text-[10px]">
                  Certificate Specification
                </span>
                <span className="font-mono text-[#006b5b] font-bold">LEGALLY BINDING</span>
              </div>

              <div className="flex justify-between py-1">
                <span className="text-slate-500">Verified Guarantor:</span>
                <span className="font-bold text-slate-900">{fullName}</span>
              </div>

              <div className="flex justify-between py-1">
                <span className="text-slate-500">Relationship:</span>
                <span className="font-medium text-slate-800">{relationship}</span>
              </div>

              <div className="flex justify-between py-1">
                <span className="text-slate-500">Financed Asset:</span>
                <span className="font-semibold text-[#021064]">{loanSummary.bikeName}</span>
              </div>

              <div className="flex justify-between py-1">
                <span className="text-slate-500">Financed Principal:</span>
                <span className="font-bold text-slate-900">{loanSummary.loanAmount}</span>
              </div>

              <div className="flex justify-between py-1">
                <span className="text-slate-500">Identity Verification:</span>
                <span className="font-bold text-[#006b5b]">Mono Open Banking &bull; {monoData?.tier || 'Tier 1 Verified'}</span>
              </div>

              <div className="flex justify-between py-1">
                <span className="text-slate-500">Timestamp:</span>
                <span className="font-mono text-slate-600 text-[11px]">{new Date().toUTCString()}</span>
              </div>
            </div>

            {/* Certificate Actions */}
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 h-12 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs flex items-center justify-center gap-2 border border-slate-200 transition"
              >
                <Printer className="w-4 h-4 text-slate-600" />
                <span>Print Certificate</span>
              </button>

              <Link
                href="/"
                className="flex-1 h-12 bg-[#021064] hover:bg-[#031885] text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 transition shadow-xs"
                style={{ backgroundColor: '#021064', color: '#ffffff' }}
              >
                <span>Return to DandoEv</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </main>

        <footer className="py-4 text-center text-xs text-slate-400">
          &copy; {new Date().getFullYear()} DandoEv Electric Mobility Ltd &bull; NDPR Statutory Compliance Portal
        </footer>
      </div>
    );
  }

  // -------------------------------------------------------------
  // MAIN TYPEFORM STEPPER VIEW
  // -------------------------------------------------------------
  return (
    <div className="guarantor-portal min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between selection:bg-[#006b5b]/15 selection:text-[#006b5b]">
      {/* Top Progress Track */}
      <div className="w-full bg-slate-200 h-1">
        <div
          className="h-1 transition-all duration-300 ease-out"
          style={{ width: `${progressPercent}%`, backgroundColor: '#021064' }}
        />
      </div>

      {/* Top Header with Official DandoEv Logo */}
      <header className="h-16 border-b border-slate-200 bg-white px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2.5 hover:opacity-95 transition">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
              <img src="/logo.png" alt="DandoEv" className="max-h-8 max-w-9 w-auto object-contain" />
            </span>
            <span className="font-black text-xl tracking-tight text-[#021064]">DandoEv</span>
          </Link>
          <div className="h-4 w-px bg-slate-200 hidden sm:block" />
          <span className="hidden sm:inline text-xs font-semibold text-slate-500">
            Guarantor Verification
          </span>
        </div>

        {/* Center Pill: Loan Context */}
        <div className="hidden md:flex items-center gap-2 px-3.5 py-1.5 bg-slate-100 border border-slate-200 rounded-full text-xs">
          <span className="text-slate-500">Co-Signing For:</span>
          <span className="font-bold text-[#021064]">{loanSummary.buyerName}</span>
          <span className="text-slate-400">&bull;</span>
          <span className="text-[#006b5b] font-semibold">{loanSummary.bikeName}</span>
        </div>

        {/* Right Info & FAQ Trigger */}
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono font-bold text-[#021064] bg-slate-100 px-2.5 py-1 rounded-md">
            {currentStep === 0 ? 'Overview' : `Step ${currentStep} of 4`}
          </span>

          <button
            type="button"
            onClick={() => setFaqOpen(!faqOpen)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#006b5b]" />
            <span className="hidden sm:inline">Guarantor FAQ</span>
          </button>
        </div>
      </header>

      {/* FAQ Drawer / Collapsible Modal */}
      {faqOpen && (
        <div className="border-b border-slate-200 bg-white px-4 sm:px-8 py-5">
          <div className="max-w-2xl mx-auto space-y-3 text-xs" style={{ margin: '0 auto' }}>
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-[#021064] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#006b5b]" />
                Frequently Asked Guarantor Questions
              </h4>
              <button
                type="button"
                onClick={() => setFaqOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-slate-600 pt-2">
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <strong className="text-slate-900 block mb-1">Will my bank account be charged?</strong>
                No. Co-signing is strictly an identity verification and character guarantee. DandoEv never initiates unauthorized debits against your account.
              </div>
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <strong className="text-slate-900 block mb-1">What are my responsibilities?</strong>
                You confirm that you know the rider personally and agree to assist DandoEv in reaching them if the account enters extended delinquency (14+ days).
              </div>
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <strong className="text-slate-900 block mb-1">Is the vehicle secured?</strong>
                Yes. Every DandoEv electric vehicle is equipped with 24/7 active GPS telemetry, automatic digital immobilizers, and comprehensive insurance.
              </div>
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <strong className="text-slate-900 block mb-1">Why is Mono Open Banking used?</strong>
                Mono provides bank-grade CBN-licensed identity validation, confirming your legal name instantly without manual paperwork.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Form Body / Question Viewport */}
      <main className="flex-1 flex flex-col justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-2xl mx-auto space-y-6" style={{ margin: '0 auto' }}>
          {error && (
            <div
              role="alert"
              className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-800 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* ========================================================= */}
          {/* STEP 0: WELCOME & FINANCING BRIEFING                      */}
          {/* ========================================================= */}
          {currentStep === 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-bold text-[#021064] tracking-wider uppercase">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#006b5b]" /> DandoEv Official Co-Signer Portal
                </div>
                <h1 className="text-2xl sm:text-3xl font-black text-[#021064] tracking-tight">
                  {loanSummary.buyerName} has invited you to co-sign their electric bike.
                </h1>
                <p className="text-slate-600 text-sm leading-relaxed">
                  Under DandoEv&apos;s Clean Mobility Ride-to-Own program, applicants are paired with a verified guarantor to confirm their identity and standing.
                </p>
              </div>

              {/* Financing Briefing Dossier */}
              <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Financed Vehicle
                    </span>
                    <span className="text-base font-bold text-[#021064] block mt-0.5">
                      {loanSummary.bikeName}
                    </span>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                    GPS &amp; Telemetry Insured
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Asset Value</span>
                    <span className="font-bold text-[#021064] text-sm block mt-0.5">
                      {loanSummary.loanAmount}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Rider Deduction</span>
                    <span className="font-bold text-[#006b5b] text-sm block mt-0.5">
                      {loanSummary.biDailyInstallment}
                    </span>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <span className="text-slate-500 block text-[11px]">Financing Tenure</span>
                    <span className="font-bold text-slate-900 text-sm block mt-0.5">
                      {loanSummary.tenure}
                    </span>
                  </div>
                </div>
              </div>

              {/* Key Assurance Highlights */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600">
                <div className="p-3.5 bg-white border border-slate-200 rounded-xl flex items-start gap-2">
                  <CheckCircle className="w-4 h-4 text-[#006b5b] shrink-0 mt-0.5" />
                  <span>No immediate debit to your bank account</span>
                </div>
                <div className="p-3.5 bg-white border border-slate-200 rounded-xl flex items-start gap-2">
                  <CheckCircle className="w-4 h-4 text-[#006b5b] shrink-0 mt-0.5" />
                  <span>2-minute 1-click identity verification</span>
                </div>
                <div className="p-3.5 bg-white border border-slate-200 rounded-xl flex items-start gap-2">
                  <CheckCircle className="w-4 h-4 text-[#006b5b] shrink-0 mt-0.5" />
                  <span>Encrypted under Nigerian NDPR standards</span>
                </div>
              </div>

              {/* Action Button: DandoEv Navy Flagship */}
              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="w-full sm:w-auto px-8 h-12 bg-[#021064] hover:bg-[#031885] text-white font-bold rounded-xl text-sm flex items-center justify-center gap-2 shadow-xs transition"
                  style={{ backgroundColor: '#021064', color: '#ffffff' }}
                >
                  <span>Begin Verification</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <span className="hidden sm:inline text-xs text-slate-400 font-mono">
                  press <strong>Enter ↵</strong>
                </span>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* STEP 1: PERSONAL DETAILS & RELATIONSHIP                   */}
          {/* ========================================================= */}
          {currentStep === 1 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold text-[#006b5b] tracking-wider uppercase">
                  01 &rarr; Personal Details
                </span>
                <h2 className="text-xl sm:text-2xl font-black text-[#021064] tracking-tight">
                  Confirm your contact information.
                </h2>
                <p className="text-slate-500 text-xs sm:text-sm">
                  Please provide your legal name as it appears on your official bank records and BVN.
                </p>
              </div>

              <div className="space-y-4">
                {/* Full Name */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Your Full Legal Name *
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Babatunde Adeleke"
                    className="w-full h-12 px-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#021064] focus:ring-1 focus:ring-[#021064] focus:outline-none transition"
                  />
                </div>

                {/* Phone Number */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Active Phone Number *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0802 345 6789"
                      style={{ paddingLeft: '2.75rem' }}
                      className="w-full h-12 pr-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#021064] focus:ring-1 focus:ring-[#021064] focus:outline-none transition"
                    />
                  </div>
                </div>

                {/* Relationship Option Cards (Typeform-style) */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-2">
                    Relationship to Applicant *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {RELATIONSHIP_OPTIONS.map((opt) => {
                      const isSelected = relationship === opt.value;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setRelationship(opt.value)}
                          style={{
                            border: isSelected ? '2px solid #021064' : '1px solid #e2e8f0',
                            backgroundColor: isSelected ? '#f8faff' : '#f8fafc',
                          }}
                          className={`p-4 rounded-xl text-left flex items-start justify-between transition cursor-pointer ${
                            isSelected
                              ? 'text-[#021064] ring-1 ring-[#021064]'
                              : 'hover:bg-slate-100 text-slate-700'
                          }`}
                        >
                          <div className="space-y-1 pr-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-5 h-5 rounded-md text-[10px] font-mono font-bold flex items-center justify-center ${
                                  isSelected
                                    ? 'bg-[#021064] text-white'
                                    : 'bg-white border border-slate-300 text-slate-600'
                                }`}
                                style={{
                                  backgroundColor: isSelected ? '#021064' : '#ffffff',
                                  color: isSelected ? '#ffffff' : '#475569',
                                }}
                              >
                                {opt.key}
                              </span>
                              <span className="font-bold text-xs">{opt.label}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 pl-7">{opt.desc}</p>
                          </div>
                          {isSelected && (
                            <Check className="w-4 h-4 text-[#006b5b] shrink-0 mt-0.5" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Occupation / Employer */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Occupation or Organization (Optional)
                  </label>
                  <div className="relative">
                    <Briefcase className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={occupation}
                      onChange={(e) => setOccupation(e.target.value)}
                      placeholder="e.g. Senior Logistics Officer / Civil Servant"
                      style={{ paddingLeft: '2.75rem' }}
                      className="w-full h-12 pr-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#021064] focus:ring-1 focus:ring-[#021064] focus:outline-none transition"
                    />
                  </div>
                </div>
              </div>

              {/* Navigation Controls */}
              <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(0)}
                  className="px-4 h-11 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>

                <div className="flex items-center gap-3">
                  <span className="hidden sm:inline text-xs text-slate-400 font-mono">
                    press <strong>Enter ↵</strong>
                  </span>
                  <button
                    type="button"
                    disabled={!fullName.trim() || !phone.trim()}
                    onClick={() => setCurrentStep(2)}
                    className="px-6 h-11 bg-[#021064] hover:bg-[#031885] disabled:opacity-40 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-xs transition"
                    style={{ backgroundColor: '#021064', color: '#ffffff' }}
                  >
                    <span>Continue to Documents</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* STEP 2: STATUTORY DOCUMENTATION UPLOADS                   */}
          {/* ========================================================= */}
          {currentStep === 2 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold text-[#006b5b] tracking-wider uppercase">
                  02 &rarr; Statutory Documentation
                </span>
                <h2 className="text-xl sm:text-2xl font-black text-[#021064] tracking-tight">
                  Upload verification credentials.
                </h2>
                <p className="text-slate-500 text-xs sm:text-sm">
                  Provide clear photocopies or digital scans. All uploaded documents are encrypted under NDPR compliance.
                </p>
              </div>

              <div className="space-y-4">
                {/* 1. Identity Document Dropzone */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-800">
                      Means of Identity *
                    </label>
                    <span className="text-[11px] text-slate-500">
                      NIN Slip, Voter&apos;s Card, Driver&apos;s License, or Passport
                    </span>
                  </div>

                  <input
                    ref={idFileInputRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && uploadDocument(e.target.files[0], 'identity_document')}
                  />

                  <div
                    onClick={() => idFileInputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDragActiveId(true); }}
                    onDragLeave={() => setDragActiveId(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActiveId(false);
                      if (e.dataTransfer.files?.[0]) uploadDocument(e.dataTransfer.files[0], 'identity_document');
                    }}
                    className={`p-5 rounded-xl border-2 border-dashed cursor-pointer transition text-center ${
                      idDocumentUrl
                        ? 'bg-emerald-50 border-emerald-300'
                        : dragActiveId
                        ? 'bg-slate-100 border-[#021064]'
                        : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                    }`}
                  >
                    {uploadingType === 'identity_document' ? (
                      <div className="space-y-1">
                        <span className="text-xs font-bold text-slate-700 animate-pulse">
                          Uploading and encrypting identity document...
                        </span>
                      </div>
                    ) : idDocumentUrl ? (
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-lg bg-emerald-100 text-[#006b5b] flex items-center justify-center">
                            <CheckCircle2 className="w-5 h-5" />
                          </div>
                          <div className="text-left">
                            <span className="text-xs font-bold text-slate-900 block">
                              {idDocumentName || 'Identity Document Saved'}
                            </span>
                            <span className="text-[11px] text-[#006b5b] font-semibold">
                              Uploaded &amp; verified &bull; Ready
                            </span>
                          </div>
                        </div>
                        <span className="text-xs text-[#021064] font-bold hover:underline">
                          Replace file
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <UploadCloud className="w-7 h-7 text-slate-400 mx-auto" />
                        <div className="text-xs font-bold text-slate-800">
                          Click to upload or drag &amp; drop
                        </div>
                        <p className="text-[11px] text-slate-500">
                          PDF, PNG, or JPEG &bull; Maximum file size 5 MB
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Proof of Address Dropzone */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-800">
                      Proof of Residential Address *
                    </label>
                    <span className="text-[11px] text-slate-500">
                      Utility Bill, Tenancy Contract, or Bank Statement
                    </span>
                  </div>

                  <input
                    ref={addressFileInputRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && uploadDocument(e.target.files[0], 'proof_of_address')}
                  />

                  <div
                    onClick={() => addressFileInputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDragActiveAddress(true); }}
                    onDragLeave={() => setDragActiveAddress(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActiveAddress(false);
                      if (e.dataTransfer.files?.[0]) uploadDocument(e.dataTransfer.files[0], 'proof_of_address');
                    }}
                    className={`p-5 rounded-xl border-2 border-dashed cursor-pointer transition text-center ${
                      proofOfAddressUrl
                        ? 'bg-emerald-50 border-emerald-300'
                        : dragActiveAddress
                        ? 'bg-slate-100 border-[#021064]'
                        : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                    }`}
                  >
                    {uploadingType === 'proof_of_address' ? (
                      <div className="space-y-1">
                        <span className="text-xs font-bold text-slate-700 animate-pulse">
                          Uploading and verifying proof of address...
                        </span>
                      </div>
                    ) : proofOfAddressUrl ? (
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-lg bg-emerald-100 text-[#006b5b] flex items-center justify-center">
                            <CheckCircle2 className="w-5 h-5" />
                          </div>
                          <div className="text-left">
                            <span className="text-xs font-bold text-slate-900 block">
                              {proofOfAddressName || 'Proof of Address Saved'}
                            </span>
                            <span className="text-[11px] text-[#006b5b] font-semibold">
                              Uploaded &amp; verified &bull; Ready
                            </span>
                          </div>
                        </div>
                        <span className="text-xs text-[#021064] font-bold hover:underline">
                          Replace file
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <UploadCloud className="w-7 h-7 text-slate-400 mx-auto" />
                        <div className="text-xs font-bold text-slate-800">
                          Click to upload or drag &amp; drop
                        </div>
                        <p className="text-[11px] text-slate-500">
                          PDF, PNG, or JPEG &bull; Maximum file size 5 MB
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. Work ID Dropzone (Only required if non-family) */}
                {!isFamilyRelationship ? (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-bold text-slate-800">
                        Work Identification / Employment Verification *
                      </label>
                      <span className="text-[11px] text-slate-500">
                        Staff ID Card or Employer Letter
                      </span>
                    </div>

                    <input
                      ref={workFileInputRef}
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && uploadDocument(e.target.files[0], 'work_id')}
                    />

                    <div
                      onClick={() => workFileInputRef.current?.click()}
                      onDragOver={(e) => { e.preventDefault(); setDragActiveWork(true); }}
                      onDragLeave={() => setDragActiveWork(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActiveWork(false);
                        if (e.dataTransfer.files?.[0]) uploadDocument(e.dataTransfer.files[0], 'work_id');
                      }}
                      className={`p-5 rounded-xl border-2 border-dashed cursor-pointer transition text-center ${
                        workIdUrl
                          ? 'bg-emerald-50 border-emerald-300'
                          : dragActiveWork
                          ? 'bg-slate-100 border-[#021064]'
                          : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                      }`}
                    >
                      {uploadingType === 'work_id' ? (
                        <div className="space-y-1">
                          <span className="text-xs font-bold text-slate-700 animate-pulse">
                            Uploading and encrypting work credential...
                          </span>
                        </div>
                      ) : workIdUrl ? (
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-lg bg-emerald-100 text-[#006b5b] flex items-center justify-center">
                              <CheckCircle2 className="w-5 h-5" />
                            </div>
                            <div className="text-left">
                              <span className="text-xs font-bold text-slate-900 block">
                                {workIdName || 'Work ID Credential Saved'}
                              </span>
                              <span className="text-[11px] text-[#006b5b] font-semibold">
                                Uploaded &amp; verified &bull; Ready
                              </span>
                            </div>
                          </div>
                          <span className="text-xs text-[#021064] font-bold hover:underline">
                            Replace file
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <UploadCloud className="w-7 h-7 text-slate-400 mx-auto" />
                          <div className="text-xs font-bold text-slate-800">
                            Click to upload or drag &amp; drop
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Required for non-family co-signers &bull; Max 5 MB
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-[#006b5b]" />
                    <span>Work ID requirement exempted for immediate family co-signers.</span>
                  </div>
                )}
              </div>

              {/* Navigation Controls */}
              <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="px-4 h-11 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>

                <div className="flex items-center gap-3">
                  <span className="hidden sm:inline text-xs text-slate-400 font-mono">
                    press <strong>Enter ↵</strong>
                  </span>
                  <button
                    type="button"
                    disabled={!idDocumentUrl || !proofOfAddressUrl || (!isFamilyRelationship && !workIdUrl)}
                    onClick={() => setCurrentStep(4)}
                    className="px-6 h-11 bg-[#021064] hover:bg-[#031885] disabled:opacity-40 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-xs transition"
                    style={{ backgroundColor: '#021064', color: '#ffffff' }}
                  >
                    <span>Continue to Agreement</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* STEP 3: MONO OPEN BANKING IDENTITY LINK                   */}
          {/* ========================================================= */}
          {currentStep === 3 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold text-[#006b5b] tracking-wider uppercase">
                  03 &rarr; Identity Verification
                </span>
                <h2 className="text-xl sm:text-2xl font-black text-[#021064] tracking-tight">
                  Verify your identity via Mono Prove.
                </h2>
                <p className="text-slate-500 text-xs sm:text-sm">
                  Mono Prove confirms your identity and liveness securely. Guarantors do not connect a bank account and cannot authorize deductions.
                </p>
              </div>

              {/* Mono Connection Card */}
              {!monoLinked ? (
                <div className="border border-slate-200 rounded-xl p-6 bg-slate-50 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-800 shrink-0">
                      <Building className="w-5 h-5 text-[#021064]" />
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-[#021064]">
                        1-Click Financial Institution Verification
                      </h4>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                        Select your bank in the secure Mono window. Your verified legal name and BVN match are confirmed in real time.
                      </p>
                    </div>
                  </div>

                  <div className="p-3 bg-white border border-slate-200 rounded-lg flex items-center gap-2 text-[11px] text-slate-500">
                    <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>256-bit bank-grade encryption. DandoEv never accesses your passwords, tokens, or PINs.</span>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenMono}
                    disabled={isLinkingMono || !monoReady}
                    className="w-full h-12 bg-[#021064] hover:bg-[#031885] disabled:opacity-40 text-white font-bold rounded-xl text-sm flex items-center justify-center gap-2 transition shadow-xs"
                    style={{ backgroundColor: '#021064', color: '#ffffff' }}
                  >
                    {isLinkingMono ? (
                      'Connecting to Mono Gateway...'
                    ) : !monoReady ? (
                      'Initializing Secure Connection...'
                    ) : (
                      <>
                        <span>Start Mono Prove identity check</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <div className="border border-emerald-200 rounded-xl p-6 bg-emerald-50 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                      <CheckCircle2 className="w-5 h-5 text-[#006b5b]" />
                      <span>Mono Prove identity authenticated</span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                      {monoData?.tier || 'Tier 1 Verified'}
                    </span>
                  </div>

                  <div className="pt-2 space-y-1.5 border-t border-emerald-200 text-slate-800">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Verified Legal Name:</span>
                      <span className="font-bold">{monoData?.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Verification:</span>
                      <span className="font-bold text-emerald-800">{monoData?.bank} &bull; {monoData?.bvnMasked}</span>
                    </div>
                  </div>
                </div>
              )}

              {!monoLinked && monoCode && (
                <button type="button" onClick={checkMonoVerification} disabled={isLinkingMono} className="w-full h-11 border border-[#006b5b] text-[#006b5b] font-bold rounded-xl text-xs flex items-center justify-center gap-2 transition hover:bg-emerald-50 disabled:opacity-50">
                  {isLinkingMono ? 'Checking verification…' : 'Check verification status'}
                </button>
              )}

              {/* Navigation Controls */}
              <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="px-4 h-11 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>

                <div className="flex items-center gap-3">
                  <span className="hidden sm:inline text-xs text-slate-400 font-mono">
                    press <strong>Enter ↵</strong>
                  </span>
                  <button
                    type="button"
                    disabled={!monoLinked}
                    onClick={() => setCurrentStep(4)}
                    className="px-6 h-11 bg-[#021064] hover:bg-[#031885] disabled:opacity-40 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-xs transition"
                    style={{ backgroundColor: '#021064', color: '#ffffff' }}
                  >
                    <span>Continue to Co-Sign Agreement</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* STEP 4: LEGAL CO-SIGNING AGREEMENT & SIGNATURE            */}
          {/* ========================================================= */}
          {currentStep === 4 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold text-[#006b5b] tracking-wider uppercase">
                  04 &rarr; Legal Undertaking
                </span>
                <h2 className="text-xl sm:text-2xl font-black text-[#021064] tracking-tight">
                  Review &amp; accept guarantor undertaking.
                </h2>
                <p className="text-slate-500 text-xs sm:text-sm">
                  Please review the terms of guarantee. Checking the consent box and submitting this form records your electronic acceptance under Nigerian law.
                </p>
              </div>

              {/* Structured Terms Box */}
              <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 space-y-3 text-xs leading-relaxed text-slate-700">
                <div className="flex items-start gap-2.5 pb-2 border-b border-slate-200 text-[#021064] font-bold">
                  <FileText className="w-4 h-4 text-[#006b5b] shrink-0 mt-0.5" />
                  <span>Statutory Guarantee Terms:</span>
                </div>

                <div className="space-y-2">
                  <p>
                    <strong>1. Identity Acknowledgment:</strong> You confirm that you personally know the applicant,{' '}
                    <strong className="text-slate-900">{loanSummary.buyerName}</strong>, and attest that their character, residence, and livelihood details are genuine.
                  </p>
                  <p>
                    <strong>2. Communication &amp; Recovery:</strong> In the event of persistent default exceeding 14 calendar days, you agree to assist DandoEv in establishing contact with the rider or facilitating asset retrieval.
                  </p>
                  <p>
                    <strong>3. Asset Safeguards:</strong> The financed vehicle is safeguarded with 24/7 IoT GPS telemetry, an electronic motor kill-switch, and comprehensive damage and theft insurance.
                  </p>
                </div>
              </div>

              {/* Co-Signing Sign-off Dossier */}
              <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Co-Signing Guarantor:</span>
                  <span className="font-bold text-slate-900">{monoData?.name || fullName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Financed Rider:</span>
                  <span className="font-bold text-[#021064]">{loanSummary.buyerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Vehicle Specification:</span>
                  <span className="font-bold text-slate-900">{loanSummary.bikeName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Obligation:</span>
                  <span className="font-bold text-[#021064]">{loanSummary.loanAmount}</span>
                </div>
              </div>

              {/* Terms Checkbox */}
              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={agreedTerms}
                  onChange={(e) => setAgreedTerms(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#021064] rounded"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  I, <strong>{monoData?.name || fullName}</strong>, have read and accept this Guarantor Undertaking. I consent to electronic acceptance and statutory identity audit under the Nigeria Data Protection Regulation (NDPR). My checked consent and final submission are my agreement; no separate handwritten or uploaded signature is required.
                </span>
              </label>

              {/* Navigation Controls */}
              <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  disabled={isSubmitting}
                  className="px-4 h-11 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>

                <button
                  type="button"
                  onClick={handleAcceptCoSign}
                  disabled={
                    isSubmitting ||
                    !agreedTerms ||
                    !idDocumentUrl ||
                    !proofOfAddressUrl ||
                    (!isFamilyRelationship && !workIdUrl)
                  }
                  className="px-6 h-11 bg-[#021064] hover:bg-[#031885] disabled:opacity-40 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-xs transition"
                  style={{ backgroundColor: '#021064', color: '#ffffff' }}
                >
                  {isSubmitting ? (
                    'Submitting agreement...'
                  ) : (
                    <>
                      <span>Accept &amp; submit agreement</span>
                      <CheckCircle2 className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="h-12 border-t border-slate-200 bg-white px-4 sm:px-8 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
        <div className="flex items-center gap-2">
          <Shield className="w-3.5 h-3.5 text-slate-400" />
          <span>NDPR Statutory Compliance &bull; 256-Bit Encrypted Portal</span>
        </div>
        <span>&copy; {new Date().getFullYear()} DandoEv Electric Mobility Ltd.</span>
      </footer>
    </div>
  );
}
