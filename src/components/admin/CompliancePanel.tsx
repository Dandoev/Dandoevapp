'use client';

/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Bike, ChevronDown, ChevronRight, FileText, Fingerprint, Home, ScanFace, Search, Users } from 'lucide-react';
import UserAvatar from './UserAvatar';

// ============================================================
// Admin → Compliance: everything waiting for a person, grouped by customer.
// One card per customer; inside it the checks always come in the same order
// (BVN → face → address → documents), each with what didn't match and Approve / Reject.
// ============================================================

type Kind = 'bvn' | 'face' | 'address' | 'doc' | 'guarantor' | 'rider';
const KINDS: { kind: Kind; label: string; icon: ReactNode; why: string }[] = [
  { kind: 'bvn', label: 'BVN', icon: <Fingerprint size={15} />, why: "The code was right, but their details don't match the BVN record, or the BVN is watch-listed." },
  { kind: 'face', label: 'Face check', icon: <ScanFace size={15} />, why: "Borderline face match, or the NIMC name / date of birth doesn't match their profile or BVN. Compare the two photos." },
  { kind: 'address', label: 'Address', icon: <Home size={15} />, why: 'Mono only partly matched the address, or could not check it against the electricity meter.' },
  { kind: 'doc', label: 'Documents', icon: <FileText size={15} />, why: 'Uploaded documents waiting to be checked.' },
  { kind: 'guarantor', label: 'Guarantor proofs', icon: <Users size={15} />, why: "A guarantor's proof of address: check the name and address on it match what they typed." },
  { kind: 'rider', label: 'Rider work', icon: <Bike size={15} />, why: 'Proof the customer rides for a delivery or ride-hailing platform: check the name, photo and recent activity.' },
];

interface Props {
  bvn: any[];
  address: any[];
  face: any[];
  docs: any[];
  /** Guarantors' proofs of address waiting for a check. */
  guarantorProofs: any[];
  onGuarantorProof: (g: { id: string; loanId: string | null }, status: 'approved' | 'rejected') => void;
  /** Rider work verifications waiting for review (same as Rider Verification → Waiting for review). */
  riders: any[];
  onRider: (id: string, body: Record<string, string>) => void;
  onBvn: (id: string, action: 'approve' | 'reject', notes?: string) => void;
  onAddress: (id: string, action: 'approve' | 'reject', notes?: string) => void;
  onFace: (id: string, action: 'approve' | 'reject', notes?: string) => void;
  /** Reload documents after one is marked. */
  onDocsChanged: () => void;
}

interface Person {
  userId: string;
  name: string;
  contact: string;
  oldest: number;
  items: { kind: Kind; at: number; data: any }[];
}

const dateOf = (...v: unknown[]) => {
  for (const x of v) if (x) { const t = new Date(String(x)).getTime(); if (!isNaN(t)) return t; }
  return Date.now();
};
const when = (t: number) => new Date(t).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const waited = (t: number) => {
  const h = Math.floor((Date.now() - t) / 3_600_000);
  return h < 1 ? 'under an hour' : h < 24 ? `${h} h` : `${Math.floor(h / 24)} day${Math.floor(h / 24) === 1 ? '' : 's'}`;
};

const Mismatch = ({ children }: { children: ReactNode }) => <span className="badge badge-danger" style={{ marginLeft: 6 }}>{children}</span>;
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '0.5rem', padding: '0.2rem 0', fontSize: 'var(--text-sm)' }}>
    <span style={{ color: 'var(--gray-500)' }}>{label}</span><span>{children}</span>
  </div>
);

function Actions({ onApprove, onReject, approveLabel = 'Approve', confirmText }: { onApprove: () => void; onReject: (reason: string) => void; approveLabel?: string; confirmText: string }) {
  return (
    <div className="flex gap-2" style={{ flexShrink: 0, alignItems: 'flex-start' }}>
      <button className="btn btn-success btn-sm" onClick={() => { if (confirm(confirmText)) onApprove(); }}>{approveLabel}</button>
      <button className="btn btn-danger btn-sm" onClick={() => { const r = prompt('Reason for rejecting (the customer sees it):'); if (r?.trim()) onReject(r.trim()); }}>Reject</button>
    </div>
  );
}

