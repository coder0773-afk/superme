import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Terms' };

export default function Terms() {
  return (
    <div className="container page legal">
      <h1>Terms of use</h1>
      <p>These terms are a starting draft for review by counsel before launch.</p>
      <h2>Your profile</h2>
      <p>You must be 18 or older. What you publish must be about you and true. Don’t impersonate anyone or publish other people’s private information.</p>
      <h2>What we can remove</h2>
      <p>We may hide or remove profiles that impersonate someone, break the law, or are reported and found to be abusive. We tell you why and you can appeal.</p>
      <h2>Your link</h2>
      <p>Free links include a short random ending. If you change your link later, the old one redirects for 90 days.</p>
      <h2>Ending your account</h2>
      <p>You can delete your account at any time from your dashboard.</p>
    </div>
  );
}
