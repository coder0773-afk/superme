import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { config, otpKeys } from '../config.js';
import { open } from '../common/crypto.js';
import type { EmailJob } from '../infra/queues.js';

/** Key purpose for the code sealed into an OTP email job (SM-006). */
export const OTP_SEAL = 'otp-email-job';

/** The plain code of an OTP job. Accepts the old unsealed format so jobs queued before this deploy still send. */
export function otpCodeOf(job: EmailJob): string {
  const sealed = job.data.sealedCode;
  if (sealed) {
    // Current key first, then the previous one, so jobs queued just before a key rotation still send (SM-021).
    const keys = otpKeys();
    for (const [i, k] of keys.entries()) {
      try { return open(k, OTP_SEAL, sealed); } catch (e) { if (i === keys.length - 1) throw e; }
    }
  }
  return job.data.code ?? '';
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function render(job: EmailJob): { subject: string; text: string; html: string } {
  const app = config().APP_ORIGIN;
  const wrap = (body: string) => `<!doctype html><html><body style="margin:0;background:#f4f3f6;font-family:Manrope,Segoe UI,Arial,sans-serif;color:#1d1a24"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" style="max-width:480px;background:#fff;border-radius:16px;padding:32px"><tr><td><p style="margin:0 0 24px;font-weight:700;font-size:18px;color:#4C3274">Super Me</p>${body}<p style="margin:32px 0 0;font-size:12px;color:#7a7484">You’re getting this because someone used this address on Super Me. If it wasn’t you, you can ignore this email.</p></td></tr></table></td></tr></table></body></html>`;
  switch (job.template) {
    case 'otp': {
      const code = esc(otpCodeOf(job));
      if (job.data.purpose === 'delete') {
        return {
          subject: `${code} is your code to delete your Super Me account`,
          text: `Someone asked to delete your Super Me account. If that was you, enter ${code} to confirm. It expires in 10 minutes. If it wasn’t you, don’t share this code and sign out everywhere from your dashboard.`,
          html: wrap(`<p style="margin:0 0 8px;font-size:15px">Someone asked to <b>delete your Super Me account</b>. If that was you, enter this code to confirm:</p><p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:6px">${code}</p><p style="margin:0;font-size:14px;color:#55505e">It expires in 10 minutes. If it wasn’t you, don’t share this code, and use “Sign out everywhere” on your dashboard.</p>`)
        };
      }
      return {
        subject: `${code} is your Super Me code`,
        text: `Your Super Me verification code is ${code}. It expires in 10 minutes. Never share it with anyone.`,
        html: wrap(`<p style="margin:0 0 8px;font-size:15px">Your verification code is</p><p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:6px">${code}</p><p style="margin:0;font-size:14px;color:#55505e">It expires in 10 minutes. Super Me will never ask you for this code.</p>`)
      };
    }
    case 'welcome':
      return {
        subject: 'Your Super Me profile is live',
        text: `Your profile is live at ${app}/${job.data.handle}. You can edit it or change who can see it any time from ${app}/dashboard.`,
        html: wrap(`<p style="margin:0 0 16px;font-size:15px">Your profile is live.</p><p style="margin:0 0 16px"><a href="${app}/${esc(job.data.handle ?? '')}" style="color:#4C3274;font-weight:700">${esc(new URL(app).host)}/${esc(job.data.handle ?? '')}</a></p><p style="margin:0;font-size:14px;color:#55505e">Edit it or change who can see it any time from your dashboard.</p>`)
      };
    case 'account-deleted':
      return {
        subject: 'Your Super Me account was deleted',
        text: 'Your Super Me account and profile were deleted. Remaining backups are erased within 30 days.',
        html: wrap('<p style="margin:0;font-size:15px">Your Super Me account and profile were deleted. Remaining backups are erased within 30 days.</p>')
      };
  }
}

let ses: SESv2Client | undefined;
export async function sendEmail(job: EmailJob): Promise<void> {
  const m = render(job);
  if (config().EMAIL_TRANSPORT === 'console') {
    // Never log the subject: for OTP mail it contains the code (SM-006). Local development has no inbox, so only
    // there does the console transport print the code; production refuses this transport (config.ts).
    const dev = config().NODE_ENV === 'development' && job.template === 'otp' ? ` code=${otpCodeOf(job)}` : '';
    console.log(`[email]${job.rid ? ` rid=${job.rid}` : ''} to=${job.to} template=${job.template}${dev}`);
    return;
  }
  ses ??= new SESv2Client({ region: config().AWS_REGION });
  await ses.send(new SendEmailCommand({
    FromEmailAddress: config().EMAIL_FROM,
    Destination: { ToAddresses: [job.to] },
    Content: { Simple: { Subject: { Data: m.subject, Charset: 'UTF-8' }, Body: { Text: { Data: m.text, Charset: 'UTF-8' }, Html: { Data: m.html, Charset: 'UTF-8' } } } }
  }));
}