export default function CompliancePanel({ bvn, address, face, docs, guarantorProofs, onGuarantorProof, riders, onRider, onBvn, onAddress, onFace, onDocsChanged }: Props) {
  const [view, setView] = useState<'waiting' | 'done'>('waiting');
  const [filter, setFilter] = useState<Kind | 'all'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());

  // ---- Group every waiting item by customer ----
  const people = useMemo(() => {
    const map = new Map<string, Person>();
    const add = (userId: string | undefined, name: string, contact: string, kind: Kind, at: number, data: any) => {
      const id = userId || `${kind}:${data.id}`;
      const p = map.get(id) ?? { userId: id, name: name || 'Customer', contact, oldest: at, items: [] };
      if (!p.contact && contact) p.contact = contact;
      p.oldest = Math.min(p.oldest, at);
      p.items.push({ kind, at, data });
      map.set(id, p);
    };
    const nameOf = (u: any) => `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim();
    const contactOf = (u: any) => [u?.email && !/@phone\.dandoev\./.test(u.email) ? u.email : null, u?.phone].filter(Boolean).join(' · ');
    for (const v of bvn) add(v.userId ?? v.user?.id, nameOf(v.user), contactOf(v.user), 'bvn', dateOf(v.completedAt, v.createdAt), v);
    for (const j of face) add(j.userId, j.customer?.name ?? '', j.customer?.email && !/@phone\.dandoev\./.test(j.customer.email) ? j.customer.email : '', 'face', dateOf(j.completedAt, j.createdAt), j);
    for (const a of address) add(a.userId ?? a.user?.id, nameOf(a.user), contactOf(a.user), 'address', dateOf(a.createdAt), a);
    for (const d of docs) add(d.userId ?? d.user?.id, nameOf(d.user), contactOf(d.user), 'doc', dateOf(d.uploadedAt, d.createdAt), d);
    for (const g of guarantorProofs) add(g.userId, nameOf(g.user), contactOf(g.user), 'guarantor', dateOf(g.respondedAt), g);
    for (const r of riders) add(r.customer?.id, r.customer?.name ?? '', contactOf(r.customer), 'rider', dateOf(r.createdAt), r);
    const order: Kind[] = ['bvn', 'face', 'address', 'doc', 'guarantor', 'rider'];
    for (const p of map.values()) p.items.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.at - b.at);
    // Waiting longest first.
    return [...map.values()].sort((a, b) => a.oldest - b.oldest);
  }, [bvn, address, face, docs, guarantorProofs, riders]);

  const counts: Record<Kind, number> = { bvn: bvn.length, face: face.length, address: address.length, doc: docs.length, guarantor: guarantorProofs.length, rider: riders.length };
  const total = bvn.length + face.length + address.length + docs.length + guarantorProofs.length + riders.length;
  const needle = q.trim().toLowerCase();
  const shown = people.filter((p) =>
    (filter === 'all' || p.items.some((i) => i.kind === filter)) &&
    (!needle || p.name.toLowerCase().includes(needle) || p.contact.toLowerCase().includes(needle))
  );
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const markDoc = async (id: string, status: 'verified' | 'rejected', rejectionReason?: string) => {
    const res = await fetch(`/api/admin/kyc/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, ...(rejectionReason ? { rejectionReason } : {}) }) });
    if (!res.ok) { const d = await res.json().catch(() => ({})); alert(d.error || 'Could not update the document.'); }
    onDocsChanged();
  };

  const renderItem = (kind: Kind, x: any, personName: string) => {
    if (kind === 'rider') {
      const shots: [string, string | null][] = [
        ['Dashboard work activity', x.evidence?.activityScreenshotUrl ?? null],
        ...(x.evidence?.profileScreenshotUrl ? [['Profile screenshot', x.evidence.profileScreenshotUrl] as [string, string]] : []),
        ['Customer selfie (KYC)', x.customer?.selfieUrl ?? null],
      ];
      return (
        <div style={{ flex: 1, minWidth: 260 }}>
          <Field label="Platform"><strong>{x.platform?.name}</strong></Field>
          <Field label={x.platform?.riderIdLabel || 'Rider ID'}><strong>{x.riderIdOnPlatform || '—'}</strong></Field>
          <Field label="Platform phone"><strong>{x.platformPhone || '—'}</strong></Field>
          <Field label="Started working"><strong>{x.startedWorkingAt ? new Date(x.startedWorkingAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Not given'}</strong></Field>
          <Field label="Type of work"><strong>{x.customer?.workType || 'Not given'}</strong></Field>
          <Field label="Operational area"><strong>{x.customer?.workAreas?.join(', ') || 'Not given'}</strong></Field>
          <Field label="Name on BVN"><strong>{x.customer?.bvnName || (x.customer?.bvnVerified ? 'Verified' : 'Not verified yet')}</strong></Field>
          {x.flags?.length ? <Field label="Flags">{x.flags.map((f: string) => <Mismatch key={f}>{f}</Mismatch>)}</Field> : null}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem', margin: '0.75rem 0' }}>
            {shots.map(([label, url]) => (
              <div key={label}>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.25rem' }}>{label}</div>
                {url
                  ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} style={{ width: '100%', height: 180, objectFit: 'contain', background: 'var(--gray-100)', borderRadius: 'var(--radius-lg)' }} /></a>
                  : <div style={{ height: 180, display: 'grid', placeItems: 'center', background: 'var(--gray-100)', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-xs)', color: 'var(--gray-400)', padding: '0 0.75rem', textAlign: 'center' }}>{label === 'Customer selfie (KYC)' ? 'No selfie yet' : 'Could not load this file'}</div>}
              </div>
            ))}
            {x.evidence?.recordingUrl && (
              <div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.25rem' }}>Screen recording</div>
                <video src={x.evidence.recordingUrl} controls style={{ width: '100%', height: 180, background: '#000', borderRadius: 'var(--radius-lg)' }} />
              </div>
            )}
          </div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>Check: name matches the BVN, photo matches the selfie, activity is from the last 30 days, and screenshots don&apos;t look edited.</div>
          <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-success btn-sm" onClick={() => { if (confirm(`Confirm ${personName} rides for ${x.platform?.name}?`)) onRider(x.id, { action: 'approve' }); }}>Approve</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { const reason = prompt('What should the rider send instead? (shown to the rider)', 'Please send screenshots from this week that clearly show your full name.'); if (reason) onRider(x.id, { action: 'request_info', reason }); }}>Ask for more</button>
            <button className="btn btn-danger btn-sm" onClick={() => { const reason = prompt('Reason for rejecting (shown to the rider):'); if (reason) onRider(x.id, { action: 'reject', reason }); }}>Reject</button>
          </div>
        </div>
      );
    }
    if (kind === 'bvn') return (
      <>
        <div style={{ flex: 1, minWidth: 260 }}>
          <Field label="BVN">ending {x.bvnLast4}</Field>
          <Field label="Name on BVN"><strong>{x.bvnFullName || 'Not returned'}</strong>{x.nameMatched === false && <Mismatch>No match</Mismatch>}</Field>
          <Field label="Date of birth on BVN"><strong>{x.bvnDob || 'Not returned'}</strong>{x.dobMatched === false && <Mismatch>No match</Mismatch>}</Field>
          {x.ninMatched === false && <Field label="NIN">Does not match the BVN<Mismatch>Mismatch</Mismatch></Field>}
          {x.watchListed && <Field label="Watch-list"><Mismatch>BVN is watch-listed</Mismatch></Field>}
          {x.failureReason && <Field label="Reason">{x.failureReason}</Field>}
        </div>
        {x.watchListed && x.status === 'failed' && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)', margin: '0 0 0.5rem' }}>The app refused this BVN because the banks have watch-listed it (fraud or bad-debt reports). Approving whitelists it for DandoEV: only do so after you have checked the customer.</div>}
        <Actions confirmText={x.watchListed ? `${personName}'s BVN is watch-listed by the banks. Approve it anyway (whitelist) and mark it verified?` : `Mark ${personName}'s BVN as verified?`} onApprove={() => onBvn(x.id, 'approve')} onReject={(r) => onBvn(x.id, 'reject', r)} />
      </>
    );
    if (kind === 'face') return (
      <>
        <div className="flex" style={{ gap: '0.75rem', flexShrink: 0 }}>
          {[{ src: x.customer?.selfieUrl, label: 'Selfie' }, { src: x.idPhotoUrl, label: 'NIMC' }].map((ph) => (
            <div key={ph.label} style={{ width: 110, height: 130, borderRadius: 'var(--radius-lg)', overflow: 'hidden', background: 'var(--gray-100)', position: 'relative', display: 'grid', placeItems: 'center' }}>
              {ph.src ? <a href={ph.src} target="_blank" rel="noreferrer"><img src={ph.src} alt={ph.label} style={{ width: 110, height: 130, objectFit: 'cover' }} /></a> : <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>No photo</span>}
              <span style={{ position: 'absolute', bottom: 4, left: 4, fontSize: 10, background: 'rgba(0,0,0,0.6)', color: '#fff', padding: '1px 6px', borderRadius: 6 }}>{ph.label}</span>
            </div>
          ))}
        </div>
        <div style={{ flex: 1, minWidth: 240 }}>
          <Field label="ID">{x.idType} ending {x.idNumberLast4}</Field>
          <Field label="Name on NIMC"><strong>{x.nimcFullName || 'Not returned'}</strong>{x.nameMatched === false && <Mismatch>Profile mismatch</Mismatch>}{x.bvnNameMatched === false && <Mismatch>BVN mismatch</Mismatch>}</Field>
          <Field label="Name on BVN">{x.customer?.bvnName || '—'}</Field>
          <Field label="Date of birth">NIMC <strong>{x.nimcDob || '—'}</strong> · BVN <strong>{x.customer?.bvnDob || '—'}</strong>{x.dobMatched === false && <Mismatch>Mismatch</Mismatch>}</Field>
          {x.faceConfidence != null && <Field label="Face match">{x.faceConfidence}{x.faceThreshold != null ? ` (pass mark ${x.faceThreshold})` : ''}</Field>}
          <Field label="Live selfie">{x.livenessPassed ? <span className="badge badge-success">Passed{x.livenessScore != null ? ` (${x.livenessScore})` : ''}</span> : x.livenessPassed == null && x.provider === 'dojah' ? <span className="badge badge-warning">Not checked (Dojah didn&apos;t answer)</span> : <span className="badge badge-danger">Not passed</span>}</Field>
          {x.reason && <Field label={`${x.provider === 'dojah' ? 'Dojah' : 'Mono'}'s reason`}>{String(x.reason).replace(/_/g, ' ')}</Field>}
        </div>
        <Actions confirmText={`Approve ${personName}'s face check?`} onApprove={() => onFace(x.id, 'approve')} onReject={(r) => onFace(x.id, 'reject', r)} />
      </>
    );
    if (kind === 'address') return (
      <>
        <div style={{ flex: 1, minWidth: 260 }}>
          <Field label="Address">{[x.flatNumber && `Flat ${x.flatNumber}`, x.buildingNumber, x.street].filter(Boolean).join(' ')}, {x.city}{x.lga ? `, ${x.lga}` : ''}, {x.state}</Field>
          {x.landmark && <Field label="Landmark">{x.landmark}</Field>}
          <Field label="Result">
            <span className={`badge ${x.status === 'verified' ? 'badge-warning' : 'badge-danger'}`}>{x.status === 'verified' ? 'Partial match' : x.status === 'not_verified' ? 'Not matched' : 'Link expired'}</span>
            {x.distanceMeters != null && <span style={{ marginLeft: 8, color: 'var(--gray-600)' }}>phone was {Math.round(x.distanceMeters)} m away</span>}
          </Field>
          {x.agentNotes?.length > 0 && <Field label="Agent notes"><ul style={{ margin: 0, paddingLeft: '1.1rem' }}>{x.agentNotes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul></Field>}
          {(x.reportUrl || (x.agentLatitude != null && x.agentLongitude != null)) && (
            <Field label="Links">
              <span className="flex gap-3" style={{ flexWrap: 'wrap' }}>
                {x.reportUrl && <a href={x.reportUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>Report</a>}
                {x.agentLatitude != null && x.agentLongitude != null && <a href={`https://www.google.com/maps?q=${x.agentLatitude},${x.agentLongitude}`} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>Where the phone was</a>}
              </span>
            </Field>
          )}
        </div>
        <Actions approveLabel="Accept address" confirmText={`Accept ${personName}'s address as verified?`} onApprove={() => onAddress(x.id, 'approve')} onReject={(r) => onAddress(x.id, 'reject', r)} />
      </>
    );
    if (kind === 'guarantor') return (
      <>
        {x.addressProof
          ? <a href={x.addressProof} target="_blank" rel="noreferrer" style={{ width: 150, height: 100, borderRadius: 'var(--radius-lg)', overflow: 'hidden', background: 'var(--gray-100)', flexShrink: 0, display: 'block' }}>
              <img src={x.addressProof} alt="Proof of address" style={{ width: 150, height: 100, objectFit: 'cover' }} />
            </a>
          : <div style={{ width: 150, height: 100, borderRadius: 'var(--radius-lg)', background: 'var(--gray-100)', display: 'grid', placeItems: 'center', fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>Could not load</div>}
        <div style={{ flex: 1, minWidth: 220 }}>
          <Field label="Guarantor"><strong>{x.fullName}</strong>{x.relationship ? ` · ${x.relationship}` : ''}{x.phone ? ` · ${x.phone}` : ''}</Field>
          <Field label="Address they typed"><strong>{x.address || '—'}</strong></Field>
          {x.addressProof && <Field label="Full size"><a href={x.addressProof} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>Open the document</a></Field>}
        </div>
        <div className="flex gap-2" style={{ flexShrink: 0, alignItems: 'flex-start' }}>
          <button className="btn btn-success btn-sm" onClick={() => { if (confirm(`Does ${x.fullName}'s proof of address match the address they typed?`)) onGuarantorProof(x, 'approved'); }}>Address matches</button>
          <button className="btn btn-danger btn-sm" onClick={() => { if (confirm(`Mark ${x.fullName}'s proof of address as not accepted?`)) onGuarantorProof(x, 'rejected'); }}>Doesn&apos;t match</button>
        </div>
      </>
    );
    return (
      <>
        <a href={x.fileUrl} target="_blank" rel="noreferrer" style={{ width: 150, height: 100, borderRadius: 'var(--radius-lg)', overflow: 'hidden', background: 'var(--gray-100)', flexShrink: 0, display: 'block' }}>
          <img src={x.fileUrl} alt={x.type} style={{ width: 150, height: 100, objectFit: 'cover' }} />
        </a>
        <div style={{ flex: 1, minWidth: 200 }}>
          <Field label="Document"><strong>{String(x.type).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</strong></Field>
          <Field label="Full size"><a href={x.fileUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>Open the document</a></Field>
        </div>
        <Actions approveLabel="Verified" confirmText={`Mark this ${String(x.type).replace(/_/g, ' ')} as verified?`} onApprove={() => markDoc(x.id, 'verified')} onReject={(r) => markDoc(x.id, 'rejected', r)} />
      </>
    );
  };

  const viewSwitch = (
    <div className="flex" style={{ gap: 6, marginBottom: '1rem' }}>
      <button className={`btn btn-sm ${view === 'waiting' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setView('waiting')}>Waiting for a person ({total})</button>
      <button className={`btn btn-sm ${view === 'done' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setView('done')}>Done</button>
    </div>
  );
  if (view === 'done') return <div className="animate-fade-in">{viewSwitch}<DoneView /></div>;

  return (
    <div className="animate-fade-in">
      {viewSwitch}
      {/* ---- What is waiting ---- */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
        {KINDS.map((k) => (
          <button key={k.kind} type="button" onClick={() => setFilter(filter === k.kind ? 'all' : k.kind)} title={k.why}
            className="card" style={{ padding: '0.9rem 1rem', textAlign: 'left', cursor: 'pointer', border: filter === k.kind ? '2px solid var(--primary)' : '1px solid var(--gray-200)', background: 'var(--white)' }}>
            <div className="flex items-center" style={{ gap: 6, color: 'var(--gray-600)', fontSize: 'var(--text-sm)' }}>{k.icon}{k.label}</div>
            <div style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, color: counts[k.kind] ? 'var(--gray-900)' : 'var(--gray-400)' }}>{counts[k.kind]}</div>
          </button>
        ))}
      </div>

      <div className="flex items-center" style={{ gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 260px' }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--gray-400)' }} />
          <input className="form-input" style={{ paddingLeft: 36 }} placeholder="Search by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className={`btn btn-sm ${filter === 'all' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setFilter('all')}>All ({total})</button>
          {KINDS.map((k) => <button key={k.kind} className={`btn btn-sm ${filter === k.kind ? 'btn-primary' : 'btn-outline'}`} onClick={() => setFilter(k.kind)}>{k.label} ({counts[k.kind]})</button>)}
        </div>
        {shown.length > 0 && (
          <button className="btn btn-sm btn-ghost" onClick={() => setOpen(open.size >= shown.length ? new Set() : new Set(shown.map((p) => p.userId)))}>
            {open.size >= shown.length ? 'Fold all' : 'Open all'}
          </button>
        )}
      </div>

      {total === 0 && <div className="card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--gray-500)' }}>Nothing waiting for review. New checks that need a person will appear here.</div>}
      {total > 0 && shown.length === 0 && <div className="card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--gray-500)' }}>No customer matches this search or filter.</div>}

      {/* ---- One card per customer ---- */}
      <div className="flex flex-col" style={{ gap: '0.75rem' }}>
        {shown.map((p) => {
          const isOpen = open.has(p.userId);
          const kinds = KINDS.filter((k) => p.items.some((i) => i.kind === k.kind));
          return (
            <div key={p.userId} className="card card-elevated" style={{ padding: 0, overflow: 'hidden', borderRadius: 'var(--radius-xl)' }}>
              <div role="button" tabIndex={0} onClick={() => toggle(p.userId)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(p.userId); } }}
                className="flex items-center" style={{ gap: '0.9rem', padding: '1rem 1.25rem', cursor: 'pointer', flexWrap: 'wrap' }}>
                {isOpen ? <ChevronDown size={18} color="var(--gray-500)" /> : <ChevronRight size={18} color="var(--gray-500)" />}
                <UserAvatar userId={p.userId.includes(':') ? undefined : p.userId} name={p.name} size={40} />
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{p.name}</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{p.contact || '—'}</div>
                </div>
                <div className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {kinds.map((k) => {
                    const n = p.items.filter((i) => i.kind === k.kind).length;
                    return <span key={k.kind} className="badge badge-warning flex items-center" style={{ gap: 4 }}>{k.icon}{k.label}{n > 1 ? ` ×${n}` : ''}</span>;
                  })}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', whiteSpace: 'nowrap' }}>waiting {waited(p.oldest)}</div>
              </div>

              {isOpen && (
                <div style={{ borderTop: '1px solid var(--gray-100)' }}>
                  {KINDS.filter((k) => p.items.some((i) => i.kind === k.kind)).map((k) => (
                    <div key={k.kind} style={{ padding: '0.9rem 1.25rem', borderBottom: '1px solid var(--gray-100)' }}>
                      <div className="flex items-center" style={{ gap: 6, fontWeight: 700, fontSize: 'var(--text-sm)', marginBottom: '0.15rem' }}>{k.icon}{k.label}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.6rem' }}>{k.why}</div>
                      <div className="flex flex-col" style={{ gap: '0.75rem' }}>
                        {p.items.filter((i) => i.kind === k.kind).map((i) => (
                          <div key={i.data.id} style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-start', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', padding: '0.75rem 1rem' }}>
                            {renderItem(i.kind, i.data, p.name)}
                            <div style={{ width: '100%', fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>Since {when(i.at)}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- Done: every finished check ----------------

type HistoryItem = {
  id: string; kind: 'bvn' | 'face' | 'address' | 'doc' | 'guarantor' | 'rider'; userId: string;
  user: { id: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null };
  at: string; result: 'passed' | 'failed' | 'cancelled' | 'waiting'; label: string; detail: string | null; byStaff: boolean;
};
const HISTORY_ICON: Record<HistoryItem['kind'], ReactNode> = {
  bvn: <Fingerprint size={14} />, face: <ScanFace size={14} />, address: <Home size={14} />, doc: <FileText size={14} />, guarantor: <Users size={14} />, rider: <Bike size={14} />,
};
const RESULT: Record<HistoryItem['result'], { text: string; badge: string }> = {
  passed: { text: 'Passed', badge: 'badge-success' },
  failed: { text: 'Failed', badge: 'badge-danger' },
  cancelled: { text: 'Not finished', badge: 'badge-default' },
  waiting: { text: 'Waiting', badge: 'badge-warning' },
};

function DoneView() {
  const [days, setDays] = useState(30);
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [result, setResult] = useState<HistoryItem['result'] | 'all'>('all');
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetch(`/api/admin/compliance/history?days=${days}`, { credentials: 'same-origin' })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load.'); setItems(d.data); })
      .catch((e) => setError(e.message));
  }, [days]);

  const needle = q.trim().toLowerCase();
  const people = useMemo(() => {
    const map = new Map<string, { userId: string; name: string; contact: string; latest: string; items: HistoryItem[] }>();
    for (const i of items ?? []) {
      if (result !== 'all' && i.result !== result) continue;
      const name = `${i.user.firstName ?? ''} ${i.user.lastName ?? ''}`.trim() || 'Customer';
      const contact = [i.user.email && !/@phone\.dandoev\./.test(i.user.email) ? i.user.email : null, i.user.phone].filter(Boolean).join(' · ');
      if (needle && !name.toLowerCase().includes(needle) && !contact.toLowerCase().includes(needle)) continue;
      const p = map.get(i.userId) ?? { userId: i.userId, name, contact, latest: i.at, items: [] };
      p.items.push(i);
      if (i.at > p.latest) p.latest = i.at;
      map.set(i.userId, p);
    }
    return [...map.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  }, [items, result, needle]);
  const count = (r: HistoryItem['result']) => (items ?? []).filter((i) => i.result === r).length;
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <div className="flex items-center" style={{ gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 260px' }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--gray-400)' }} />
          <input className="form-input" style={{ paddingLeft: 36 }} placeholder="Search by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="form-select" style={{ width: 'auto' }} value={days} onChange={(e) => { setItems(null); setError(null); setDays(Number(e.target.value)); }}>
          <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option>
        </select>
        <div className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className={`btn btn-sm ${result === 'all' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setResult('all')}>All ({items?.length ?? 0})</button>
          {(['passed', 'failed', 'cancelled', 'waiting'] as const).map((r) => (
            <button key={r} className={`btn btn-sm ${result === r ? 'btn-primary' : 'btn-outline'}`} onClick={() => setResult(r)}>{RESULT[r].text} ({count(r)})</button>
          ))}
        </div>
      </div>
      <p style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>
        Every check customers went through: BVN, face, address, documents, guarantor proofs and rider work. &quot;Not finished&quot; means the customer stopped (for example closed the face scan) or the link expired.
      </p>

      {error && <div className="badge badge-danger" style={{ padding: '0.75rem 1rem' }}>{error}</div>}
      {!items && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}
      {items && people.length === 0 && <div className="card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--gray-500)' }}>No checks for this period, search or filter.</div>}

      <div className="flex flex-col" style={{ gap: '0.75rem' }}>
        {people.map((p) => {
          const isOpen = open.has(p.userId);
          const tally = (['passed', 'failed', 'cancelled', 'waiting'] as const).map((r) => [r, p.items.filter((i) => i.result === r).length] as const).filter(([, n]) => n);
          return (
            <div key={p.userId} className="card card-elevated" style={{ padding: 0, overflow: 'hidden', borderRadius: 'var(--radius-xl)' }}>
              <div role="button" tabIndex={0} onClick={() => toggle(p.userId)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(p.userId); } }}
                className="flex items-center" style={{ gap: '0.9rem', padding: '1rem 1.25rem', cursor: 'pointer', flexWrap: 'wrap' }}>
                {isOpen ? <ChevronDown size={18} color="var(--gray-500)" /> : <ChevronRight size={18} color="var(--gray-500)" />}
                <UserAvatar userId={p.userId} name={p.name} size={40} />
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{p.name}</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{p.contact || '—'}</div>
                </div>
                <div className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {tally.map(([r, n]) => <span key={r} className={`badge ${RESULT[r].badge}`}>{n} {RESULT[r].text.toLowerCase()}</span>)}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', whiteSpace: 'nowrap' }}>last {when(new Date(p.latest).getTime())}</div>
              </div>
              {isOpen && (
                <div style={{ borderTop: '1px solid var(--gray-100)' }}>
                  {p.items.map((i) => (
                    <div key={`${i.kind}:${i.id}`} className="flex items-center" style={{ gap: '0.75rem', padding: '0.6rem 1.25rem', borderBottom: '1px solid var(--gray-100)', flexWrap: 'wrap', fontSize: 'var(--text-sm)' }}>
                      <span style={{ color: 'var(--gray-500)', display: 'flex' }}>{HISTORY_ICON[i.kind]}</span>
                      <div style={{ flex: '1 1 240px' }}>
                        <div style={{ fontWeight: 600 }}>{i.label}</div>
                        {i.detail && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{i.detail}</div>}
                      </div>
                      <span className={`badge ${RESULT[i.result].badge}`}>{RESULT[i.result].text}{i.byStaff ? ' · by staff' : ''}</span>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', whiteSpace: 'nowrap' }}>{when(new Date(i.at).getTime())}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
