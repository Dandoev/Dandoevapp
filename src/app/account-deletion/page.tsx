import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalList, LegalPage, LegalSection } from '@/components/layout/LegalPage';
import { DELETION_REVIEW_DAYS } from '@/lib/account-deletion';
import { getSupportContact } from '@/lib/support-contact';

// Google Play asks for this public page. What is erased and kept follows performAccountDeletion().
export const dynamic = 'force-dynamic'; // the contact details are set by staff in the admin

export const metadata: Metadata = {
  title: 'Delete your account | DandoEv',
  description: 'How to delete your DandoEv or DandoEv Riders account, and what happens to your information.',
};

const link = { color: 'var(--primary)', textDecoration: 'underline' };

export default async function AccountDeletionPage() {
  const contact = await getSupportContact();
  const mail = contact.email && `mailto:${contact.email}?subject=${encodeURIComponent('Delete my DandoEv account')}&body=${encodeURIComponent('Please delete my DandoEv account.\n\nName:\nPhone number on the account:\n')}`;

  return (
    <LegalPage title="Delete your account" subtitle="For the DandoEv and DandoEv Riders apps, by DandoEv Limited">
      <LegalSection title="In the app">
        <LegalList items={[
          <><strong>DandoEv Riders:</strong> open Account, then Delete account at the bottom.</>,
          <><strong>DandoEv:</strong> open Profile, then Delete account.</>,
        ]} />
        <p>Both apps use the same account, so deleting it in one deletes it in both.</p>
      </LegalSection>

      <LegalSection title="Without the app">
        {contact.email || contact.phone ? (
          <p>
            {contact.email && <><a href={mail} style={link}>Email {contact.email}</a> with your name and the phone number on your account.</>}
            {contact.phone && <>{contact.email ? ' Or call ' : 'Call '}<a href={`tel:${contact.phone.replace(/\s/g, '')}`} style={link}>{contact.phone}</a>{contact.hours && ` (${contact.hours})`}.</>}
            {' '}We will check that it is you before we delete anything.
          </p>
        ) : (
          <p>Contact DandoEv support and ask for your account to be deleted. We will check that it is you first.</p>
        )}
      </LegalSection>

      <LegalSection title="What happens next">
        <p>We review each request within {DELETION_REVIEW_DAYS} days. We can only delete an account once:</p>
        <LegalList items={[
          'your bike plan is finished and nothing is owed;',
          'there is no open recovery case;',
          'your wallet is empty. Withdraw any money to your bank first.',
        ]} />
      </LegalSection>

      <LegalSection title="What we erase">
        <LegalList items={[
          'Your login, name, email, phone number, date of birth, address and profile photo',
          'Your BVN, NIN, bank account and work details',
          'Identity documents that were not part of a payment plan',
          'Your emergency contact, help requests, fault reports with their photos and videos, alerts and notifications',
        ]} />
      </LegalSection>

      <LegalSection title="What we keep">
        <LegalList items={[
          'Plan, payment, receipt and security records, no longer under your name, for legal, tax and accounting purposes',
          'Documents and guarantor details that were part of a payment plan',
          'Ride and swap records of the bike',
          'Your first name, last initial and the last 4 digits of your phone number, so we can show which account was deleted',
        ]} />
        <p>See our <Link href="/privacy" style={link}>Privacy Policy</Link> for more.</p>
      </LegalSection>
    </LegalPage>
  );
}
