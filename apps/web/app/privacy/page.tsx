import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy notice' };

/** Plain-language notice shown at sign-up (DPDP Act 2023 / DPDP Rules 2025). Have counsel review before launch. */
export default function Privacy() {
  return (
    <div className="container page legal">
      <h1>Privacy notice</h1>
      <p>Version 2026-11-privacy-v1. This notice explains what Super Me collects, why, and the choices you have. It is written to meet India’s Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025.</p>
      <h2>What we collect</h2>
      <ul>
        <li><b>Your email address</b>, to verify you and let you sign in.</li>
        <li><b>What you write about yourself</b>, to draft your profile. It is kept with your draft for up to 7 days and deleted once you publish.</li>
        <li><b>Your profile</b> — the details you choose to publish, and older versions so you can undo changes.</li>
        <li><b>Basic security records</b> — sign-in times, IP address and browser type, to protect your account.</li>
      </ul>
      <h2>Why we use it</h2>
      <p>Only to create, host and protect your profile. We don’t sell your data or show ads, and the AI service that drafts your profile is contractually barred from training on what you write.</p>
      <h2>Who can see your profile</h2>
      <p>You choose: private (only you), anyone with your link, or anyone including search engines. You can hide your email, phone, location or any section at any time.</p>
      <h2>Where it is stored</h2>
      <p>On servers in Mumbai, India. Drafting may be processed by our AI provider outside India under contract.</p>
      <h2>Your rights</h2>
      <ul>
        <li>Download everything we hold about you from your dashboard.</li>
        <li>Correct any detail by editing your profile.</li>
        <li>Delete your account from your dashboard. Your profile leaves the web immediately, and backups are erased within 30 days.</li>
        <li>Withdraw consent at any time by deleting your account.</li>
      </ul>
      <h2>Age</h2>
      <p>Super Me is for people aged 18 or over.</p>
      <h2>Grievances</h2>
      <p>Write to our grievance officer at <a href="mailto:grievance@superme.in">grievance@superme.in</a>. We reply within 7 days. You can also complain to the Data Protection Board of India.</p>
    </div>
  );
}
