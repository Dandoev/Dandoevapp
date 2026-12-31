import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalList, LegalPage, LegalSection } from '@/components/layout/LegalPage';
import { getInvoiceSettings } from '@/lib/invoice-settings';
import { getSupportContact } from '@/lib/support-contact';

// Public: linked from the App Store, Google Play, both apps and the website.
// Keep it true to the code: what is asked for (User, Guarantor, Ops* in schema.prisma), who gets it
// (lib/integration-settings.ts) and what deletion does (lib/account-deletion.ts).
export const dynamic = 'force-dynamic'; // the contact details are set by staff in the admin

export const metadata: Metadata = {
  title: 'Privacy Policy | DandoEv',
  description: 'What DandoEv and DandoEv Riders collect, why, who we share it with, and your choices.',
};

export default async function PrivacyPage() {
  const [contact, address] = await Promise.all([
    getSupportContact(),
    getInvoiceSettings().then((s) => s.company.address).catch(() => ''),
  ]);

  return (
    <LegalPage title="Privacy Policy" subtitle="Effective 31 December 2026">
      <LegalSection title="Who this covers">
        <p>
          DandoEv Limited (&quot;DandoEv&quot;, &quot;we&quot;) provides electric bikes, payment plans and battery swaps in Nigeria. This policy covers the DandoEv app,
          the DandoEv Riders app and our website. We decide how your information is used and are responsible for it under the Nigeria Data Protection Act 2023.
        </p>
        <p>Our services are for people aged 18 and over.</p>
      </LegalSection>

      <LegalSection title="What we collect">
        <LegalList items={[
          <><strong>Your account:</strong> name, phone number, email, date of birth, address and profile photo.</>,
          <><strong>Identity checks:</strong> your BVN and NIN, a selfie or short face check, and documents such as an ID or utility bill.</>,
          <><strong>Work and money:</strong> the work you do, your income, bank account details, and, if you link a bank account, its statements and balance. We use these to decide on a payment plan.</>,
          <><strong>Payments:</strong> plan payments, wallet activity, savings, swaps and receipts. Card details go to our payment company, and we do not store your card number.</>,
          <><strong>Your guarantors:</strong> their name, contact details, address, work, NIN, photo and documents, which you or they give us.</>,
          <><strong>Your bike:</strong> its location, rides, speed, charge, lock and alarm events, faults and battery swaps. The bike sends this itself, including when the app is closed.</>,
          <><strong>Your phone&apos;s location:</strong> only while you use the app and only if you allow it: to check the address on an application, find service centres near you, place a road hazard you report, or send for help.</>,
          <><strong>What you send us:</strong> photos, videos and their sound, notes and road-hazard reports.</>,
          <><strong>Your emergency contact:</strong> the name and phone number you choose to add.</>,
          <><strong>Sign-ins and devices:</strong> IP address, approximate location of the sign-in, the type of device, and a notification token.</>,
        ]} />
      </LegalSection>

      <LegalSection title="How we use it">
        <LegalList items={[
          'To provide your account, bike, payment plan, wallet, battery swaps and service.',
          'To confirm who you are and prevent fraud, as the law and our payment partners require.',
          'To decide whether we can offer a plan. Staff review applications.',
          'To collect payments that are due and to follow up on missed ones. This can include locating or locking a bike when a plan is not paid or a bike is stolen.',
          'To keep riders safe: theft alerts, road warnings and emergency requests.',
          'To send codes, receipts, reminders and service messages, and to answer you.',
        ]} />
        <p>We do this to carry out our agreement with you, to meet legal duties, for our legitimate interest in protecting our bikes and customers, or with your permission.</p>
        <p><strong>We do not sell your information, show ads, or track you across other companies&apos; apps and websites.</strong></p>
      </LegalSection>

      <LegalSection title="Who we share it with">
        <LegalList items={[
          <><strong>Identity and bank checks:</strong> Mono, Dojah and BytID.</>,
          <><strong>Payments:</strong> Paystack and Mono, and the banks involved.</>,
          <><strong>Messages:</strong> Termii (SMS), Resend (email), and Apple and Google (notifications).</>,
          <><strong>Maps and sign-in location:</strong> Google Maps and IPinfo.</>,
          <><strong>Battery swaps:</strong> Yunku, which runs the swap cabinets.</>,
          <><strong>Hosting and error reports:</strong> Supabase, Amazon Web Services and Sentry.</>,
          <><strong>Your guarantors:</strong> what they need to know about the plan they agreed to support.</>,
          <><strong>Your emergency contact:</strong> your location, when you send for help or do not answer after a fall while riding.</>,
          <><strong>Authorities and recovery partners:</strong> when the law requires it, or to recover a debt or a stolen bike.</>,
        ]} />
        <p>Road hazards you report are shown to other riders without your name. Some of these companies store information outside Nigeria. When they do, we ask them to protect it as this policy describes.</p>
      </LegalSection>

      <LegalSection title="How we protect it">
        <p>Information is encrypted when it travels between your phone and us. Your BVN, NIN and bank account number are also encrypted where we store them. Only staff who need your information for their work can open it.</p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <p>
          We keep your information while you have an account or a plan with us. When your account is deleted we erase your personal details, but keep some
          records we need for legal, tax and debt purposes. The <Link href="/account-deletion" style={{ color: 'var(--primary)', textDecoration: 'underline' }}>account deletion page</Link> lists what is erased and what is kept.
        </p>
      </LegalSection>

      <LegalSection title="Your choices and rights">
        <LegalList items={[
          'Ask for a copy of your information, or ask us to correct it.',
          <>Ask us to delete your account, in the app or from the <Link href="/account-deletion" style={{ color: 'var(--primary)', textDecoration: 'underline' }}>account deletion page</Link>.</>,
          'Object to how we use your information, or withdraw a permission you gave.',
          'Turn off location, camera or notifications in your phone’s settings. The features that need them will stop working.',
          'Complain to the Nigeria Data Protection Commission (ndpc.gov.ng) if you are not happy with our answer.',
        ]} />
      </LegalSection>

      <LegalSection title="Changes">
        <p>If we change this policy we will update this page and its date, and tell you in the app if the change is important.</p>
      </LegalSection>

      <LegalSection id="contact" title="Contact us">
        <p>
          DandoEv Limited{address && <>, {address}</>}
          {contact.email && <><br />Email: <a href={`mailto:${contact.email}`} style={{ color: 'var(--primary)', textDecoration: 'underline' }}>{contact.email}</a></>}
          {contact.phone && <><br />Phone: <a href={`tel:${contact.phone.replace(/\s/g, '')}`} style={{ color: 'var(--primary)', textDecoration: 'underline' }}>{contact.phone}</a>{contact.hours && ` (${contact.hours})`}</>}
        </p>
      </LegalSection>
    </LegalPage>
  );
}
