'use client';

import { useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { formatNaira, formatDate, capitalize, getStatusColor, timeAgo } from '@/lib/utils';
import { APP_NAME } from '@/lib/constants';
import { Landmark, LayoutDashboard, ClipboardList, Bike, Wallet, AlertTriangle, TrendingUp, Users, Zap, X, Menu, XCircle, Mail, Scale, MessageSquare, UserCheck, Lock, Calendar, CheckCircle, Clock, BarChart2, PiggyBank, UserX, MapPin, KeyRound, Bell } from 'lucide-react';
import BikeModal from '@/components/admin/BikeModal';
import NotificationsPanel from '@/components/admin/NotificationsPanel';
import { CreditChecksPanel } from '@/components/admin/CreditCheckPanel';
import LoanSettingsPanel from '@/components/admin/LoanSettingsPanel';
import InvoiceSettingsPanel from '@/components/admin/InvoiceSettingsPanel';
import RecordsPanel from '@/components/admin/RecordsPanel';
import MonoAccountsPanel from '@/components/admin/MonoAccountsPanel';
import MonoProfile from '@/components/admin/MonoProfile';
import UserAvatar from '@/components/admin/UserAvatar';
import { ACCOUNT_ACTION_ROLES, canSee, isStaffRole, ROLE_LABEL, type StaffRole } from '@/lib/admin-access';
import AccountActionModal from '@/components/admin/AccountActionModal';
import StaffRolesPanel from '@/components/admin/StaffRolesPanel';
import LoanPlanPanel from '@/components/admin/LoanPlanPanel';
import GuarantorReview from '@/components/admin/GuarantorReview';
import ApplicationDetails from '@/components/admin/ApplicationDetails';
import ApproveLoanModal from '@/components/admin/ApproveLoanModal';
import dynamic from 'next/dynamic';
import { PAYMENT_STATE_COLORS, type FleetPoint } from '@/components/admin/FleetMap';

// Leaflet needs the browser, so the map loads client-side only.
const FleetMap = dynamic(() => import('@/components/admin/FleetMap'), {
    ssr: false,
    loading: () => <div className="text-center py-10 text-gray-400">Loading map…</div>,
});

type Tab = 'bank-accounts' | 'overview' | 'applications' | 'bikes' | 'payments' | 'defaults' | 'reports' | 'users' | 'settings' | 'reconciliation' | 'compliance' | 'riders' | 'sales' | 'integrations' | 'deletions' | 'fleet' | 'activity' | 'notifications' | 'loan-settings';

/** Applications list filters (loan statuses each one shows). */
const APP_FILTERS = [
    { label: 'All', statuses: null },
    { label: 'Waiting', statuses: ['pending', 'under_review'] },
    // Waiting, and the customer accepted a plan staff offered: ready to approve.
    { label: 'Offer accepted', statuses: ['pending', 'under_review'], accepted: true },
    { label: 'Approved', statuses: ['approved', 'active'] },
    { label: 'Rejected', statuses: ['rejected'] },
    { label: 'Closed', statuses: ['completed', 'defaulted'] },
] as const satisfies readonly { label: string; statuses: readonly string[] | null; accepted?: boolean }[];

/** How long since a month, in plain words: "2 years 3 months", "5 months", "under a month". */
function workedFor(iso: string): string {
  const from = new Date(iso);
  const now = new Date();
  const months = (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + (now.getUTCMonth() - from.getUTCMonth());
  if (months < 1) return 'under a month';
  const y = Math.floor(months / 12), m = months % 12;
  return [y ? `${y} year${y === 1 ? '' : 's'}` : '', m ? `${m} month${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
}

export default function AdminDashboard() {
    const [activeTab, setActiveTab] = useState<Tab>('overview');
    // Who is signed in: decides which sections they see (see lib/admin-access.ts).
    // sections / roleName: from the role the super admin set up for them (Settings → Staff & roles).
    const [staff, setStaff] = useState<{ id?: string; name: string; role: string; roleName?: string; sections?: string[] } | null>(null);
    useEffect(() => {
        Promise.all([
            fetch('/api/auth/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
            fetch('/api/admin/staff/access', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]).then(([d, access]) => {
            if (!d?.user) return;
            setStaff({
                id: d.user.id, name: `${d.user.firstName ?? ''} ${d.user.lastName ?? ''}`.trim() || 'Staff', role: d.user.role,
                roleName: access?.data?.name, sections: Array.isArray(access?.data?.sections) ? access.data.sections : undefined,
            });
        });
    }, []);
    const allowed = (s: { role: string; sections?: string[] }, section: Tab) => (s.sections ? s.sections.includes(section) : canSee(s.role, section));
    const [loans, setLoans] = useState<any[]>([]);
    const [appFilter, setAppFilter] = useState<(typeof APP_FILTERS)[number]['label']>('All');
    // Application cards are folded to one row; clicking opens the full review.
    const [openLoans, setOpenLoans] = useState<Set<string>>(new Set());
    const toggleLoan = (id: string) => setOpenLoans((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    const [detailsLoanId, setDetailsLoanId] = useState<string | null>(null);
    const [approveLoanId, setApproveLoanId] = useState<string | null>(null);
    // Reset KYC / delete account on a customer (super admin and logistics admin).
    const [accountAction, setAccountAction] = useState<{ userId: string; action: 'reset_kyc' | 'delete' } | null>(null);
    const [monoUser, setMonoUser] = useState<{ id: string; name: string } | null>(null);
    // Dashboard → Recent Activity: rows shown ("View more" adds 20).
    const [activityShown, setActivityShown] = useState(10);
    const visibleLoans = (() => {
        const f = APP_FILTERS.find(x => x.label === appFilter);
        const byStatus = f?.statuses ? loans.filter(l => (f.statuses as readonly string[]).includes(l.status)) : loans;
        return f && 'accepted' in f && f.accepted ? byStatus.filter(l => !!l.offerAccepted) : byStatus;
    })();
    const [orders, setOrders] = useState<any[]>([]);
    const [bikes, setBikes] = useState<any[]>([]);
    const [loadingBikes, setLoadingBikes] = useState(false);

    // Modal State для редактирования / добавления байка
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [selectedBike, setSelectedBike] = useState<any | null>(null);

    // Live Data Extensions (Phase 4)
    const [delinquentData, setDelinquentData] = useState<{ totalAtRisk: number; repayments: any[] }>({ totalAtRisk: 0, repayments: [] });
    const [systemConfig, setSystemConfig] = useState<Record<string, string>>({});
    const [configLoading, setConfigLoading] = useState(false);

    // New API States
    const [adminStats, setAdminStats] = useState<any>(null);
    const [userList, setUserList] = useState<any[]>([]);
    const [userSummary, setUserSummary] = useState<{ customers: number; staff: number; bnplActive: number; suspended: number } | null>(null);
    const [userSearch, setUserSearch] = useState('');
    const [reconData, setReconData] = useState<any>({ logs: [], settlements: [] });
    const [kycDocs, setKycDocs] = useState<any[]>([]);
    const [bvnReviews, setBvnReviews] = useState<any[]>([]);
    const [deletionRequests, setDeletionRequests] = useState<any[]>([]);
    const [deletionActionId, setDeletionActionId] = useState<string | null>(null);
    const [fleetPoints, setFleetPoints] = useState<FleetPoint[]>([]);
    const [fleetLoading, setFleetLoading] = useState(false);
    const [fleetError, setFleetError] = useState('');
    const [signInEvents, setSignInEvents] = useState<any[]>([]);
    const [flaggedOnly, setFlaggedOnly] = useState(true);
    const [auditLogs, setAuditLogs] = useState<any[]>([]);
    const [statsLoading, setStatsLoading] = useState(true);

    const fetchAdminStats = async () => {
        setStatsLoading(true);
        try {
            const r = await fetch('/api/admin/stats');
            if (r.ok) {
                const d = await r.json();
                setAdminStats(d.data);
            }
        } catch (e) {} finally { setStatsLoading(false); }
    };

    const fetchUserList = async () => {
        try {
            const r = await fetch('/api/admin/users?limit=500');
            if (r.ok) {
                const d = await r.json();
                setUserList(d.data);
                setUserSummary(d.summary ?? null);
            }
        } catch (e) {}
    };

    const fetchReconData = async () => {
        try {
            const r = await fetch('/api/admin/reconciliation');
            if (r.ok) {
                const d = await r.json();
                setReconData(d);
            }
        } catch (e) {}
    };

    const fetchKycDocs = async () => {
        try {
            const r = await fetch('/api/admin/kyc?status=pending');
            if (r.ok) {
                const d = await r.json();
                setKycDocs(d.data);
            }
        } catch (e) {}
    };

    // Location data is fetched only when its tab is opened: each view is audit-logged.
    // ---- Rider verification & platforms ----
    const [riderQueue, setRiderQueue] = useState<any[]>([]);
    const [riderStatus, setRiderStatus] = useState('pending');
    const [riderPlatforms, setRiderPlatforms] = useState<any[]>([]);
    const [riderBusyId, setRiderBusyId] = useState<string | null>(null);
    const [newPlatform, setNewPlatform] = useState({ name: '', riderIdLabel: '', requiresRiderId: false, instructions: '' });

    const fetchRiderQueue = async (status: string) => {
        try {
            const r = await fetch(`/api/admin/rider-verifications?status=${status}`);
            if (r.ok) setRiderQueue((await r.json()).data);
        } catch (e) {}
    };

    const fetchRiderPlatforms = async () => {
        try {
            const r = await fetch('/api/admin/rider-platforms');
            if (r.ok) setRiderPlatforms((await r.json()).data);
        } catch (e) {}
    };

    const reviewRider = async (id: string, body: Record<string, string>) => {
        setRiderBusyId(id);
        try {
            const res = await fetch(`/api/admin/rider-verifications/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            if (!res.ok) alert((await res.json().catch(() => ({}))).error || 'Action failed');
            fetchRiderQueue(riderStatus);
            fetchRiderPlatforms();
        } finally {
            setRiderBusyId(null);
        }
    };

    /** Delete a platform nobody has used; one in use is refused (switch it off instead). */
    const deletePlatform = async (p: { id: string; name: string; totalVerifications?: number }) => {
        if (p.totalVerifications) {
            alert(`${p.name} can't be deleted: ${p.totalVerifications} rider verification${p.totalVerifications === 1 ? ' uses' : 's use'} it, and their history would be lost. Switch it off instead: it's then hidden from new applicants.`);
            return;
        }
        if (!confirm(`Delete ${p.name}? Riders won't be able to choose it any more.`)) return;
        const res = await fetch(`/api/admin/rider-platforms/${p.id}`, { method: 'DELETE' });
        if (!res.ok) { const d = await res.json().catch(() => ({})); alert(d.error || 'Could not delete the platform'); return; }
        fetchRiderPlatforms();
    };

    const savePlatform = async (id: string | null, body: Record<string, unknown>) => {
        const res = await fetch(id ? `/api/admin/rider-platforms/${id}` : '/api/admin/rider-platforms', {
            method: id ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            alert(d.error || (Array.isArray(d.details) ? d.details.map((x: any) => x.message).join(', ') : 'Could not save platform'));
            return false;
        }
        fetchRiderPlatforms();
        return true;
    };

    const fetchFleetMap = async () => {
        setFleetLoading(true);
        setFleetError('');
        try {
            const r = await fetch('/api/admin/fleet-map');
            const d = await r.json().catch(() => ({}));
            if (r.ok) setFleetPoints(d.data);
            else setFleetError(r.status === 403 ? 'Your role does not have access to customer locations.' : (d.error || 'Failed to load the fleet map.'));
        } catch (e) {
            setFleetError('Could not reach the server.');
        } finally {
            setFleetLoading(false);
        }
    };

    const fetchSignInEvents = async (flagged: boolean) => {
        try {
            const r = await fetch(`/api/admin/sign-in-events${flagged ? '?flagged=true' : ''}`);
            if (r.ok) {
                const d = await r.json();
                setSignInEvents(d.data);
            }
        } catch (e) {}
    };

    useEffect(() => {
        if (activeTab === 'fleet') fetchFleetMap();
        if (activeTab === 'riders') { fetchRiderQueue(riderStatus); fetchRiderPlatforms(); }
        if (activeTab === 'integrations') fetchIntegrations();
        if (activeTab === 'sales') { fetchPendingSales(); fetchBikeUnits(); searchReceipts(''); }
        if (activeTab === 'compliance') fetchAddressReviews();
        if (activeTab === 'users') fetchSignInEvents(flaggedOnly);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, flaggedOnly, riderStatus]);

    // ---- Sales & receipts ----
    const [receiptQuery, setReceiptQuery] = useState('');
    const [receiptResults, setReceiptResults] = useState<any[]>([]);
    const [receiptSearching, setReceiptSearching] = useState(false);
    const [pendingSales, setPendingSales] = useState<{ orders: any[]; loans: any[] }>({ orders: [], loans: [] });
    const [bikeUnits, setBikeUnits] = useState<any[]>([]);
    const [unitFilter, setUnitFilter] = useState('');
    const [allocation, setAllocation] = useState<Record<string, { unitId: string; reference: string }>>({});
    const [salesBusy, setSalesBusy] = useState<string | null>(null);
    const [newUnit, setNewUnit] = useState({ bikeId: '', chassisNumber: '', motorNumber: '', batterySerial: '', color: '' });

    const searchReceipts = async (q: string) => {
        setReceiptSearching(true);
        try {
            const r = await fetch(`/api/admin/receipts?q=${encodeURIComponent(q)}`);
            if (r.ok) setReceiptResults((await r.json()).data);
        } catch (e) {} finally { setReceiptSearching(false); }
    };

    const fetchPendingSales = async () => {
        try {
            const r = await fetch('/api/admin/receipts/pending');
            if (r.ok) setPendingSales((await r.json()).data);
        } catch (e) {}
    };

    const fetchBikeUnits = async (q = '') => {
        try {
            const r = await fetch(`/api/admin/bike-units?q=${encodeURIComponent(q)}`);
            if (r.ok) setBikeUnits((await r.json()).data);
        } catch (e) {}
    };

    const refreshSales = () => { fetchPendingSales(); fetchBikeUnits(unitFilter); searchReceipts(receiptQuery); };

    const salesRequest = async (key: string, url: string, init: RequestInit, success?: (d: any) => string) => {
        setSalesBusy(key);
        try {
            const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) alert(d.error || d.details?.[0]?.message || 'Action failed');
            else if (success) alert(success(d));
            refreshSales();
            return res.ok;
        } finally {
            setSalesBusy(null);
        }
    };

    const issueSaleReceipt = (kind: 'order' | 'loan', id: string) => {
        const a = allocation[id];
        if (!a?.unitId) { alert('Choose the bike (chassis number) being handed over.'); return; }
        salesRequest(`issue-${id}`, '/api/admin/receipts', {
            method: 'POST',
            body: JSON.stringify(kind === 'order'
                ? { type: 'full_payment', orderId: id, bikeUnitId: a.unitId, paymentReference: a.reference || undefined }
                : { type: 'bnpl_sale', loanId: id, bikeUnitId: a.unitId, paymentReference: a.reference || undefined }),
        }, d => `Receipt ${d.data.receiptNumber} issued. The customer can view it in their account.`);
    };

    // ---- Integrations (provider API keys) ----
    const [integrations, setIntegrations] = useState<any[]>([]);
    const [integrationsError, setIntegrationsError] = useState('');
    const [encryptionReady, setEncryptionReady] = useState(true);
    const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
    const [savingKey, setSavingKey] = useState<string | null>(null);

    const fetchIntegrations = async () => {
        setIntegrationsError('');
        try {
            const r = await fetch('/api/admin/integrations');
            const d = await r.json().catch(() => ({}));
            if (r.ok) {
                setIntegrations(d.data.integrations);
                setEncryptionReady(d.data.encryptionReady);
            } else {
                setIntegrationsError(r.status === 403 ? 'Only super admins can manage integration keys.' : (d.error || 'Failed to load integrations.'));
            }
        } catch (e) {
            setIntegrationsError('Could not reach the server.');
        }
    };

    const saveIntegrationKey = async (key: string) => {
        const value = (keyDrafts[key] || '').trim();
        if (!value) return;
        setSavingKey(key);
        try {
            const res = await fetch('/api/admin/integrations', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key, value }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) alert(d.error || d.details?.[0]?.message || 'Could not save the key');
            else setKeyDrafts(prev => ({ ...prev, [key]: '' }));
            fetchIntegrations();
        } finally {
            setSavingKey(null);
        }
    };

    const removeIntegrationKey = async (key: string, label: string) => {
        if (!confirm(`Remove the dashboard value for ${label}? The server setting will be used instead, if there is one.`)) return;
        const res = await fetch(`/api/admin/integrations?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
        if (!res.ok) alert((await res.json().catch(() => ({}))).error || 'Could not remove the key');
        fetchIntegrations();
    };

    // ---- Address visits (Level 3) ----
    const [addressReviews, setAddressReviews] = useState<any[]>([]);

    const fetchAddressReviews = async () => {
        try {
            const r = await fetch('/api/admin/address-verifications?view=review');
            if (r.ok) setAddressReviews((await r.json()).data);
        } catch (e) {}
    };

    const actOnAddress = async (id: string, action: 'approve' | 'reject' | 'refresh', notes?: string) => {
        const res = await fetch(`/api/admin/address-verifications/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, notes }),
        });
        if (!res.ok) alert((await res.json().catch(() => ({}))).error || 'Action failed');
        fetchAddressReviews();
    };

    const [smileReviews, setSmileReviews] = useState<any[]>([]);

    const fetchSmileReviews = async () => {
        try {
            const r = await fetch('/api/admin/smile-id-jobs?status=attention');
            if (r.ok) setSmileReviews((await r.json()).data);
        } catch (e) {}
    };

    const reviewSmile = async (id: string, action: 'approve' | 'reject', notes?: string) => {
        const res = await fetch(`/api/admin/smile-id-jobs/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, notes }),
        });
        if (!res.ok) alert((await res.json().catch(() => ({}))).error || 'Action failed');
        fetchSmileReviews();
    };

    const fetchBvnReviews = async () => {
        try {
            const r = await fetch('/api/admin/bvn-verifications?status=review');
            if (r.ok) {
                const d = await r.json();
                setBvnReviews(d.data);
            }
        } catch (e) {}
    };

    const reviewBvn = async (id: string, action: 'approve' | 'reject', notes?: string) => {
        const res = await fetch(`/api/admin/bvn-verifications/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, notes }),
        });
        if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            alert(d.error || 'Action failed');
        }
        fetchBvnReviews();
    };

    const fetchDeletionRequests = async () => {
        try {
            const r = await fetch('/api/admin/deletion-requests?status=pending');
            if (r.ok) {
                const d = await r.json();
                setDeletionRequests(d.data);
            }
        } catch (e) {}
    };

    const reviewDeletionRequest = async (id: string, body: Record<string, string>) => {
        setDeletionActionId(id);
        try {
            const res = await fetch(`/api/admin/deletion-requests/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) {
                const details = Array.isArray(d.blockers) ? '\n\n' + d.blockers.map((b: any) => `• ${b.message}`).join('\n') : '';
                alert(`${d.error || 'Action failed'}${details}`);
            }
            fetchDeletionRequests();
            fetchAuditLogs();
        } finally {
            setDeletionActionId(null);
        }
    };

    const fetchAuditLogs = async () => {
        try {
            const r = await fetch('/api/admin/audit-logs');
            if (r.ok) {
                const d = await r.json();
                setAuditLogs(d.data);
            }
        } catch (e) {}
    };

    const fetchBikes = async () => {
        setLoadingBikes(true);
        try {
            const r = await fetch('/api/admin/bikes');
            if (r.ok) {
                const data = await r.json();
                setBikes(data);
            }
        } catch (e) {
            console.error('Failed to fetch bikes', e);
        } finally {
            setLoadingBikes(false);
        }
    };

    const fetchDelinquent = async () => {
        try {
            const r = await fetch('/api/admin/loans/delinquent');
            if (r.ok) {
                const d = await r.json();
                setDelinquentData(d.data);
            }
        } catch (e) {
            console.error(e);
        }
    };

    const fetchConfig = async () => {
        try {
            const r = await fetch('/api/admin/config');
            if (r.ok) {
                const d = await r.json();
                setSystemConfig(d.data);
            }
        } catch (e) {}
    };

    /** Open the application's invoice (issuing it first for applications approved before invoices). */
    const openInvoice = async (loanId: string) => {
        const tab = window.open('', '_blank'); // opened now so the browser doesn't block it
        let r = await fetch(`/api/admin/loans/${loanId}/invoice`, { credentials: 'same-origin' });
        if (r.status === 404) {
            if (!confirm('This application has no invoice yet. Issue it now from the details on file?')) { tab?.close(); return; }
            r = await fetch(`/api/admin/loans/${loanId}/invoice`, { method: 'POST', credentials: 'same-origin' });
        }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.data?.viewUrl) { tab?.close(); alert(d.error || 'Could not open the invoice.'); return; }
        if (tab) tab.location.href = d.data.viewUrl; else window.location.href = d.data.viewUrl;
    };

    const handleLoanAction = async (loanId: string, action: 'approve' | 'reject') => {
        if (!confirm(`Are you sure you want to ${action} this application?`)) return;
        
        try {
            const res = await fetch(`/api/admin/loans/${loanId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, adminNotes: `Action performed via dashboard: ${action}` })
            });
            
            if (res.ok) {
                alert(`Loan ${action}ed successfully`);
                // Refresh loans
                const lRes = await fetch('/api/loans');
                const lData = await lRes.json();
                setLoans(Array.isArray(lData.data) ? lData.data : []);
            } else {
                const err = await res.json();
                alert(`Error: ${err.error || 'Failed to process action'}`);
            }
        } catch (e) {
            alert('Network error');
        }
    };

    useEffect(() => {
        Promise.all([
            fetch('/api/loans').then(r => r.json()),
            fetch('/api/orders').then(r => r.json())
        ]).then(([l, o]) => {
            setLoans(Array.isArray(l?.data) ? l.data : []);
            setOrders(Array.isArray(o?.data) ? o.data : []);
        }).catch(e => console.error(e));

        fetchBikes();
        fetchDelinquent();
        fetchConfig();
        fetchAdminStats();
        fetchUserList();
        fetchReconData();
        fetchKycDocs();
        fetchBvnReviews();
        fetchSmileReviews();
        fetchDeletionRequests();
        fetchAuditLogs();
    }, []);

    const totalRev = orders.reduce((acc: number, o: any) => acc + (o.totalAmount || 0), 0) + loans.reduce((acc: number, l: any) => acc + (l.totalAmount || 0), 0);
    const pendingApps = loans.filter(l => l.status === 'under_review' || l.status === 'pending').length;
    const activeLoansCount = loans.filter(l => l.status === 'active' || l.status === 'approved').length;

    // Real figures only (from /api/admin/stats): nothing is filled in with sample data.
    const stats = {
        monthlyRevenue: (adminStats?.monthlyRevenue || []) as { month: string; revenue: number; loans: number }[],
        topBikes: (adminStats?.topBikes || []) as { name: string; sales: number }[],
        bikesInStock: adminStats?.bikesInStock || 0,
        totalRevenue: adminStats?.totalRevenue || 0,
        pendingApplications: adminStats?.pendingApplications || 0,
        activeLoans: adminStats?.activeLoans || 0,
        totalUsers: adminStats?.totalUsers || 0,
        defaultRate: adminStats?.defaultRate || 0,
        loansByStatus: adminStats?.loansByStatus || [],
        recentUsers: adminStats?.recentUsers || [],
    };

    const sidebarItems: { id: Tab; icon: ReactNode; label: string }[] = [
        { id: 'overview', icon: <LayoutDashboard size={18} />, label: 'Dashboard' },
        { id: 'applications', icon: <ClipboardList size={18} />, label: 'Applications' },
        { id: 'compliance', icon: <UserCheck size={18} />, label: 'Compliance' },
        { id: 'deletions', icon: <UserX size={18} />, label: 'Account Deletions' },
        { id: 'riders', icon: <Bike size={18} />, label: 'Rider Verification' },
        { id: 'fleet', icon: <MapPin size={18} />, label: 'Fleet Map' },
        { id: 'bikes', icon: <Bike size={18} />, label: 'Bikes' },
        { id: 'sales', icon: <ClipboardList size={18} />, label: 'Sales & Receipts' },
        { id: 'payments', icon: <Wallet size={18} />, label: 'Payments & Records' },
        { id: 'bank-accounts', icon: <Landmark size={18} />, label: 'Bank accounts (Mono)' },
        { id: 'reconciliation', icon: <Scale size={18} />, label: 'Reconciliation' },
        { id: 'defaults', icon: <AlertTriangle size={18} />, label: 'Defaults' },
        { id: 'reports', icon: <TrendingUp size={18} />, label: 'Reports' },
        { id: 'users', icon: <Users size={18} />, label: 'Users' },
        { id: 'notifications', icon: <Bell size={18} />, label: 'Notifications' },
        { id: 'activity', icon: <Clock size={18} />, label: 'Audit Logs' },
        { id: 'loan-settings', icon: <Scale size={18} />, label: 'Loan Settings' },
        { id: 'settings', icon: <Lock size={18} />, label: 'Settings (staff & roles)' },
        { id: 'integrations', icon: <KeyRound size={18} />, label: 'Integrations' },
    ];

    const [sidebarOpen, setSidebarOpen] = useState(false);
    // Only the sections this staff member's role may see. Until we know who they are (or if that
    // fails) every section is listed: the server still refuses what a role may not do.
    const visibleItems = staff ? sidebarItems.filter((i) => allowed(staff, i.id)) : sidebarItems;
    const firstVisible = visibleItems[0]?.id;
    useEffect(() => {
        if (staff && firstVisible && !allowed(staff, activeTab)) setActiveTab(firstVisible);
    }, [staff, activeTab, firstVisible]);
    const staffInitials = (staff?.name ?? 'S').split(/s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();

    return (
        <div style={{ display: 'flex', minHeight: '100vh', background: 'var(--gray-50)' }}>
            {/* Mobile Overlay */}
            <div className={`admin-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />

            {/* Sidebar */}
            <aside className={`admin-sidebar ${sidebarOpen ? 'open' : ''}`}>
                <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                    <div className="flex justify-between items-center">
                        <Link href="/" className="flex items-center gap-2">
                            <img src="/logo.png" alt={APP_NAME} style={{ height: '40px', width: 'auto' }} />
                        </Link>
                        {/* Close button for mobile */}
                        <button className="hide-desktop" onClick={() => setSidebarOpen(false)} style={{ color: 'var(--white)', cursor: 'pointer', background: 'none', border: 'none' }}><X size={20} /></button>
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.25rem' }}>Admin Dashboard</div>
                </div>
                <nav style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '1rem 0.75rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    {visibleItems.map(item => (
                        <button key={item.id} onClick={() => { setActiveTab(item.id); setSidebarOpen(false); }}
                            style={{
                                display: 'flex', alignItems: 'center', gap: '0.75rem',
                                padding: '0.75rem 1rem', borderRadius: 'var(--radius-lg)',
                                background: activeTab === item.id ? 'rgba(74, 234, 175, 0.15)' : 'transparent',
                                color: activeTab === item.id ? 'var(--accent)' : 'var(--gray-400)',
                                fontWeight: activeTab === item.id ? 600 : 400,
                                fontSize: 'var(--text-sm)', cursor: 'pointer',
                                transition: 'all 0.15s', width: '100%', textAlign: 'left', border: 'none',
                            }}>
                            <span>{item.icon}</span> {item.label}
                            {item.id === 'applications' && (
                                <span style={{ marginLeft: 'auto', background: 'var(--danger)', color: 'var(--white)', borderRadius: 'var(--radius-full)', padding: '0.125rem 0.5rem', fontSize: '0.65rem', fontWeight: 700 }}>
                                    {stats.pendingApplications}
                                </span>
                            )}
                        </button>
                    ))}
                </nav>
                <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                    <div className="flex items-center gap-3">
                        <div style={{
                            width: '36px', height: '36px', borderRadius: 'var(--radius-lg)',
                            background: 'var(--primary-gradient)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontWeight: 700, fontSize: 'var(--text-sm)',
                        }}>{staffInitials}</div>
                        <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{staff?.name ?? '…'}</div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{staff?.roleName ?? (staff && isStaffRole(staff.role) ? ROLE_LABEL[staff.role] : '')}</div>
                        </div>
                    </div>
                </div>
            </aside>

            {/* Main Content */}
            <main className="admin-main">
                {/* Header */}
                <div className="flex items-center justify-between" style={{ marginBottom: '2rem' }}>
                    <div className="flex items-center">
                        <button className="admin-mobile-toggle" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button>
                        <div>
                            <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>
                                {sidebarItems.find(i => i.id === activeTab)?.label}
                            </h1>
                            <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>
                                {activeTab === 'overview' && 'Welcome to the admin panel'}
                                {activeTab === 'applications' && 'Review and manage BNPL applications'}
                                {activeTab === 'bikes' && 'Manage bike inventory'}
                                {activeTab === 'sales' && 'Allocate bikes by chassis, issue receipts and complete BNPL ownership'}
                                {activeTab === 'payments' && 'Statement of BNPL payments, outright purchases and BNPL plans'}
                                {activeTab === 'bank-accounts' && 'Bank accounts riders connected with Mono, and their balances'}
                                {activeTab === 'defaults' && 'Manage defaults and collections'}
                                {activeTab === 'reports' && 'View analytics and reports'}
                                {activeTab === 'users' && 'Manage customer accounts'}
                                {activeTab === 'reconciliation' && 'Monitor payment settlements and matching'}
                                {activeTab === 'compliance' && 'Verify customer identity documents'}
                                {activeTab === 'deletions' && 'Review customer account deletion requests'}
                                {activeTab === 'fleet' && 'Last known location of financed bikes'}
                                {activeTab === 'riders' && 'Confirm customers ride for a delivery or ride-hailing platform'}
                                {activeTab === 'notifications' && 'Send messages to customers in the app, by push, email or SMS'}
                                {activeTab === 'activity' && 'System audit trail and security logs'}
                                {activeTab === 'settings' && 'Staff and their roles: who sees which part of the dashboard'}
                                {activeTab === 'integrations' && 'API keys for verification, payments and messaging providers'}
                                {activeTab === 'loan-settings' && 'Payment frequency, interest, fees and savings for new BNPL plans'}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        <Link href="/dashboard" className="btn btn-ghost btn-sm">Customer View</Link>
                        <Link href="/" className="btn btn-outline btn-sm">🏠 Home</Link>
                    </div>
                </div>

                {/* ========== OVERVIEW TAB ========== */}
                {activeTab === 'overview' && (
                    <div className="animate-fade-in">
                        {/* Stats Cards */}
                        <div className="grid grid-4" style={{ gap: 'var(--space-4)', marginBottom: '2rem' }}>
                            {[
                                { icon: <Users size={22} />, label: 'Total Users', value: stats.totalUsers.toLocaleString(), note: `${stats.bikesInStock} bikes in stock`, bg: '#F0EBFF' },
                                { icon: <ClipboardList size={22} />, label: 'Active Loans', value: stats.activeLoans.toString(), note: `${stats.pendingApplications} application${stats.pendingApplications === 1 ? '' : 's'} waiting`, bg: 'var(--info-bg)' },
                                { icon: <Wallet size={22} />, label: 'Total Revenue', value: formatNaira(stats.totalRevenue), note: 'Payments received', bg: 'var(--success-bg)' },
                                { icon: <AlertTriangle size={22} />, label: 'Default Rate', value: `${stats.defaultRate}%`, note: 'Of decided plans', bg: 'var(--danger-bg)' },
                            ].map(s => (
                                <div key={s.label} className="stat-card">
                                    <div className="stat-icon" style={{ background: s.bg }}>{s.icon}</div>
                                    <div className="stat-value">{s.value}</div>
                                    <div className="stat-label">{s.label}</div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.25rem' }}>{s.note}</div>
                                </div>
                            ))}
                        </div>

                        <div className="grid-cols-2-1" style={{ marginBottom: '2rem' }}>
                            {/* Revenue Chart (simplified bar chart) */}
                            <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '1.5rem' }}>Monthly Revenue</h3>
                                <div className="flex items-end gap-3" style={{ height: '200px' }}>
                                    {stats.monthlyRevenue.length === 0 && <div style={{ color: 'var(--gray-500)', margin: 'auto' }}>No payments yet.</div>}
                                    {stats.monthlyRevenue.map(m => {
                                        const maxRev = Math.max(1, ...stats.monthlyRevenue.map(x => x.revenue));
                                        const height = (m.revenue / maxRev) * 100;
                                        return (
                                            <div key={m.month} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.375rem' }}>
                                                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--gray-600)' }}>
                                                    {m.revenue >= 1_000_000 ? `₦${(m.revenue / 1_000_000).toFixed(1)}M` : m.revenue >= 1000 ? `₦${Math.round(m.revenue / 1000)}K` : `₦${m.revenue}`}
                                                </div>
                                                <div style={{
                                                    width: '100%', height: `${height}%`, minHeight: '20px',
                                                    background: 'var(--primary-gradient)', borderRadius: 'var(--radius-md) var(--radius-md) 0 0',
                                                    transition: 'height 0.5s ease',
                                                }} />
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{m.month}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Loans by Status */}
                            <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '1.5rem' }}>Loans by Status</h3>
                                <div className="flex flex-col gap-3">
                                    {stats.loansByStatus.map((l: any) => {
                                        const total = stats.loansByStatus.reduce((a: number, b: any) => a + b.count, 0);
                                        const pct = (l.count / total) * 100;
                                        const color = l.status === 'Active' ? 'var(--success)' : l.status === 'Pending' ? 'var(--warning)' : l.status === 'Completed' ? 'var(--info)' : l.status === 'Defaulted' ? 'var(--danger)' : 'var(--gray-400)';
                                        return (
                                            <div key={l.status}>
                                                <div className="flex justify-between" style={{ fontSize: 'var(--text-sm)', marginBottom: '0.25rem' }}>
                                                    <span>{l.status}</span>
                                                    <span style={{ fontWeight: 600 }}>{l.count}</span>
                                                </div>
                                                <div style={{ height: '6px', background: 'var(--gray-200)', borderRadius: 'var(--radius-full)' }}>
                                                    <div style={{ height: '100%', width: `${pct}%`, background: color, borderRadius: 'var(--radius-full)', transition: 'width 0.5s' }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {/* Recent Activity */}
                        <div className="card card-elevated" style={{ borderRadius: 'var(--radius-2xl)', overflow: 'hidden' }}>
                            <div style={{ padding: 'var(--space-5) var(--space-6)' }}>
                                <h3 style={{ fontWeight: 700 }}>Recent Activity</h3>
                            </div>
                            <div className="table-container" style={{ border: 'none', borderRadius: 0 }}>
                                <table className="table">
                                    <thead>
                                        <tr><th>User</th><th>Action</th><th>Details</th><th>Time</th></tr>
                                    </thead>
                                    <tbody>
                                        {auditLogs.slice(0, activityShown).map(log => (
                                            <tr key={log.id}>
                                                <td style={{ fontWeight: 600 }}>{log.user?.firstName} {log.user?.lastName}</td>
                                                <td><span className="badge badge-primary">{log.action.replace(/_/g, ' ')}</span></td>
                                                <td style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{log.details}</td>
                                                <td style={{ whiteSpace: 'nowrap' }}>{timeAgo(log.createdAt)}</td>
                                            </tr>
                                        ))}
                                        {auditLogs.length === 0 && <tr><td colSpan={4} style={{ color: 'var(--gray-500)', padding: '1.25rem' }}>No activity yet.</td></tr>}
                                    </tbody>
                                </table>
                            </div>
                            {auditLogs.length > 0 && (
                                <div className="flex items-center justify-between" style={{ padding: 'var(--space-4) var(--space-6)', borderTop: '1px solid var(--gray-100)', gap: '0.75rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Showing {Math.min(activityShown, auditLogs.length)} of {auditLogs.length}</span>
                                    <div className="flex" style={{ gap: '0.5rem' }}>
                                        {activityShown > 10 && <button className="btn btn-sm btn-ghost" onClick={() => setActivityShown(10)}>Show less</button>}
                                        {activityShown < auditLogs.length
                                            ? <button className="btn btn-sm btn-outline" onClick={() => setActivityShown((n) => n + 20)}>View more</button>
                                            : staff && allowed(staff, 'activity') && <button className="btn btn-sm btn-outline" onClick={() => setActiveTab('activity')}>Open all audit logs</button>}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {detailsLoanId && (
                    <ApplicationDetails loanId={detailsLoanId} onClose={() => setDetailsLoanId(null)}
                        showMonoProfile={staff?.role === 'super_admin'}
                        onAccountAction={staff && (ACCOUNT_ACTION_ROLES as string[]).includes(staff.role) ? (userId, action) => setAccountAction({ userId, action }) : undefined} />
                )}
                {monoUser && (
                    <div role="dialog" aria-modal="true" onClick={() => setMonoUser(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
                        <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(640px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--white)', padding: 'var(--space-6)', boxShadow: '-8px 0 30px rgba(0,0,0,0.12)' }}>
                            <div className="flex items-start justify-between" style={{ marginBottom: '1.25rem' }}>
                                <div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Everything Mono holds (super admin)</div>
                                    <h2 className="flex items-center" style={{ gap: 10, fontSize: 'var(--text-xl)', fontWeight: 800 }}><UserAvatar userId={monoUser.id} name={monoUser.name} size={40} />{monoUser.name || 'Customer'}</h2>
                                </div>
                                <button className="btn btn-ghost btn-sm" onClick={() => setMonoUser(null)} aria-label="Close"><X size={18} /></button>
                            </div>
                            <MonoProfile userId={monoUser.id} />
                        </div>
                    </div>
                )}
                {accountAction && (
                    <AccountActionModal userId={accountAction.userId} action={accountAction.action} onClose={() => setAccountAction(null)}
                        onDone={async () => {
                            setAccountAction(null);
                            setDetailsLoanId(null);
                            fetchUserList();
                            const l = await fetch('/api/loans').then(r => r.json()).catch(() => null);
                            setLoans(Array.isArray(l?.data) ? l.data : []);
                        }} />
                )}
                {approveLoanId && (
                    <ApproveLoanModal
                        loanId={approveLoanId}
                        onClose={() => setApproveLoanId(null)}
                        onApproved={async () => {
                            setApproveLoanId(null);
                            const l = await fetch('/api/loans').then(r => r.json()).catch(() => null);
                            setLoans(Array.isArray(l?.data) ? l.data : []);
                        }}
                    />
                )}

                {/* ========== APPLICATIONS TAB ========== */}
                {activeTab === 'applications' && (
                    <div className="animate-fade-in">
                        <div className="flex gap-2" style={{ marginBottom: '1.5rem', flexWrap: 'wrap' }}>
                            {APP_FILTERS.map(f => {
                                const inStatus = f.statuses ? loans.filter(l => (f.statuses as readonly string[]).includes(l.status)) : loans;
                                const count = 'accepted' in f && f.accepted ? inStatus.filter(l => !!l.offerAccepted).length : inStatus.length;
                                const on = appFilter === f.label;
                                return (
                                    <button key={f.label} className="btn btn-sm" onClick={() => setAppFilter(f.label)} style={{
                                        background: on ? 'var(--primary)' : 'var(--white)',
                                        color: on ? 'var(--white)' : 'var(--gray-700)',
                                        border: '1px solid var(--gray-200)',
                                    }}>
                                        {f.label} ({count})
                                    </button>
                                );
                            })}
                            <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }}
                                onClick={() => setOpenLoans(openLoans.size ? new Set() : new Set(visibleLoans.map((l) => l.id)))}>
                                {openLoans.size ? 'Collapse all' : 'Expand all'}
                            </button>
                        </div>

                        <div className="flex flex-col gap-4">
                            {visibleLoans.length === 0 && <div style={{ color: 'var(--gray-500)', textAlign: 'center', padding: '2rem' }}>{loans.length === 0 ? 'No BNPL applications yet.' : `No ${appFilter.toLowerCase()} applications.`}</div>}
                            {visibleLoans.map(loan => {
                                const uName = loan.user ? `${loan.user.firstName} ${loan.user.lastName}`.trim() : loan.personalInfo ? `${loan.personalInfo.firstName} ${loan.personalInfo.lastName}` : (loan.userName || 'Applicant');
                                // Phone sign-ups have a placeholder email: show their phone instead.
                                const uEmail = [loan.user?.email && !/@phone\.dandoev\./.test(loan.user.email) ? loan.user.email : null, loan.user?.phone].filter(Boolean).join(' · ') || loan.personalInfo?.email || loan.userEmail || 'No contact';
                                return (
                                <div key={loan.id} className="card card-elevated" style={{ padding: openLoans.has(loan.id) ? 'var(--space-6)' : 'var(--space-4) var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                                    <div className="flex items-start justify-between" role="button" tabIndex={0} aria-expanded={openLoans.has(loan.id)}
                                        onClick={() => toggleLoan(loan.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleLoan(loan.id); } }}
                                        style={{ marginBottom: openLoans.has(loan.id) ? '1rem' : '0.5rem', cursor: 'pointer' }}>
                                        <div className="flex items-center gap-4">
                                            <UserAvatar userId={loan.userId ?? loan.user?.id} name={uName} size={48} />
                                            <div>
                                                <div style={{ fontWeight: 700 }}>{uName}</div>
                                                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>{uEmail}</div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            {loan.offerAccepted && ['pending', 'under_review'].includes(loan.status) && (
                                                <span className="badge badge-success" title={`Accepted ${new Date(loan.offerAccepted.at).toLocaleString('en-NG')}`}>✓ Accepted your plan · ready to approve</span>
                                            )}
                                            <span className={`badge ${getStatusColor(loan.status)}`}>{capitalize(loan.status)}</span>
                                            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--primary)', fontWeight: 600, whiteSpace: 'nowrap' }}>{openLoans.has(loan.id) ? '▴ Hide details' : '▾ Show details'}</span>
                                        </div>
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '1rem', marginBottom: '1rem' }}>
                                        {[
                                            { label: 'Bike', value: loan.bike?.name || loan.bikeName || 'Unknown Bike' },
                                            { label: 'Loan Total', value: formatNaira(loan.totalAmount || loan.loanAmount || 0) },
                                            { label: 'Tenure', value: `${loan.tenure || 'N/A'} months` },
                                            { label: 'Delivery', value: loan.deliveryType === 'pickup' ? 'Pick Up' : (loan.deliveryState || 'N/A') },
                                            { label: 'Risk Score', value: loan.riskScore ? `${loan.riskScore}/100` : '—' },
                                        ].map(d => (
                                            <div key={d.label}>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.125rem' }}>{d.label}</div>
                                                <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{d.value}</div>
                                            </div>
                                        ))}
                                    </div>

                                    {openLoans.has(loan.id) && (<>
                                    {/* Where they applied from vs the address they gave */}
                                    {(() => {
                                        const cp = loan.locationCheckpoints?.[0];
                                        if (!cp) {
                                            return <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>📍 Applicant did not share their location.</div>;
                                        }
                                        const km = cp.distanceFromStatedKm;
                                        const tone = cp.addressCheck === 'far' ? 'danger' : cp.addressCheck === 'same_area' ? 'warning' : cp.addressCheck === 'match' ? 'success' : 'default';
                                        const text =
                                            cp.addressCheck === 'match' ? `Applied ${km} km from their stated address`
                                            : cp.addressCheck === 'same_area' ? `Applied ${km} km from their stated address (same area)`
                                            : cp.addressCheck === 'far' ? `Applied ${km} km from their stated address — check`
                                            : cp.addressCheck === 'not_found' ? 'Stated address could not be found on the map'
                                            : cp.addressCheck === 'error' ? 'Address check failed'
                                            : 'Address check pending';
                                        return (
                                            <div className="flex items-center gap-2" style={{ marginBottom: '0.75rem', flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}>
                                                <span className={`badge badge-${tone}`}>📍 {text}</span>
                                                {cp.statedPrecision === 'APPROXIMATE' && cp.addressCheck !== 'not_found' && (
                                                    <span style={{ color: 'var(--gray-500)' }}>(address only placed to the town)</span>
                                                )}
                                                <a href={`https://www.google.com/maps/dir/?api=1&origin=${cp.latitude},${cp.longitude}${cp.statedLatitude != null ? `&destination=${cp.statedLatitude},${cp.statedLongitude}` : `&destination=${cp.latitude},${cp.longitude}`}`}
                                                    target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>View on map</a>
                                                {(cp.addressCheck === 'error' || cp.addressCheck === 'not_found' || !cp.addressCheck) && (
                                                    <button className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)' }} onClick={async () => {
                                                        const res = await fetch(`/api/admin/location-checkpoints/${cp.id}/address-check`, { method: 'POST' });
                                                        if (!res.ok) { const e = await res.json().catch(() => ({})); alert(e.error || 'The address check failed again.'); }
                                                        const lRes = await fetch('/api/loans');
                                                        if (lRes.ok) { const d = await lRes.json(); setLoans(d.data || []); }
                                                    }}>Check again</button>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    <CreditChecksPanel
                                        loanId={loan.id}
                                        loanStatus={loan.status}
                                        checks={loan.creditChecks ?? []}
                                        affordability={loan.affordability ?? null}
                                        planMonthly={Number(loan.totalRepayable || 0) / Math.max(1, Number(loan.tenure || 1))}
                                        loanTenure={loan.tenure}
                                        maxAccounts={loan.maxBankAccounts ?? 3}
                                        onChanged={async () => {
                                            const lRes = await fetch('/api/loans');
                                            if (lRes.ok) { const d = await lRes.json(); setLoans(d.data || []); }
                                        }}
                                    />

                                    <LoanPlanPanel loan={loan} onChanged={async () => {
                                        const lRes = await fetch('/api/loans');
                                        if (lRes.ok) { const d = await lRes.json(); setLoans(d.data || []); }
                                    }} />

                                    <div className="flex items-center gap-3" style={{ marginBottom: '1rem' }}>
                                        <span className={`badge ${loan.kycVerified ? 'badge-success' : 'badge-warning'}`}>
                                            {loan.kycVerified ? '✓ KYC Verified' : '⏳ KYC Pending'}
                                        </span>
                                        <span className={`badge ${loan.guarantorsVerified ? 'badge-success' : 'badge-warning'}`}>
                                            {loan.guarantorsVerified ? '✓ Guarantors Verified' : '⏳ Guarantors Pending'}
                                        </span>
                                    </div>

                                    <GuarantorReview loanId={loan.id} onChange={async () => {
                                        const lRes = await fetch('/api/loans');
                                        if (lRes.ok) { const d = await lRes.json(); setLoans(d.data || []); }
                                    }} />

                                    <div style={{ display: 'flex', gap: '0.5rem', borderTop: '1px solid var(--gray-200)', paddingTop: '1rem' }}>
                                        <button 
                                            onClick={() => setApproveLoanId(loan.id)}
                                            className="btn btn-sm" style={{ background: 'var(--success)', color: 'var(--white)' }}>✓ Approve</button>
                                        <button 
                                            onClick={() => handleLoanAction(loan.id, 'reject')}
                                            className="btn btn-sm btn-danger">✕ Reject</button>
                                        <button className="btn btn-sm btn-outline">📄 Request Docs</button>
                                        <button className="btn btn-sm btn-ghost" onClick={() => setDetailsLoanId(loan.id)}>View Details</button>
                                        {['approved', 'active', 'completed'].includes(loan.status) && (
                                            <button className="btn btn-sm btn-outline" onClick={() => openInvoice(loan.id)}>🧾 Invoice</button>
                                        )}
                                        {staff && (ACCOUNT_ACTION_ROLES as string[]).includes(staff.role) && loan.user?.id && (
                                            <>
                                                <button className="btn btn-sm btn-outline" style={{ marginLeft: 'auto' }} onClick={() => setAccountAction({ userId: loan.user.id, action: 'reset_kyc' })}>↺ Reset KYC</button>
                                                <button className="btn btn-sm btn-outline" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }} onClick={() => setAccountAction({ userId: loan.user.id, action: 'delete' })}>🗑 Delete account</button>
                                            </>
                                        )}
                                    </div>
                                    </>)}
                                </div>
                            )})}
                        </div>
                    </div>
                )}

                {/* ========== BIKES TAB ========== */}
                {activeTab === 'bikes' && (
                    <div className="animate-fade-in">
                        <div className="flex items-center justify-between" style={{ marginBottom: '1.5rem' }}>
                            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                                {loadingBikes ? 'Loading...' : `${bikes.length} bikes in inventory`}
                            </span>
                            <button className="btn btn-primary btn-sm" onClick={() => { setSelectedBike(null); setIsModalOpen(true); }}>+ Add New Bike</button>
                        </div>
                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th>Bike</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th>BNPL</th><th>Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {bikes.length === 0 && !loadingBikes && <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--gray-400)' }}>No bikes found</td></tr>}
                                    {bikes.map(bike => (
                                        <tr key={bike.id}>
                                            <td>
                                                <div className="flex items-center gap-3">
                                                    <button type="button" onClick={() => { setSelectedBike(bike); setIsModalOpen(true); }} title={bike.images?.length ? 'Change photos' : 'Add a photo'}
                                                        style={{ width: '56px', height: '44px', borderRadius: 'var(--radius-lg)', background: 'var(--gray-100)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', border: bike.images?.length ? 'none' : '1px dashed var(--gray-300)', cursor: 'pointer', padding: 0, flexShrink: 0 }}>
                                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                                        {bike.images?.[0] ? <img src={bike.images[0]} alt={bike.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : <Bike size={18} color='var(--primary)' />}
                                                    </button>
                                                    <div>
                                                        <div style={{ fontWeight: 600 }}>{bike.name}</div>
                                                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{bike.brand} {bike.model}</div>
                                                        {!bike.images?.length && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--warning)' }}>No photo yet</div>}
                                                    </div>
                                                </div>
                                            </td>
                                            <td>{bike.category || 'N/A'}</td>
                                            <td style={{ fontWeight: 600 }}>{formatNaira(bike.price)}</td>
                                            <td>
                                                <div style={{ fontWeight: 600 }}>{bike.stockQuantity} available</div>
                                                {/* What is holding the rest: unpaid orders and payment-plan applications reserve bikes. */}
                                                {bike.held && (bike.held.unpaidOrderBikes || bike.held.applicationsUnderReview || bike.held.approvedAwaitingHandover) ? (
                                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', lineHeight: 1.5 }}>
                                                        Reserved:
                                                        {bike.held.unpaidOrderBikes ? <div>{bike.held.unpaidOrderBikes} by unpaid order{bike.held.unpaidOrders === 1 ? '' : 's'}</div> : null}
                                                        {bike.held.applicationsUnderReview ? <div>{bike.held.applicationsUnderReview} by application{bike.held.applicationsUnderReview === 1 ? '' : 's'} under review</div> : null}
                                                        {bike.held.approvedAwaitingHandover ? <div>{bike.held.approvedAwaitingHandover} approved, awaiting handover</div> : null}
                                                    </div>
                                                ) : null}
                                            </td>
                                            <td><span className={`badge ${getStatusColor(bike.availability)}`}>{capitalize(bike.availability.replace(/_/g, ' '))}</span></td>
                                            <td>{bike.bnplEligible ? <span className="badge badge-success">Yes</span> : <span className="badge badge-default">No</span>}</td>
                                            <td>
                                                <div className="flex gap-1">
                                                    <button onClick={() => { setSelectedBike(bike); setIsModalOpen(true); }} className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)' }}>Edit</button>
                                                    <button onClick={() => { setSelectedBike(bike); setIsModalOpen(true); }} className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)' }}>Photos ({bike.images?.length ?? 0})</button>
                                                    <button onClick={async () => {
                                                        if (confirm('Are you sure you want to delete this bike?')) {
                                                            await fetch(`/api/admin/bikes/${bike.id}`, { method: 'DELETE' });
                                                            fetchBikes();
                                                        }
                                                    }} className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)' }}>Delete</button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* ========== PAYMENTS TAB ========== */}
                {activeTab === 'payments' && <RecordsPanel />}
                {activeTab === 'bank-accounts' && <MonoAccountsPanel onOpenApplication={(id) => setDetailsLoanId(id)} />}

                {/* ========== DEFAULTS TAB ========== */}
                {activeTab === 'defaults' && (
                    <div className="animate-fade-in">
                        <div className="grid grid-4" style={{ gap: 'var(--space-4)', marginBottom: '2rem' }}>
                            {[
                                { icon: <AlertTriangle size={18} />, label: 'Overdue Total', value: delinquentData.repayments.length.toString(), bg: 'var(--warning-bg)' },
                                { icon: <Wallet size={18} />, label: 'Value At Risk', value: formatNaira(delinquentData.totalAtRisk), bg: 'var(--danger-bg)' },
                                { icon: <Mail size={18} />, label: 'Reminders Sent', value: '28', bg: 'var(--info-bg)' },
                                { icon: <Scale size={18} />, label: 'Legal Cases', value: '1', bg: '#F0EBFF' },
                            ].map(s => (
                                <div key={s.label} className="stat-card">
                                    <div className="stat-icon" style={{ background: s.bg }}>{s.icon}</div>
                                    <div className="stat-value">{s.value}</div>
                                    <div className="stat-label">{s.label}</div>
                                </div>
                            ))}
                        </div>

                        {delinquentData.repayments.length > 0 && (
                            <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)', marginBottom: '2rem' }}>
                                <table className="table">
                                    <thead>
                                        <tr><th>User</th><th>Bike</th><th>Amount Due</th><th>Days Overdue</th><th>Actions</th></tr>
                                    </thead>
                                    <tbody>
                                        {delinquentData.repayments.map(r => (
                                            <tr key={r.repaymentId}>
                                                <td style={{ fontWeight: 600 }}><div className="flex items-center" style={{ gap: 8 }}><UserAvatar userId={r.userId ?? r.user?.id} name={`${r.user.firstName} ${r.user.lastName}`} size={32} />{r.user.firstName} {r.user.lastName}</div></td>
                                                <td>{r.bike.name}</td>
                                                <td style={{ fontWeight: 700, color: 'var(--danger)' }}>{formatNaira(r.amount - r.amountPaid)}</td>
                                                <td><span className="badge badge-warning">{r.daysOverdue} days</span></td>
                                                <td>
                                                    <div className="flex gap-2">
                                                        <button 
                                                            onClick={async () => {
                                                                if (!confirm('Attempt matching record to card auto debit?')) return;
                                                                const res = await fetch(`/api/admin/repayments/${r.repaymentId}/collect`, { method: 'POST' });
                                                                if (res.ok) fetchDelinquent();
                                                            }}
                                                            className="btn btn-primary btn-sm">Collect Now</button>
                                                        <button className="btn btn-ghost btn-sm" onClick={async () => {
                                                            const overrideReason = prompt('Enter offline clear setup reason:');
                                                            if (overrideReason) {
                                                               await fetch(`/api/admin/repayments/${r.repaymentId}/reconcile`, {
                                                                  method: 'POST',
                                                                  body: JSON.stringify({ overrideReason })
                                                               });
                                                               fetchDelinquent();
                                                            }
                                                        }}>Offline Clear</button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                            <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Collections Actions</h3>
                            <div className="flex flex-col gap-4">
                                {[
                                    { type: 'SMS Reminder', desc: 'Send automated SMS reminders to overdue accounts', icon: <MessageSquare size={18} /> },
                                    { type: 'Email Notice', desc: 'Send formal notice email with payment link', icon: <Mail size={18} /> },
                                    { type: 'WhatsApp', desc: 'Send WhatsApp reminder with payment details', icon: <MessageSquare size={18} /> },
                                    { type: 'Guarantor Notice', desc: 'Notify guarantors of overdue accounts', icon: <UserCheck size={18} /> },
                                    { type: 'Account Suspension', desc: 'Suspend customer account and activate immobilizer', icon: <Lock size={18} /> },
                                    { type: 'Legal Escalation', desc: 'Flag for legal action — send demand letter', icon: <Scale size={18} /> },
                                ].map(action => (
                                    <div key={action.type} className="flex items-center gap-4" style={{ padding: '1rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-xl)' }}>
                                        <div className="flex items-center justify-center" style={{ width: '40px', height: '40px', borderRadius: 'var(--radius-lg)', background: 'var(--gray-100)', color: 'var(--primary)' }}>{action.icon}</div>
                                        <div style={{ flex: 1 }}>
                                            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{action.type}</div>
                                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{action.desc}</div>
                                        </div>
                                        <button className="btn btn-outline btn-sm">Execute</button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {/* ========== REPORTS TAB ========== */}
                {activeTab === 'reports' && (
                    <div className="animate-fade-in">
                        <div className="grid grid-2" style={{ gap: 'var(--space-6)', marginBottom: '2rem' }}>
                            {/* Top selling bikes */}
                            <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '1.5rem' }}>Top Selling Bikes</h3>
                                <div className="flex flex-col gap-3">
                                    {stats.topBikes.length === 0 && <div style={{ color: 'var(--gray-500)' }}>No bikes sold yet.</div>}
                                    {stats.topBikes.map((bike, i) => {
                                        const maxSales = Math.max(1, ...stats.topBikes.map(b => b.sales));
                                        return (
                                            <div key={bike.name}>
                                                <div className="flex justify-between" style={{ fontSize: 'var(--text-sm)', marginBottom: '0.375rem' }}>
                                                    <span className="flex items-center gap-2">
                                                        <span style={{ fontWeight: 700, color: 'var(--primary)', width: '1.25rem' }}>{i + 1}.</span>
                                                        {bike.name}
                                                    </span>
                                                    <span style={{ fontWeight: 600 }}>{bike.sales} sold</span>
                                                </div>
                                                <div style={{ height: '8px', background: 'var(--gray-200)', borderRadius: 'var(--radius-full)' }}>
                                                    <div style={{
                                                        height: '100%', width: `${(bike.sales / maxSales) * 100}%`,
                                                        background: i === 0 ? 'var(--primary-gradient)' : i === 1 ? 'var(--accent)' : 'var(--gray-400)',
                                                        borderRadius: 'var(--radius-full)',
                                                    }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Key Metrics */}
                            <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '1.5rem' }}>Key Metrics</h3>
                                <div className="flex flex-col gap-4">
                                    {(() => {
                                        // From /api/admin/stats: worked out from the records. "—" = not enough data yet.
                                        const m = adminStats?.metrics;
                                        const dash = '—';
                                        const SAVING_TYPES: Record<string, string> = { daily: 'daily', weekly: 'weekly', monthly: 'monthly', custom: 'custom' };
                                        const types = m?.savings?.byType ? Object.entries(m.savings.byType as Record<string, number>).map(([k, n]) => `${n} ${SAVING_TYPES[k] ?? k}`).join(', ') : '';
                                        const rows: { label: string; value: string; hint?: string; icon: ReactNode }[] = [
                                            { label: 'Average Loan Size', value: m?.averageLoanSize != null ? formatNaira(m.averageLoanSize) : dash, hint: 'Approved, running, finished and defaulted plans', icon: <Wallet size={16} /> },
                                            { label: 'Average Tenure', value: m?.averageTenureMonths != null ? `${m.averageTenureMonths} months` : dash, icon: <Calendar size={16} /> },
                                            { label: 'Approval Rate', value: m?.approvalRatePercent != null ? `${m.approvalRatePercent}%` : dash, hint: m ? `Of ${m.decidedApplications} decided applications` : undefined, icon: <CheckCircle size={16} /> },
                                            { label: 'On-Time Payment Rate', value: m?.onTimePaymentPercent != null ? `${m.onTimePaymentPercent}%` : dash, hint: m ? `Of ${m.paymentsDue} payments due so far` : undefined, icon: <Clock size={16} /> },
                                            { label: 'Average Risk Score', value: m?.averageRiskScore != null ? `${m.averageRiskScore}/100` : dash, icon: <BarChart2 size={16} /> },
                                            { label: 'Optional Savings Plans', value: m?.savings ? `${m.savings.applicationsWithPlan} of ${m.savings.applications}${m.savings.percentOfApplications != null ? ` (${m.savings.percentOfApplications}%)` : ''}` : dash, hint: types ? `Applications that chose one: ${types}` : 'Applications that chose a savings plan', icon: <PiggyBank size={16} /> },
                                            { label: 'Planned Savings / Month', value: m?.savings ? formatNaira(m.savings.plannedMonthly) : dash, hint: 'On open and running plans', icon: <PiggyBank size={16} /> },
                                            { label: 'Savings Held (locked)', value: m?.savings ? formatNaira(m.savings.lockedTotal) : dash, hint: m?.savings ? `${m.savings.customersSaving} customers saving` : undefined, icon: <Lock size={16} /> },
                                        ];
                                        return rows.map(r => (
                                            <div key={r.label} className="flex items-center justify-between" style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)' }}>
                                                <span className="flex items-center gap-2" style={{ fontSize: 'var(--text-sm)' }}>
                                                    <span style={{ color: 'var(--primary)' }}>{r.icon}</span>
                                                    <span>{r.label}{r.hint ? <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{r.hint}</span> : null}</span>
                                                </span>
                                                <span style={{ fontWeight: 700 }}>{r.value}</span>
                                            </div>
                                        ));
                                    })()}
                                </div>
                            </div>
                        </div>

                        {/* Export Actions */}
                        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                            <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Export Reports</h3>
                            <div className="flex gap-3 flex-wrap">
                                <button onClick={() => window.open('/api/admin/reports/export?type=loans')} className="btn btn-outline btn-sm flex items-center justify-center gap-1"><BarChart2 size={14} /> Active Loans (CSV)</button>
                                <button onClick={() => window.open('/api/admin/reports/export?type=repayments')} className="btn btn-outline btn-sm flex items-center justify-center gap-1"><TrendingUp size={14} /> Repayments (CSV)</button>
                                <button onClick={() => window.open('/api/admin/reports/export?type=users')} className="btn btn-outline btn-sm flex items-center justify-center gap-1"><Users size={14} /> Customer Data (CSV)</button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ========== USERS TAB ========== */}
                {activeTab === 'users' && (
                    <div className="animate-fade-in">
                        <div className="grid grid-3" style={{ gap: 'var(--space-4)', marginBottom: '2rem' }}>
                            {[
                                { icon: '👥', label: 'Customers', value: userSummary?.customers, bg: '#F0EBFF' },
                                { icon: '✅', label: 'On a BNPL plan', value: userSummary?.bnplActive, bg: 'var(--success-bg)' },
                                { icon: '🔴', label: 'Suspended', value: userSummary?.suspended, bg: 'var(--danger-bg)' },
                            ].map(s => (
                                <div key={s.label} className="stat-card">
                                    <div className="stat-icon" style={{ background: s.bg }}>{s.icon}</div>
                                    <div className="stat-value">{s.value ?? '…'}</div>
                                    <div className="stat-label">{s.label}</div>
                                </div>
                            ))}
                        </div>
                        <div className="flex items-center" style={{ gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                            <input className="form-input" style={{ maxWidth: 360 }} value={userSearch} onChange={(e) => setUserSearch(e.target.value)} placeholder="Search name, phone or email…" />
                            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                                Showing {userList.filter(u => !userSearch.trim() || `${u.firstName} ${u.lastName} ${u.phone ?? ''} ${u.email ?? ''}`.toLowerCase().includes(userSearch.trim().toLowerCase())).length} of {userList.length} accounts{userSummary ? ` (${userSummary.staff} staff)` : ''}
                            </span>
                        </div>
                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                            <table className="table">
                                <thead>
                                    <tr><th>Name</th><th>Email</th><th>Phone</th><th>Status</th><th>Role</th><th>Joined</th><th>Actions</th></tr>
                                </thead>
                                <tbody>
                                    {userList.filter(u => !userSearch.trim() || `${u.firstName} ${u.lastName} ${u.phone ?? ''} ${u.email ?? ''}`.toLowerCase().includes(userSearch.trim().toLowerCase())).map(u => (
                                        <tr key={u.id}>
                                            <td style={{ fontWeight: 600 }}><div className="flex items-center" style={{ gap: 8 }}><UserAvatar userId={u.id} name={`${u.firstName} ${u.lastName}`} size={32} />{u.firstName} {u.lastName}</div></td>
                                            <td>{u.email ?? <span style={{ color: 'var(--gray-400)' }}>Phone sign-up</span>}</td>
                                            <td>{u.phone}</td>
                                            <td><span className={`badge ${getStatusColor(u.customerStatus)}`}>{capitalize(u.customerStatus)}</span></td>
                                            <td>{u.role === 'customer' ? 'Customer' : <span className="badge badge-info">{isStaffRole(u.role) ? ROLE_LABEL[u.role as StaffRole] : u.role}</span>}</td>
                                            <td>{formatDate(u.createdAt)}</td>
                                            <td>
                                                {staff && (ACCOUNT_ACTION_ROLES as string[]).includes(staff.role) && u.role === 'customer' ? (
                                                    <div className="flex" style={{ gap: 4 }}>
                                                        {staff.role === 'super_admin' && <button className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)' }} onClick={() => setMonoUser({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim() })}>Mono data</button>}
                                                        <button className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)' }} onClick={() => setAccountAction({ userId: u.id, action: 'reset_kyc' })}>Reset KYC</button>
                                                        <button className="btn btn-ghost btn-sm" style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)' }} onClick={() => setAccountAction({ userId: u.id, action: 'delete' })}>Delete</button>
                                                    </div>
                                                ) : <span style={{ color: 'var(--gray-400)', fontSize: 'var(--text-xs)' }}>—</span>}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* ---- Sign-in activity ---- */}
                        <div className="flex justify-between items-center" style={{ marginTop: '2rem', marginBottom: '1rem', gap: '1rem', flexWrap: 'wrap' }}>
                            <div>
                                <h3 style={{ fontWeight: 700 }}>Sign-in activity</h3>
                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Approximate location from IP address. Sign-ins from outside Nigeria are flagged.</p>
                            </div>
                            <label className="flex items-center gap-2" style={{ fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                                <input id="signin-flagged-only" type="checkbox" checked={flaggedOnly} onChange={e => setFlaggedOnly(e.target.checked)} />
                                Flagged only
                            </label>
                        </div>
                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                            <table className="table">
                                <thead>
                                    <tr><th>When</th><th>Customer</th><th>Channel</th><th>Location</th><th>IP address</th><th>Flag</th></tr>
                                </thead>
                                <tbody>
                                    {signInEvents.length === 0 && (
                                        <tr><td colSpan={6} className="text-center text-gray-400" style={{ padding: '1.5rem' }}>{flaggedOnly ? 'No flagged sign-ins.' : 'No sign-ins recorded yet.'}</td></tr>
                                    )}
                                    {signInEvents.map((e: any) => (
                                        <tr key={e.id}>
                                            <td>{timeAgo(e.createdAt)}</td>
                                            <td style={{ fontWeight: 600 }}>{e.user.firstName} {e.user.lastName}<div style={{ fontWeight: 400, fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{e.user.email}</div></td>
                                            <td>{capitalize(e.channel)}</td>
                                            <td>{[e.city, e.region, e.country].filter(Boolean).join(', ') || 'Unknown'}</td>
                                            <td style={{ fontFamily: 'monospace', fontSize: 'var(--text-xs)' }}>{e.ipAddress || '—'}</td>
                                            <td>{e.flagged ? <span className="badge badge-danger">{e.flagReason}</span> : <span className="badge badge-success">Normal</span>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* ========== RECONCILIATION TAB ========== */}
                {activeTab === 'reconciliation' && (
                    <div className="animate-fade-in">
                        <div className="grid grid-2" style={{ gap: '1.5rem', marginBottom: '2rem' }}>
                            <div className="card card-elevated" style={{ padding: '1.5rem' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Matching Logs</h3>
                                <div className="flex flex-col gap-2">
                                    {(reconData?.logs || []).map((log: any) => (
                                        <div key={log.id} style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <div>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{formatDate(log.startedAt)}</div>
                                                <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>Matched {log.totalMatched}/{log.totalProcessed}</div>
                                            </div>
                                            <span className={`badge ${log.totalFlagged > 0 ? 'badge-danger' : 'badge-success'}`}>
                                                {log.totalFlagged} Flags
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                            <div className="card card-elevated" style={{ padding: '1.5rem' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Recent Settlements</h3>
                                <div className="flex flex-col gap-2">
                                    {(reconData?.settlements || []).map((s: any) => (
                                        <div key={s.id} style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <div>
                                                <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{formatNaira(s.amount)}</div>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{s.provider.toUpperCase()} • {formatDate(s.payoutDate)}</div>
                                            </div>
                                            <span className="badge badge-primary">{s.status}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* ========== COMPLIANCE TAB ========== */}
                {activeTab === 'compliance' && (
                    <div className="animate-fade-in">
                        {/* ---- BVN checks needing a person ---- */}
                        <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>BVN checks needing review ({bvnReviews.length})</h3>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                            The customer entered the correct code, but their details don&apos;t match the BVN record or the BVN is watch-listed.
                        </p>
                        <div className="flex flex-col gap-3" style={{ marginBottom: '2rem' }}>
                            {bvnReviews.length === 0 && <div className="text-center py-6 text-gray-400">No BVN checks waiting.</div>}
                            {bvnReviews.map((v: any) => (
                                <div key={v.id} className="card card-elevated" style={{ padding: '1.25rem 1.5rem' }}>
                                    <div className="flex justify-between items-start" style={{ gap: '1rem', flexWrap: 'wrap' }}>
                                        <div style={{ fontSize: 'var(--text-sm)' }}>
                                            <div className="flex items-center" style={{ gap: 8, fontWeight: 700, fontSize: 'var(--text-base)' }}><UserAvatar userId={v.userId ?? v.user?.id} name={`${v.user.firstName} ${v.user.lastName}`} size={32} />{v.user.firstName} {v.user.lastName}</div>
                                            <div style={{ color: 'var(--gray-500)' }}>{v.user.email} · BVN ending {v.bvnLast4}</div>
                                            <div style={{ marginTop: '0.5rem' }}>Name on BVN: <strong>{v.bvnFullName || 'Not returned'}</strong> {v.nameMatched === false && <span className="badge badge-danger">No match</span>}</div>
                                            <div>Date of birth on BVN: <strong>{v.bvnDob || 'Not returned'}</strong> {v.dobMatched === false && <span className="badge badge-danger">No match</span>}</div>
                                            {v.ninMatched === false && <div><span className="badge badge-danger">NIN does not match BVN</span></div>}
                                            {v.watchListed && <div><span className="badge badge-danger">BVN is watch-listed</span></div>}
                                            {v.failureReason && <div style={{ color: 'var(--gray-500)', marginTop: '0.25rem' }}>Reason: {v.failureReason}</div>}
                                        </div>
                                        <div className="flex gap-2">
                                            <button className="btn btn-success btn-sm" onClick={() => {
                                                if (confirm(`Mark ${v.user.firstName} ${v.user.lastName}'s BVN as verified?`)) reviewBvn(v.id, 'approve');
                                            }}>Approve</button>
                                            <button className="btn btn-danger btn-sm" onClick={() => {
                                                const notes = prompt('Reason for rejecting:');
                                                if (notes) reviewBvn(v.id, 'reject', notes);
                                            }}>Reject</button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* ---- Mono address checks needing a person ---- */}
                        <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Address checks needing review ({addressReviews.length})</h3>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                            Mono only partly matched the address, or could not verify it against the electricity meter.
                        </p>
                        <div className="flex flex-col gap-3" style={{ marginBottom: '2rem' }}>
                            {addressReviews.length === 0 && <div className="text-center py-6 text-gray-400">No address checks waiting.</div>}
                            {addressReviews.map((a: any) => (
                                <div key={a.id} className="card card-elevated" style={{ padding: '1.25rem 1.5rem' }}>
                                    <div className="flex justify-between items-start" style={{ gap: '1rem', flexWrap: 'wrap' }}>
                                        <div style={{ fontSize: 'var(--text-sm)', minWidth: 0 }}>
                                            <div className="flex items-center" style={{ gap: 8, fontWeight: 700, fontSize: 'var(--text-base)' }}><UserAvatar userId={a.userId ?? a.user?.id} name={`${a.user.firstName} ${a.user.lastName}`} size={32} />{a.user.firstName} {a.user.lastName}</div>
                                            <div style={{ color: 'var(--gray-500)' }}>{a.user.email}{a.user.phone ? ` · ${a.user.phone}` : ''}</div>
                                            <div style={{ marginTop: '0.5rem' }}>
                                                {[a.flatNumber && `Flat ${a.flatNumber}`, a.buildingNumber, a.street].filter(Boolean).join(' ')}, {a.city}{a.lga ? `, ${a.lga}` : ''}, {a.state}
                                            </div>
                                            {a.landmark && <div style={{ color: 'var(--gray-500)' }}>Landmark: {a.landmark}</div>}
                                            <div style={{ marginTop: '0.4rem' }}>
                                                <span className={`badge ${a.status === 'verified' ? 'badge-warning' : 'badge-danger'}`}>
                                                    {a.status === 'verified' ? 'Partial match' : a.status === 'not_verified' ? 'Not matched' : 'Link expired'}
                                                </span>
                                                {a.distanceMeters != null && <span style={{ marginLeft: '0.5rem', color: 'var(--gray-600)' }}>Phone was {Math.round(a.distanceMeters)} m from the address</span>}
                                            </div>
                                            {a.agentNotes?.length > 0 && (
                                                <ul style={{ margin: '0.5rem 0 0 1.25rem', listStyle: 'disc', color: 'var(--gray-700)' }}>
                                                    {a.agentNotes.map((n: string, i: number) => <li key={i}>{n}</li>)}
                                                </ul>
                                            )}
                                            <div className="flex gap-3" style={{ marginTop: '0.5rem', flexWrap: 'wrap' }}>
                                                {a.reportUrl && <a href={a.reportUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>Report</a>}
                                                {a.agentLatitude != null && a.agentLongitude != null && (
                                                    <a href={`https://www.google.com/maps?q=${a.agentLatitude},${a.agentLongitude}`} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>Where the phone was</a>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                                            <button className="btn btn-success btn-sm" onClick={() => {
                                                if (confirm(`Accept ${a.user.firstName}'s address as verified?`)) actOnAddress(a.id, 'approve');
                                            }}>Accept address</button>
                                            <button className="btn btn-danger btn-sm" onClick={() => {
                                                const notes = prompt('Reason (sent to the customer):');
                                                if (notes) actOnAddress(a.id, 'reject', notes);
                                            }}>Reject</button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* ---- Automatic face checks (Mono Prove) needing a person ---- */}
                        <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Face checks needing review ({smileReviews.length})</h3>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                            The face match was borderline or medium risk, or the NIMC name or date of birth doesn&apos;t match the customer&apos;s profile or BVN. Compare the selfie with the NIMC photo.
                        </p>
                        <div className="flex flex-col gap-3" style={{ marginBottom: '2rem' }}>
                            {smileReviews.length === 0 && <div className="text-center py-6 text-gray-400">No face checks waiting.</div>}
                            {smileReviews.map((j: any) => (
                                <div key={j.id} className="card card-elevated" style={{ padding: '1.25rem 1.5rem', display: 'flex', gap: '1.25rem', flexWrap: 'wrap' }}>
                                    <div style={{ width: 120, height: 140, borderRadius: 'var(--radius-lg)', overflow: 'hidden', background: 'var(--gray-100)', flex: 'none', display: 'grid', placeItems: 'center' }}>
                                        {j.customer.selfieUrl
                                            ? <img src={j.customer.selfieUrl} alt="Selfie" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                            : <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>No selfie</span>}
                                    </div>
                                    {j.idPhotoUrl && (
                                        <div style={{ width: 120, height: 140, borderRadius: 'var(--radius-lg)', overflow: 'hidden', background: 'var(--gray-100)', flex: 'none', position: 'relative' }}>
                                            <img src={j.idPhotoUrl} alt="NIMC photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                            <span style={{ position: 'absolute', bottom: 4, left: 4, fontSize: 10, background: 'rgba(0,0,0,0.6)', color: '#fff', padding: '1px 6px', borderRadius: 6 }}>NIMC</span>
                                        </div>
                                    )}
                                    <div style={{ flex: 1, minWidth: 220, fontSize: 'var(--text-sm)' }}>
                                        <div style={{ fontWeight: 700, fontSize: 'var(--text-base)' }}>{j.customer.name}</div>
                                        <div style={{ color: 'var(--gray-500)' }}>{j.customer.email} · {j.idType} ending {j.idNumberLast4}</div>
                                        <div style={{ marginTop: '0.5rem' }}>Name on NIMC: <strong>{j.nimcFullName || 'Not returned'}</strong> {j.nameMatched === false && <span className="badge badge-danger">Profile mismatch</span>} {j.bvnNameMatched === false && <span className="badge badge-danger">BVN mismatch</span>}</div>
                                        <div>Name on BVN: <strong>{j.customer.bvnName || '—'}</strong></div>
                                        <div>Date of birth — NIMC: <strong>{j.nimcDob || '—'}</strong> · BVN: <strong>{j.customer.bvnDob || '—'}</strong> {j.dobMatched === false && <span className="badge badge-danger">Mismatch</span>}</div>
                                        {j.faceConfidence != null && <div>Face match score: <strong>{j.faceConfidence}</strong>{j.faceThreshold != null && <> (pass mark {j.faceThreshold})</>}</div>}
                                        <div>Live selfie: {j.livenessPassed ? <span className="badge badge-success">Passed{j.livenessScore != null ? ` (score ${j.livenessScore})` : ''}</span> : <span className="badge badge-danger">Not passed</span>}</div>
                                        {j.reason && <div style={{ color: 'var(--gray-500)', marginTop: '0.25rem' }}>Mono reason: {String(j.reason).replace(/_/g, ' ')}</div>}
                                    </div>
                                    <div className="flex gap-2" style={{ alignItems: 'flex-start' }}>
                                        <button className="btn btn-success btn-sm" onClick={() => {
                                            if (confirm(`Approve face check for ${j.customer.name}?`)) reviewSmile(j.id, 'approve');
                                        }}>Approve</button>
                                        <button className="btn btn-danger btn-sm" onClick={() => {
                                            const notes = prompt('Reason for rejecting:');
                                            if (notes) reviewSmile(j.id, 'reject', notes);
                                        }}>Reject</button>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Identity documents</h3>
                        <div className="flex flex-col gap-4">
                            {kycDocs.length === 0 && <div className="text-center py-10 text-gray-400">No pending documents for review.</div>}
                            {kycDocs.map((doc: any) => (
                                <div key={doc.id} className="card card-elevated" style={{ padding: '1.5rem', display: 'flex', gap: '1.5rem' }}>
                                    <div style={{ width: '200px', height: '140px', background: 'var(--gray-100)', borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
                                        <img src={doc.fileUrl} alt="KYC Document" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <h4 style={{ fontWeight: 700 }}>{capitalize(doc.type.replace(/_/g, ' '))}</h4>
                                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                                                    <span className="flex items-center" style={{ gap: 6 }}><UserAvatar userId={doc.userId ?? doc.user?.id} name={`${doc.user.firstName} ${doc.user.lastName}`} size={24} />{doc.user.firstName} {doc.user.lastName} ({doc.user.email})</span>
                                                </p>
                                            </div>
                                            <div className="flex gap-2">
                                                <button 
                                                    onClick={async () => {
                                                        const res = await fetch(`/api/admin/kyc/${doc.id}`, {
                                                            method: 'PATCH',
                                                            headers: { 'Content-Type': 'application/json' },
                                                            body: JSON.stringify({ status: 'verified' })
                                                        });
                                                        if (res.ok) fetchKycDocs();
                                                    }}
                                                    className="btn btn-success btn-sm">Verified</button>
                                                <button 
                                                    onClick={async () => {
                                                        const reason = prompt('Rejection reason:');
                                                        if (reason) {
                                                            await fetch(`/api/admin/kyc/${doc.id}`, {
                                                                method: 'PATCH',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ status: 'rejected', rejectionReason: reason })
                                                            });
                                                            fetchKycDocs();
                                                        }
                                                    }}
                                                    className="btn btn-danger btn-sm">Reject</button>
                                            </div>
                                        </div>
                                        <div style={{ marginTop: '1rem' }}>
                                            <a href={doc.fileUrl} target="_blank" className="btn btn-ghost btn-sm">View Full Document</a>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* ========== SALES & RECEIPTS TAB ========== */}
                {activeTab === 'sales' && (
                    <div className="animate-fade-in">
                        {/* ---- Search ---- */}
                        <div className="card card-elevated" style={{ padding: '1.25rem 1.5rem', marginBottom: '1.5rem' }}>
                            <form className="flex gap-2" style={{ flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); searchReceipts(receiptQuery); }}>
                                <input id="receipt-search" className="form-input" style={{ flex: 1, minWidth: 220 }} value={receiptQuery}
                                    placeholder="Search customer name, email, phone, bike name, chassis or receipt no."
                                    onChange={e => setReceiptQuery(e.target.value)} />
                                <button className="btn btn-primary" type="submit" disabled={receiptSearching}>{receiptSearching ? 'Searching…' : 'Search'}</button>
                            </form>
                        </div>

                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)', marginBottom: '2rem' }}>
                            <table className="table">
                                <thead><tr><th>Receipt</th><th>Customer</th><th>Bike / chassis</th><th>Amount</th><th>Owner</th><th>Actions</th></tr></thead>
                                <tbody>
                                    {receiptResults.length === 0 && <tr><td colSpan={6} className="text-center text-gray-400" style={{ padding: '1.5rem' }}>No receipts found.</td></tr>}
                                    {receiptResults.map((r: any) => (
                                        <tr key={r.id} style={{ opacity: r.status === 'voided' ? 0.6 : 1 }}>
                                            <td>
                                                <div style={{ fontWeight: 600, fontFamily: 'monospace' }}>{r.receiptNumber}</div>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                                                    {r.type === 'full_payment' ? 'Paid in full' : r.type === 'bnpl_sale' ? 'BNPL sale' : 'Ownership transfer'} · {formatDate(r.issuedAt)}
                                                </div>
                                                {r.status === 'voided' && <span className="badge badge-danger">Void</span>}
                                            </td>
                                            <td>{r.customer.name}<div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{r.customer.email}{r.customer.phone ? ` · ${r.customer.phone}` : ''}</div></td>
                                            <td>{r.bike.brand} {r.bike.name}<div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontFamily: 'monospace' }}>{r.bike.chassisNumber}</div></td>
                                            <td>
                                                {formatNaira(r.amountPaid)}
                                                {r.liveBalance != null && <div style={{ fontSize: 'var(--text-xs)', color: r.liveBalance > 0 ? 'var(--warning)' : 'var(--success)' }}>Balance now: {formatNaira(r.liveBalance)}</div>}
                                            </td>
                                            <td>
                                                {r.owner === 'customer' && <span className="badge badge-success">Customer</span>}
                                                {r.owner === 'dandoev' && <span className="badge badge-warning">DandoEv until paid</span>}
                                                {r.owner === 'voided' && <span className="badge badge-default">—</span>}
                                            </td>
                                            <td>
                                                <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                                                    <a className="btn btn-ghost btn-sm" href={`/receipts/${r.id}`} target="_blank" rel="noreferrer">View / print</a>
                                                    {r.canComplete && r.loan && (
                                                        <button className="btn btn-success btn-sm" disabled={salesBusy === `complete-${r.loan.id}`}
                                                            onClick={() => {
                                                                if (confirm(`${r.customer.name} has paid in full. Complete the agreement and transfer ownership of chassis ${r.bike.chassisNumber}?`)) {
                                                                    salesRequest(`complete-${r.loan.id}`, `/api/admin/loans/${r.loan.id}/complete`, { method: 'POST' },
                                                                        d => `Agreement completed. Ownership transfer receipt ${d.data.receiptNumber} issued.`);
                                                                }
                                                            }}>Complete &amp; transfer ownership</button>
                                                    )}
                                                    {r.status === 'issued' && (
                                                        <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }}
                                                            onClick={() => {
                                                                const reason = prompt(`Void ${r.receiptNumber}? The bike goes back to stock. Reason:`);
                                                                if (reason) salesRequest(`void-${r.id}`, `/api/admin/receipts/${r.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'void', reason }) }, () => 'Receipt voided.');
                                                            }}>Void</button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* ---- Sales waiting for a bike ---- */}
                        <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Waiting for a bike ({pendingSales.orders.length + pendingSales.loans.length})</h3>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                            Choose the chassis being handed over to issue the receipt. BNPL bikes need rider verification and KYC Level 3 first.
                        </p>
                        <div className="flex flex-col gap-3" style={{ marginBottom: '2rem' }}>
                            {pendingSales.orders.length + pendingSales.loans.length === 0 && <div className="text-center py-6 text-gray-400">Nothing waiting.</div>}
                            {[
                                ...pendingSales.orders.map((o: any) => ({ kind: 'order' as const, ...o })),
                                ...pendingSales.loans.map((l: any) => ({ kind: 'loan' as const, ...l })),
                            ].map((s: any) => {
                                const units = bikeUnits.filter((u: any) => u.status === 'in_stock' && u.bike.id === s.bike.id);
                                const a = allocation[s.id] || { unitId: '', reference: '' };
                                return (
                                    <div key={s.id} className="card card-elevated" style={{ padding: '1rem 1.25rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
                                        <div style={{ fontSize: 'var(--text-sm)', minWidth: 0 }}>
                                            <span className={`badge ${s.kind === 'order' ? 'badge-success' : 'badge-warning'}`}>{s.kind === 'order' ? 'Paid in full' : 'BNPL'}</span>
                                            <div style={{ fontWeight: 700, marginTop: '0.25rem' }}>{s.customer}</div>
                                            <div style={{ color: 'var(--gray-500)' }}>{s.bike.name}{s.kind === 'order' && s.quantity > 1 ? ` · ${s.receiptsIssued}/${s.quantity} receipts issued` : ''}</div>
                                            <div style={{ color: 'var(--gray-500)' }}>{s.kind === 'order' ? formatNaira(s.unitPrice) : `Total repayable ${formatNaira(s.totalRepayable)}`}</div>
                                        </div>
                                        <select id={`unit-${s.id}`} className="form-input" value={a.unitId} aria-label="Chassis number"
                                            onChange={e => setAllocation(prev => ({ ...prev, [s.id]: { ...a, unitId: e.target.value } }))}>
                                            <option value="">{units.length ? 'Choose chassis…' : `No ${s.bike.name} in stock`}</option>
                                            {units.map((u: any) => <option key={u.id} value={u.id}>{u.chassisNumber}{u.color ? ` · ${u.color}` : ''}</option>)}
                                        </select>
                                        <input id={`ref-${s.id}`} className="form-input" placeholder="Payment reference (optional)" value={a.reference}
                                            onChange={e => setAllocation(prev => ({ ...prev, [s.id]: { ...a, reference: e.target.value } }))} />
                                        <button className="btn btn-primary" disabled={!a.unitId || salesBusy === `issue-${s.id}`} onClick={() => issueSaleReceipt(s.kind, s.id)}>
                                            {salesBusy === `issue-${s.id}` ? 'Issuing…' : 'Allocate & issue receipt'}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>

                        {/* ---- Bike inventory by chassis ---- */}
                        <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Bikes by chassis number</h3>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>Every physical bike, so receipts can name the exact chassis.</p>
                        <div className="card" style={{ padding: '1.25rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem', alignItems: 'end', marginBottom: '1rem' }}>
                            <div className="form-group">
                                <label className="form-label" htmlFor="unit-bike">Bike model</label>
                                <select id="unit-bike" className="form-input" value={newUnit.bikeId} onChange={e => setNewUnit({ ...newUnit, bikeId: e.target.value })}>
                                    <option value="">Choose…</option>
                                    {bikes.map((b: any) => <option key={b.id} value={b.id}>{b.brand} {b.name}</option>)}
                                </select>
                            </div>
                            {([['chassisNumber', 'Chassis number *'], ['motorNumber', 'Motor number'], ['batterySerial', 'Battery serial'], ['color', 'Colour']] as const).map(([k, label]) => (
                                <div key={k} className="form-group">
                                    <label className="form-label" htmlFor={`unit-${k}`}>{label}</label>
                                    <input id={`unit-${k}`} className="form-input" value={newUnit[k]} onChange={e => setNewUnit({ ...newUnit, [k]: e.target.value })} />
                                </div>
                            ))}
                            <button className="btn btn-primary" disabled={!newUnit.bikeId || newUnit.chassisNumber.trim().length < 3 || salesBusy === 'add-unit'}
                                onClick={async () => {
                                    const body = Object.fromEntries(Object.entries(newUnit).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
                                    const ok = await salesRequest('add-unit', '/api/admin/bike-units', { method: 'POST', body: JSON.stringify(body) });
                                    if (ok) setNewUnit({ bikeId: newUnit.bikeId, chassisNumber: '', motorNumber: '', batterySerial: '', color: '' });
                                }}>Add bike</button>
                        </div>
                        <form className="flex gap-2" style={{ marginBottom: '0.75rem' }} onSubmit={e => { e.preventDefault(); fetchBikeUnits(unitFilter); }}>
                            <input id="unit-search" className="form-input" style={{ flex: 1 }} placeholder="Find by chassis, motor or battery number, or bike name" value={unitFilter} onChange={e => setUnitFilter(e.target.value)} />
                            <button className="btn btn-ghost" type="submit">Find</button>
                        </form>
                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                            <table className="table">
                                <thead><tr><th>Chassis</th><th>Bike</th><th>Motor / battery</th><th>Status</th><th>With</th></tr></thead>
                                <tbody>
                                    {bikeUnits.length === 0 && <tr><td colSpan={5} className="text-center text-gray-400" style={{ padding: '1.5rem' }}>No bikes recorded yet.</td></tr>}
                                    {bikeUnits.map((u: any) => (
                                        <tr key={u.id}>
                                            <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{u.chassisNumber}</td>
                                            <td>{u.bike.brand} {u.bike.name}{u.color ? ` · ${u.color}` : ''}</td>
                                            <td style={{ fontSize: 'var(--text-xs)', fontFamily: 'monospace' }}>{u.motorNumber || '—'} / {u.batterySerial || '—'}</td>
                                            <td><span className={`badge ${u.status === 'in_stock' ? 'badge-success' : u.status === 'allocated' ? 'badge-info' : 'badge-warning'}`}>{capitalize(u.status)}</span></td>
                                            <td>{u.receipts[0] ? `${u.receipts[0].user.firstName} ${u.receipts[0].user.lastName}` : '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* ========== LOAN SETTINGS TAB ========== */}
                {activeTab === 'loan-settings' && (
                    <div className="animate-fade-in">
                        <LoanSettingsPanel />
                        <InvoiceSettingsPanel />
                    </div>
                )}

                {/* ========== INTEGRATIONS TAB ========== */}
                {activeTab === 'settings' && <StaffRolesPanel myId={staff?.id} />}

                {activeTab === 'integrations' && (
                    <div className="animate-fade-in">
                        {integrationsError ? (
                            <div className="text-center py-10" style={{ color: 'var(--danger)' }}>{integrationsError}</div>
                        ) : (
                            <>
                                {!encryptionReady && (
                                    <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1rem', background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
                                        FIELD_ENCRYPTION_KEY is not set on the server, so keys can&apos;t be saved here yet. Add it in your hosting settings and redeploy.
                                    </div>
                                )}
                                <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1.25rem', fontSize: 'var(--text-sm)', color: 'var(--gray-600)', lineHeight: 1.6 }}>
                                    Keys saved here are encrypted and override the server&apos;s environment variables. After saving, only the last 4 characters are shown. Changes take effect within a minute and are recorded in the audit log.
                                    The database, Supabase and encryption keys can only be set in your hosting settings.
                                </div>
                                <div className="flex flex-col gap-4">
                                    {integrations.map((integration: any) => (
                                        <div key={integration.provider} className="card card-elevated" style={{ padding: '1.25rem 1.5rem' }}>
                                            <div style={{ marginBottom: '0.75rem' }}>
                                                <h3 style={{ fontWeight: 700 }}>{integration.provider}</h3>
                                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>{integration.purpose}</p>
                                            </div>
                                            <div className="flex flex-col gap-3">
                                                {integration.keys.map((k: any) => {
                                                    const draft = keyDrafts[k.key] ?? '';
                                                    const inputId = `integration-${k.key}`;
                                                    return (
                                                        <div key={k.key} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', alignItems: 'end', paddingBottom: '0.75rem', borderBottom: '1px solid var(--gray-100)' }}>
                                                            <div style={{ minWidth: 0 }}>
                                                                <label htmlFor={inputId} style={{ fontWeight: 600, fontSize: 'var(--text-sm)', display: 'block' }}>{k.label}</label>
                                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontFamily: 'monospace' }}>{k.key}</div>
                                                                <div style={{ marginTop: '0.25rem', fontSize: 'var(--text-xs)' }}>
                                                                    {k.source === 'dashboard' && <span className="badge badge-success">Set here</span>}
                                                                    {k.source === 'environment' && <span className="badge badge-info">From server settings</span>}
                                                                    {k.source === 'missing' && <span className="badge badge-warning">Not set</span>}
                                                                    {k.source === 'unreadable' && <span className="badge badge-danger">Can&apos;t be read — save it again</span>}
                                                                    {k.preview && <span style={{ marginLeft: '0.5rem', fontFamily: 'monospace', color: 'var(--gray-600)' }}>{k.preview}</span>}
                                                                </div>
                                                                {k.updatedAt && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>Updated {timeAgo(k.updatedAt)}</div>}
                                                                {k.description && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.25rem' }}>{k.description}</div>}
                                                            </div>
                                                            {k.options ? (
                                                                <select id={inputId} className="form-input" value={draft} onChange={e => setKeyDrafts(prev => ({ ...prev, [k.key]: e.target.value }))}>
                                                                    <option value="">Choose…</option>
                                                                    {k.options.map((o: string) => <option key={o} value={o}>{o}</option>)}
                                                                </select>
                                                            ) : (
                                                                <input id={inputId} className="form-input" type={k.secret ? 'password' : 'text'} autoComplete="off"
                                                                    placeholder={k.source === 'missing' ? 'Paste value' : 'Paste a new value to replace it'}
                                                                    value={draft} onChange={e => setKeyDrafts(prev => ({ ...prev, [k.key]: e.target.value }))} />
                                                            )}
                                                            <div className="flex gap-2">
                                                                <button className="btn btn-primary btn-sm" disabled={!draft.trim() || savingKey === k.key || !encryptionReady}
                                                                    onClick={() => saveIntegrationKey(k.key)}>{savingKey === k.key ? 'Saving…' : 'Save'}</button>
                                                                {k.source === 'dashboard' && (
                                                                    <button className="btn btn-ghost btn-sm" onClick={() => removeIntegrationKey(k.key, k.label)}>Remove</button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* ========== RIDER VERIFICATION TAB ========== */}
                {activeTab === 'riders' && (
                    <div className="animate-fade-in">
                        <div className="flex gap-2" style={{ marginBottom: '1rem', flexWrap: 'wrap' }}>
                            {[['pending', 'Waiting for review'], ['needs_info', 'Asked for more info'], ['verified', 'Verified'], ['rejected', 'Rejected']].map(([s, label]) => (
                                <button key={s} onClick={() => setRiderStatus(s)} className={`btn btn-sm ${riderStatus === s ? 'btn-primary' : 'btn-ghost'}`}>{label}</button>
                            ))}
                        </div>

                        <div className="flex flex-col gap-4" style={{ marginBottom: '2.5rem' }}>
                            {riderQueue.length === 0 && <div className="text-center py-10 text-gray-400">Nothing here.</div>}
                            {riderQueue.map((v: any) => {
                                const busy = riderBusyId === v.id;
                                return (
                                    <div key={v.id} className="card card-elevated" style={{ padding: '1.5rem' }}>
                                        <div className="flex justify-between items-start" style={{ gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                                            <div style={{ fontSize: 'var(--text-sm)' }}>
                                                <div style={{ fontWeight: 700, fontSize: 'var(--text-base)' }}>{v.customer.name} · {v.platform.name}</div>
                                                <div style={{ color: 'var(--gray-500)' }}>{v.customer.email}{v.customer.phone ? ` · ${v.customer.phone}` : ''}</div>
                                                <div style={{ marginTop: '0.4rem' }}>
                                                    {v.platform.riderIdLabel || 'Rider ID'}: <strong>{v.riderIdOnPlatform || '—'}</strong> · Platform phone: <strong>{v.platformPhone || '—'}</strong>
                                                </div>
                                                <div>
                                                    Started on {v.platform.name}: <strong>{v.startedWorkingAt
                                                        ? `${new Date(v.startedWorkingAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} (${workedFor(v.startedWorkingAt)})`
                                                        : 'Not given'}</strong>
                                                </div>
                                                <div>
                                                    Name on BVN: <strong>{v.customer.bvnName || (v.customer.bvnVerified ? 'Verified' : 'Not verified yet')}</strong>
                                                </div>
                                                <div style={{ color: 'var(--gray-500)' }}>Submitted {timeAgo(v.createdAt)}</div>
                                                {v.flags?.map((f: string) => <div key={f} style={{ marginTop: '0.25rem' }}><span className="badge badge-danger">{f}</span></div>)}
                                                {v.platform.partnerCheckAvailable && <div style={{ marginTop: '0.25rem' }}><span className="badge badge-info">Can be confirmed with {v.platform.name} directly</span></div>}
                                                {v.rejectionReason && v.status !== 'pending' && <div style={{ marginTop: '0.25rem', color: 'var(--gray-600)' }}>Told rider: {v.rejectionReason}</div>}
                                            </div>
                                            {v.status === 'pending' && (
                                                <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                                                    <button disabled={busy} className="btn btn-success btn-sm" onClick={() => {
                                                        if (confirm(`Confirm ${v.customer.name} rides for ${v.platform.name}?`)) reviewRider(v.id, { action: 'approve' });
                                                    }}>Approve</button>
                                                    <button disabled={busy} className="btn btn-ghost btn-sm" onClick={() => {
                                                        const reason = prompt('What should the rider send instead? (shown to the rider)', 'Please send screenshots from this week that clearly show your full name.');
                                                        if (reason) reviewRider(v.id, { action: 'request_info', reason });
                                                    }}>Ask for more</button>
                                                    <button disabled={busy} className="btn btn-danger btn-sm" onClick={() => {
                                                        const reason = prompt('Reason for rejecting (shown to the rider):');
                                                        if (reason) reviewRider(v.id, { action: 'reject', reason });
                                                    }}>Reject</button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Evidence next to the customer's selfie so the face and name can be compared */}
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem' }}>
                                            {[
                                                ['Dashboard work activity', v.evidence.activityScreenshotUrl],
                                                // Older submissions also sent a profile screenshot; the app now sends one dashboard screenshot.
                                                ...(v.evidence.profileScreenshotUrl ? [['Profile screenshot', v.evidence.profileScreenshotUrl]] : []),
                                                ['Customer selfie (KYC)', v.customer.selfieUrl],
                                            ].map(([label, url]) => (
                                                <div key={label as string}>
                                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.25rem' }}>{label}</div>
                                                    {url ? (
                                                        <a href={url as string} target="_blank" rel="noreferrer">
                                                            <img src={url as string} alt={label as string} style={{ width: '100%', height: 220, objectFit: 'contain', background: 'var(--gray-100)', borderRadius: 'var(--radius-lg)' }} />
                                                        </a>
                                                    ) : (
                                                        <div style={{ height: 220, display: 'grid', placeItems: 'center', background: 'var(--gray-100)', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>Not available</div>
                                                    )}
                                                </div>
                                            ))}
                                            {v.evidence.recordingUrl && (
                                                <div>
                                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.25rem' }}>Screen recording</div>
                                                    <video src={v.evidence.recordingUrl} controls style={{ width: '100%', height: 220, background: '#000', borderRadius: 'var(--radius-lg)' }} />
                                                </div>
                                            )}
                                        </div>
                                        <p style={{ marginTop: '0.75rem', fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                                            Check: name matches the BVN, photo matches the selfie, activity is from the last 30 days, and screenshots don&apos;t look edited. Links expire after 10 minutes — refresh to view again.
                                        </p>
                                    </div>
                                );
                            })}
                        </div>

                        {/* ---- Platforms riders can choose ---- */}
                        <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Rider platforms</h3>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>Platforms shown in the &quot;I ride for…&quot; list. Switch one off to hide it from new applicants.</p>
                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)', marginBottom: '1rem' }}>
                            <table className="table">
                                <thead><tr><th>Platform</th><th>Rider ID</th><th>Verified riders</th><th>Direct check</th><th>Shown to riders</th><th></th></tr></thead>
                                <tbody>
                                    {riderPlatforms.length === 0 && <tr><td colSpan={6} className="text-center text-gray-400" style={{ padding: '1.5rem' }}>No platforms yet. Add the first one below.</td></tr>}
                                    {riderPlatforms.map((p: any) => (
                                        <tr key={p.id}>
                                            <td style={{ fontWeight: 600 }}>{p.name}</td>
                                            <td>{p.requiresRiderId ? `Required (${p.riderIdLabel || 'Rider ID'})` : 'Optional'}</td>
                                            <td>{p.verifiedRiders}</td>
                                            <td>
                                                <input id={`partner-${p.id}`} type="checkbox" checked={p.partnerCheckAvailable}
                                                    onChange={e => savePlatform(p.id, { partnerCheckAvailable: e.target.checked })} aria-label={`${p.name} direct check available`} />
                                            </td>
                                            <td>
                                                <button className={`btn btn-sm ${p.active ? 'btn-success' : 'btn-ghost'}`} onClick={() => savePlatform(p.id, { active: !p.active })}>
                                                    {p.active ? 'On' : 'Off'}
                                                </button>
                                            </td>
                                            <td>
                                                <button className="btn btn-sm btn-ghost" style={{ color: 'var(--danger)' }} onClick={() => deletePlatform(p)}
                                                    title={p.totalVerifications ? 'In use by rider verifications: switch it off instead' : `Delete ${p.name}`}>Delete</button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="card" style={{ padding: '1.25rem', display: 'grid', gap: '0.75rem', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', alignItems: 'end' }}>
                            <div className="form-group">
                                <label className="form-label" htmlFor="new-platform-name">Platform name</label>
                                <input id="new-platform-name" className="form-input" placeholder="e.g. Glovo" value={newPlatform.name}
                                    onChange={e => setNewPlatform({ ...newPlatform, name: e.target.value })} />
                            </div>
                            <div className="form-group">
                                <label className="form-label" htmlFor="new-platform-id-label">What they call the rider ID</label>
                                <input id="new-platform-id-label" className="form-input" placeholder="e.g. Courier ID" value={newPlatform.riderIdLabel}
                                    onChange={e => setNewPlatform({ ...newPlatform, riderIdLabel: e.target.value })} />
                            </div>
                            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                                <label className="form-label" htmlFor="new-platform-instructions">Where riders find the screens (shown to riders)</label>
                                <input id="new-platform-instructions" className="form-input" placeholder="Open the app → Profile, then Earnings → Last 30 days" value={newPlatform.instructions}
                                    onChange={e => setNewPlatform({ ...newPlatform, instructions: e.target.value })} />
                            </div>
                            <label className="flex items-center gap-2" style={{ fontSize: 'var(--text-sm)' }}>
                                <input id="new-platform-requires-id" type="checkbox" checked={newPlatform.requiresRiderId}
                                    onChange={e => setNewPlatform({ ...newPlatform, requiresRiderId: e.target.checked })} />
                                Rider ID is required
                            </label>
                            <button className="btn btn-primary" disabled={newPlatform.name.trim().length < 2} onClick={async () => {
                                const ok = await savePlatform(null, {
                                    name: newPlatform.name.trim(),
                                    requiresRiderId: newPlatform.requiresRiderId,
                                    ...(newPlatform.riderIdLabel.trim() ? { riderIdLabel: newPlatform.riderIdLabel.trim() } : {}),
                                    ...(newPlatform.instructions.trim() ? { instructions: newPlatform.instructions.trim() } : {}),
                                });
                                if (ok) setNewPlatform({ name: '', riderIdLabel: '', requiresRiderId: false, instructions: '' });
                            }}>Add platform</button>
                        </div>
                    </div>
                )}

                {/* ========== FLEET MAP TAB ========== */}
                {activeTab === 'fleet' && (
                    <div className="animate-fade-in">
                        <div className="flex justify-between items-center" style={{ marginBottom: '1rem', gap: '1rem', flexWrap: 'wrap' }}>
                            <div className="flex gap-4" style={{ flexWrap: 'wrap', fontSize: 'var(--text-sm)' }}>
                                {([['current', 'Up to date'], ['overdue', 'Overdue'], ['defaulted', 'Defaulted']] as const).map(([state, label]) => (
                                    <span key={state} className="flex items-center gap-2">
                                        <span style={{ width: 10, height: 10, borderRadius: '50%', background: PAYMENT_STATE_COLORS[state], display: 'inline-block' }} />
                                        {label} ({fleetPoints.filter(p => p.paymentState === state).length})
                                    </span>
                                ))}
                            </div>
                            <button onClick={fetchFleetMap} className="btn btn-ghost btn-sm" disabled={fleetLoading}>{fleetLoading ? 'Refreshing…' : 'Refresh'}</button>
                        </div>
                        {fleetError ? (
                            <div className="text-center py-10" style={{ color: 'var(--danger)' }}>{fleetError}</div>
                        ) : (
                            <FleetMap points={fleetPoints} />
                        )}
                        <p style={{ marginTop: '0.75rem', fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                            Locations come from one-time captures at loan application and delivery, made with the customer&apos;s permission. GPS tracker positions will appear here once bike trackers are connected. Every view of this map is recorded in the audit log.
                        </p>
                        {!fleetLoading && !fleetError && fleetPoints.length === 0 && (
                            <div className="text-center py-6 text-gray-400">No locations recorded yet. They appear when customers share their location during a loan application or delivery confirmation.</div>
                        )}
                    </div>
                )}

                {/* ========== ACCOUNT DELETIONS TAB ========== */}
                {activeTab === 'deletions' && (
                    <div className="animate-fade-in">
                        <div className="flex flex-col gap-4">
                            {deletionRequests.length === 0 && <div className="text-center py-10 text-gray-400">No pending account deletion requests.</div>}
                            {deletionRequests.map((r: any) => {
                                const blockers: any[] = r.eligibility?.blockers || [];
                                const summary = r.eligibility?.summary;
                                const busy = deletionActionId === r.id;
                                return (
                                    <div key={r.id} className="card card-elevated" style={{ padding: '1.5rem' }}>
                                        <div className="flex justify-between items-start" style={{ gap: '1rem', flexWrap: 'wrap' }}>
                                            <div>
                                                <h4 className="flex items-center" style={{ gap: 8, fontWeight: 700 }}><UserAvatar userId={r.userId ?? r.user?.id} name={`${r.user.firstName} ${r.user.lastName}`} size={32} />{r.user.firstName} {r.user.lastName}</h4>
                                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                                                    {r.user.email}{r.user.phone ? ` · ${r.user.phone}` : ''}
                                                </p>
                                                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>
                                                    Requested {timeAgo(r.requestedAt)} · Customer since {formatDate(r.user.createdAt)}
                                                </p>
                                            </div>
                                            <div className="flex gap-2">
                                                <button
                                                    disabled={busy || blockers.length > 0}
                                                    title={blockers.length > 0 ? 'Resolve the issues below before approving' : 'Permanently delete this account'}
                                                    onClick={() => {
                                                        if (confirm(`Permanently delete ${r.user.firstName} ${r.user.lastName}'s account? This cannot be undone.`)) {
                                                            reviewDeletionRequest(r.id, { action: 'approve' });
                                                        }
                                                    }}
                                                    className="btn btn-danger btn-sm">{busy ? 'Working…' : 'Approve & Delete'}</button>
                                                <button
                                                    disabled={busy}
                                                    onClick={() => {
                                                        const reason = prompt('Reason for rejecting (sent to the customer):', blockers.map((b: any) => b.message).join(' '));
                                                        if (reason) reviewDeletionRequest(r.id, { action: 'reject', rejectionReason: reason });
                                                    }}
                                                    className="btn btn-ghost btn-sm">Reject</button>
                                            </div>
                                        </div>

                                        {r.reason && (
                                            <p style={{ marginTop: '1rem', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>
                                                <strong>Customer&apos;s reason:</strong> {r.reason}
                                            </p>
                                        )}

                                        {summary && (
                                            <div className="flex gap-4" style={{ marginTop: '1rem', flexWrap: 'wrap', fontSize: 'var(--text-sm)' }}>
                                                <span>Owed: <strong>{formatNaira(summary.outstandingAmount)}</strong></span>
                                                <span>Overdue installments: <strong>{summary.overdueInstallments}</strong></span>
                                                <span>Open loans: <strong>{summary.openLoans.length}</strong></span>
                                                <span>Wallet: <strong>{formatNaira(summary.mainBalance + summary.lockedSaving)}</strong></span>
                                                <span>Status: <span className={`badge ${getStatusColor(summary.customerStatus || '')}`}>{capitalize(summary.customerStatus || 'unknown')}</span></span>
                                            </div>
                                        )}

                                        <div style={{ marginTop: '1rem', padding: '0.75rem 1rem', borderRadius: 'var(--radius-lg)', background: blockers.length > 0 ? '#FEF2F2' : '#ECFDF5', color: blockers.length > 0 ? '#991B1B' : '#065F46', fontSize: 'var(--text-sm)' }}>
                                            {blockers.length > 0 ? (
                                                <>
                                                    <strong>Cannot approve yet:</strong>
                                                    <ul style={{ margin: '0.25rem 0 0 1.25rem', listStyle: 'disc' }}>
                                                        {blockers.map((b: any) => <li key={b.code}>{b.message}</li>)}
                                                    </ul>
                                                </>
                                            ) : (
                                                <strong>Clear — no money owed, no open loans, not in default, empty wallet.</strong>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* ========== ACTIVITY LOGS TAB ========== */}
                {activeTab === 'notifications' && <NotificationsPanel />}

                {activeTab === 'activity' && (
                    <div className="animate-fade-in">
                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                            <table className="table">
                                <thead>
                                    <tr><th>User</th><th>Action</th><th>Details</th><th>IP Address</th><th>Time</th></tr>
                                </thead>
                                <tbody>
                                    {auditLogs.map(log => (
                                        <tr key={log.id}>
                                            <td style={{ fontWeight: 600 }}>{log.user?.firstName} {log.user?.lastName}</td>
                                            <td><span className="badge badge-primary">{log.action.replace(/_/g, ' ')}</span></td>
                                            <td style={{ maxWidth: '400px' }}>{log.details}</td>
                                            <td style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>{log.ipAddress || 'internal'}</td>
                                            <td style={{ whiteSpace: 'nowrap' }}>{timeAgo(log.createdAt)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
                {isModalOpen && (
                    <BikeModal 
                        bike={selectedBike} 
                        onClose={() => { setIsModalOpen(false); setSelectedBike(null); fetchBikes(); }} 
                        onSave={() => { setIsModalOpen(false); setSelectedBike(null); fetchBikes(); }} 
                    />
                )}
            </main>
        </div>
    );
}
