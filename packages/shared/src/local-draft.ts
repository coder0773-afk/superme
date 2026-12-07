import { SKILL_SUGGESTIONS } from './constants.js';
import { ProfileContent } from './schema.js';
import { sanitizeDraft } from './sanitize.js';

/** Rule-based draft used when no AI provider is configured (local dev, CI, provider outage). */
const PLACES: Record<string, [string, string, string?]> = {
  london: ['London', 'England', 'United Kingdom'], manchester: ['Manchester', 'England', 'United Kingdom'], edinburgh: ['Edinburgh', 'Scotland', 'United Kingdom'],
  dublin: ['Dublin', '', 'Ireland'], paris: ['Paris', 'Île-de-France', 'France'], lyon: ['Lyon', '', 'France'], berlin: ['Berlin', 'Berlin', 'Germany'],
  munich: ['Munich', 'Bavaria', 'Germany'], hamburg: ['Hamburg', '', 'Germany'], amsterdam: ['Amsterdam', '', 'Netherlands'], brussels: ['Brussels', '', 'Belgium'],
  lisbon: ['Lisbon', '', 'Portugal'], porto: ['Porto', '', 'Portugal'], madrid: ['Madrid', '', 'Spain'], barcelona: ['Barcelona', 'Catalonia', 'Spain'],
  rome: ['Rome', '', 'Italy'], milan: ['Milan', '', 'Italy'], vienna: ['Vienna', '', 'Austria'], zurich: ['Zurich', '', 'Switzerland'], prague: ['Prague', '', 'Czech Republic'],
  warsaw: ['Warsaw', '', 'Poland'], stockholm: ['Stockholm', '', 'Sweden'], copenhagen: ['Copenhagen', '', 'Denmark'], oslo: ['Oslo', '', 'Norway'], helsinki: ['Helsinki', '', 'Finland'],
  'new york': ['New York', 'New York', 'United States'], 'san francisco': ['San Francisco', 'California', 'United States'], 'los angeles': ['Los Angeles', 'California', 'United States'],
  chicago: ['Chicago', 'Illinois', 'United States'], austin: ['Austin', 'Texas', 'United States'], seattle: ['Seattle', 'Washington', 'United States'], boston: ['Boston', 'Massachusetts', 'United States'],
  toronto: ['Toronto', 'Ontario', 'Canada'], vancouver: ['Vancouver', 'British Columbia', 'Canada'], 'mexico city': ['Mexico City', '', 'Mexico'],
  sydney: ['Sydney', 'New South Wales', 'Australia'], melbourne: ['Melbourne', 'Victoria', 'Australia'], auckland: ['Auckland', '', 'New Zealand'], singapore: ['Singapore', '', 'Singapore'],
  tokyo: ['Tokyo', '', 'Japan'], seoul: ['Seoul', '', 'South Korea'], 'cape town': ['Cape Town', 'Western Cape', 'South Africa'], nairobi: ['Nairobi', '', 'Kenya']
};
const PROF_WORDS: [RegExp, string][] = [
  [/product manager/, 'Product Manager'], [/data scientist/, 'Data Scientist'], [/creator|youtuber|vlogger|influencer|blogger|food stories/, 'Content Creator'],
  [/developer|engineer|programmer/, 'Software Developer'], [/designer/, 'Designer'], [/doctor|physician|surgeon/, 'Doctor'],
  [/teacher|tutor|educator/, 'Teacher'], [/lawyer|advocate|attorney/, 'Lawyer'], [/founder|entrepreneur|startup/, 'Entrepreneur'],
  [/marketer|marketing/, 'Digital Marketer'], [/photographer/, 'Photographer'], [/consultant/, 'Consultant'], [/student/, 'Student'],
  [/musician|singer|artist|painter|dancer/, 'Artist / Musician']
];
const OPEN_WORDS: [RegExp, string][] = [
  [/collab/, 'Collaborations'], [/brand/, 'Brand partnerships'], [/freelance|client/, 'Freelance projects'],
  [/job|hiring|new role/, 'Job opportunities'], [/speak|talks?\b|events?/, 'Speaking & events'], [/mentor/, 'Mentoring'],
  [/media|interview|press|podcast/, 'Media & interviews']
];

