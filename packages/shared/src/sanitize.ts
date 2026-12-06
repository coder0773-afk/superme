import { OPEN_TO, PROFESSIONS, SOCIAL_KEYS } from './constants.js';
import { emptyProfile, ProfileContent, ProfileContentSchema } from './schema.js';
import { isEmail, isUrl, normUrl } from './util.js';

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown, max: number): string => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const arr = (v: unknown, max: number, len = 60): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => str(x, len))
    .filter(Boolean)
    .filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
    .slice(0, max);

export class InvalidDraftError extends Error {
  constructor() { super('The draft was not valid JSON'); }
}

/**
 * Turn model (or rule-based) output into a clean, schema-valid profile.
 * Never trusts the input: unknown keys are dropped, lengths capped, URLs and emails checked.
 * `base` keeps owner-only fields (photo, a verified contact email) the draft must not overwrite.
 */
export function sanitizeDraft(raw: unknown, base?: Partial<ProfileContent>): ProfileContent {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InvalidDraftError();
  const r = raw as Raw;
  const p = emptyProfile();
  if (base?.photo) p.photo = base.photo;
  p.name = str(r.name, 60);
  const prof = str(r.profession, 40);
  p.profession = (PROFESSIONS as readonly string[]).includes(prof) ? (prof as ProfileContent['profession']) : prof ? 'Other' : 'Personal profile';
  p.designation = str(r.designation, 80);
  p.organization = str(r.organization, 80);
  p.headline = str(r.headline, 120);
  p.about = str(r.about, 400);
  p.summary = str(r.summary, 700);
  const y = parseInt(String(r.yearsExp), 10);
  p.yearsExp = Number.isFinite(y) && y >= 0 && y <= 60 ? y : '';
  const l = obj(r.location);
  p.location = { city: str(l.city, 40), region: str(l.region, 40), country: str(l.country, 40) };
  p.skills = arr(r.skills, 12);
  p.specializations = arr(r.specializations, 6);
  p.interests = arr(r.interests, 10);
  p.experience = (Array.isArray(r.experience) ? r.experience : []).map(obj)
    .map((x) => ({ role: str(x.role, 80), org: str(x.org, 80), start: str(x.start, 20), end: str(x.end, 20), description: str(x.description, 300) }))
    .filter((x) => x.role || x.org).slice(0, 8);
  p.education = (Array.isArray(r.education) ? r.education : []).map(obj)
    .map((x) => { const yr = str(x.year, 4); return { institution: str(x.institution, 100), qualification: str(x.qualification, 100), year: /^(19|20)\d{2}$/.test(yr) ? yr : '' }; })
    .filter((x) => x.institution).slice(0, 6);
  const so = obj(r.social);
  for (const k of SOCIAL_KEYS) { const u = normUrl(str(so[k], 200)); p.social[k] = u && isUrl(u) ? u : ''; }
  const types = ['Article', 'Project', 'Video', 'Portfolio'] as const;
  p.featured = (Array.isArray(r.featured) ? r.featured : []).map(obj)
    .map((x) => ({
      type: (types as readonly string[]).includes(String(x.type)) ? (x.type as (typeof types)[number]) : 'Project',
      title: str(x.title, 100), url: normUrl(str(x.url, 200)), description: str(x.description, 80)
    }))
    .filter((x) => x.title && isUrl(x.url)).slice(0, 6);
  p.openTo = (Array.isArray(r.openTo) ? r.openTo : []).filter((t): t is (typeof OPEN_TO)[number] => (OPEN_TO as readonly string[]).includes(String(t)));
  const c = obj(r.contact);
  const em = str(c.email, 80);
  const ph = str(c.phone, 20);
  p.contact = { email: isEmail(em) ? em : base?.contact?.email || '', phone: /^\+?[\d\s-]{8,16}$/.test(ph) ? ph : '' };
  const pe = obj(r.personal);
  p.personal = { about: str(pe.about, 320), languages: arr(pe.languages, 8, 30) };
  if (!p.headline) p.headline = [p.designation || (p.profession === 'Personal profile' ? '' : p.profession), p.location.city && 'in ' + p.location.city].filter(Boolean).join(' ');
  return ProfileContentSchema.parse(p);
}
