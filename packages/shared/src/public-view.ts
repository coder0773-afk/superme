import { PHONE_RE, ProfileContent, Visibility } from './schema.js';
import { isEmail, isUrl } from './util.js';

/** Strip everything the owner chose to hide. The API only ever returns this to visitors. */
export function publicContent(c: ProfileContent, v: Visibility): ProfileContent {
  const out: ProfileContent = JSON.parse(JSON.stringify(c));
  if (!v.email) out.contact.email = '';
  if (!v.phone) out.contact.phone = '';
  if (v.location === 'city') out.location = { city: out.location.city, region: '', country: out.location.country };
  if (v.location === 'hidden') out.location = { city: '', region: '', country: '' };
  const sec = v.sections;
  if (!sec.about) { out.about = ''; out.summary = ''; }
  if (!sec.expertise) { out.skills = []; out.specializations = []; }
  if (!sec.experience) out.experience = [];
  if (!sec.education) out.education = [];
  if (!sec.personal) { out.personal = { about: '', languages: [] }; out.interests = []; }
  if (!sec.online) for (const k of Object.keys(out.social) as (keyof typeof out.social)[]) out.social[k] = '';
  if (!sec.featured) out.featured = [];
  // Content saved before links were validated (SM-008) may still hold unsafe values: never hand them to visitors.
  for (const k of Object.keys(out.social) as (keyof typeof out.social)[]) if (out.social[k] && !isUrl(out.social[k])) out.social[k] = '';
  out.featured = out.featured.filter((f) => isUrl(f.url));
  if (out.contact.email && !isEmail(out.contact.email)) out.contact.email = '';
  if (out.contact.phone && !PHONE_RE.test(out.contact.phone)) out.contact.phone = '';
  if (out.photo && !/^https:\/\//.test(out.photo)) out.photo = '';
  return out;
}

/** Profile completeness for the owner dashboard (0-100). */
export function completeness(c: ProfileContent): { pct: number; missing: string[] } {
  const checks: [boolean, string][] = [
    [!!c.name, 'Your name'], [!!c.headline, 'A headline'], [!!c.about, 'An about line'], [!!c.photo, 'A photo'],
    [!!(c.location.city || c.location.country), 'Where you are'], [c.skills.length >= 3, 'At least 3 skills'],
    [Object.values(c.social).some(Boolean), 'A link to your work or socials'],
    [c.experience.length > 0 || !!c.personal.about, 'Your work or something about life outside it'],
    [c.openTo.length > 0, 'What you’re open to']
  ];
  const done = checks.filter(([ok]) => ok).length;
  return { pct: Math.round((done / checks.length) * 100), missing: checks.filter(([ok]) => !ok).map(([, l]) => l) };
}