export function localDraft(text: string, base?: Partial<ProfileContent>): ProfileContent {
  const t = text.replace(/[’]/g, "'");
  const lo = t.toLowerCase();
  const m = (re: RegExp): string => { const x = t.match(re); return x?.[1] ? x[1].trim() : ''; };
  const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  // A loose builder on purpose: sanitizeDraft below validates and normalises every field before anything uses it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw: Record<string, any> = { social: {}, contact: {}, location: {}, experience: [], education: [], featured: [] };
  raw.name = m(/(?:\b[Ii]'?m|\b[Ii] am|[Mm]y name is|[Tt]his is)\s+((?:[A-Z][\w.'-]+)(?:\s+[A-Z][\w.'-]+){0,2}?)(?=\s+(?:from|and|a|an|in|at|,)\b|[,.]|$)/) ||
    m(/(?:\b[Ii]'?m|\b[Ii] am|[Mm]y name is)\s+((?:[A-Z][\w.'-]+)(?:\s+[A-Z][\w.'-]+)?)/);
  raw.contact.email = m(/([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/);
  raw.contact.phone = m(/(\+?\d[\d\s-]{8,14}\d)/);
  const noMail = t.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ');
  const urls = (noMail.match(/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s,)]*)?/gi) || [])
    .map((u) => u.replace(/[.]+$/, '')).filter((u) => /[a-z]\.[a-z]{2,}/i.test(u) && !/^\d/.test(u));
  for (const u of urls) {
    const k = /linkedin\./i.test(u) ? 'linkedin' : /instagram\./i.test(u) ? 'instagram' : /youtube\.|youtu\.be/i.test(u) ? 'youtube'
      : /(^|\/\/|\.)(x|twitter)\.com/i.test(u) ? 'twitter' : /github\./i.test(u) ? 'github' : /behance\.|dribbble\./i.test(u) ? 'portfolio' : 'website';
    if (!raw.social[k]) raw.social[k] = u;
  }
  for (const h of t.match(/@([a-z0-9._]{2,30})\s+on\s+(instagram|youtube|x|twitter|github|linkedin)/gi) || []) {
    const mm = h.match(/@([a-z0-9._]{2,30})\s+on\s+(\w+)/i);
    if (!mm) continue;
    const net = mm[2]!.toLowerCase();
    const k = net === 'x' ? 'twitter' : net;
    const prefix: Record<string, string> = { instagram: 'instagram.com/', youtube: 'youtube.com/@', twitter: 'x.com/', github: 'github.com/', linkedin: 'linkedin.com/in/' };
    if (!raw.social[k]) raw.social[k] = (prefix[k] ?? "") + (mm[1] ?? "");
  }
  for (const key of Object.keys(PLACES).sort((a, b) => b.length - a.length)) {
    if (new RegExp('\\b' + key + '\\b').test(lo)) { const [c, r, co] = PLACES[key]!; raw.location = { city: c, region: r, country: co || '' }; break; }
  }
  raw.profession = (PROF_WORDS.find(([re]) => re.test(lo)) || [0, 'Personal profile'])[1];
  raw.designation = cap1(m(/(?:i'?m an?|i am an?|i work as an?|working as an?)\s+([a-z][a-z\s-]{2,40}?)(?=\s+(?:in|at|from|based|with|who|and)\b|[.,;]|$)/i));
  raw.organization = m(/\b(?:work(?:ing)? at|at)\s+((?:[A-Z][\w&.-]*)(?:\s+[A-Z][\w&.-]*){0,3})/);
  if (PLACES[String(raw.organization).toLowerCase()]) raw.organization = '';
  const yrs = lo.match(/(\d{1,2})\+?\s*(?:years|yrs)/);
  raw.yearsExp = yrs ? +yrs[1]! : '';
  const vocab = [...new Set(Object.values(SKILL_SUGGESTIONS).flat())];
  raw.skills = vocab.filter((s) => lo.includes(s.toLowerCase()));
  for (const s of SKILL_SUGGESTIONS[raw.profession] || []) if (raw.skills.length < 3) raw.skills.push(s);
  const love = m(/(?:i love|i enjoy|in my free time,? i|outside work,? i|off camera,? i love|my hobbies are)\s+([^.]+)/i);
  raw.interests = love ? love.split(/,|\band\b/).map((x) => cap1(x.trim().replace(/^(to|i)\s+/i, ''))).filter((x) => x && x.length < 40) : [];
  const langs = m(/\bspeak\s+([^.]+)/i);
  raw.personal = {
    about: (t.match(/[^.]*\b(love|enjoy|off camera|weekends?|outside work|free time|hobb)[^.]*\./i) || [''])[0]!.trim(),
    languages: langs ? langs.split(/,|\band\b/).map((x) => cap1(x.trim())).filter((x) => x && x.length < 20) : []
  };
  raw.openTo = OPEN_WORDS.filter(([re]) => re.test(lo)).map(([, v]) => v);
  const sentences = t.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]?/g) || [t];
  const intro = sentences.filter((s) => !/@|https?:|www\./i.test(s));
  raw.about = intro.slice(0, 2).join(' ').trim();
  raw.summary = intro.slice(2, 5).join(' ').trim();
  const where = raw.location.city ? ' in ' + raw.location.city : '';
  raw.headline = raw.designation ? `${raw.designation}${where}`
    : raw.profession !== 'Personal profile' ? `${raw.profession}${where}`
    : (intro[0] || '').replace(/^(hi|hello|hey)[,!. ]+/i, '').trim().slice(0, 110);
  return sanitizeDraft(raw, base);
}
