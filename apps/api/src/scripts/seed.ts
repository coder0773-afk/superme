/**
 * Creates the public example profile linked from the home page (super.me/oliver-grant).
 * The person is fictional. Safe to run repeatedly. Usage: pnpm --filter @superme/api seed
 */
import { createDb, eq, handles, profiles, profileVersions, users } from '@superme/db';
import { defaultVisibility, ProfileContentSchema } from '@superme/shared';

const HANDLE = 'oliver-grant';
const content = ProfileContentSchema.parse({
  name: 'Oliver Grant', profession: 'Product Manager', designation: 'Senior Product Manager – Enterprise AI', organization: 'Nexora Systems',
  headline: 'Leading digital transformation and AI automation for enterprise operations',
  about: 'I help large organisations turn messy, manual operations into simple, automated digital workflows. I care about products that quietly save people hours every week.',
  summary: 'Product leader with 13 years across enterprise systems, ERP modernisation and AI-driven process automation. I have shipped platforms used by 40,000+ employees across banking, logistics and public sector clients, working closely with engineering, operations and C-level stakeholders from discovery to delivery.',
  yearsExp: 13, location: { city: 'Berlin', region: 'Berlin', country: 'Germany' },
  skills: ['Product Strategy', 'AI Automation', 'Digital Transformation', 'Enterprise Systems', 'Stakeholder Management', 'Agile & Scrum', 'Roadmapping'],
  specializations: ['Enterprise workflow automation', 'GenAI copilots for operations', 'ERP modernisation'],
  interests: ['Applied AI', 'Long-distance cycling', 'Mystery novels'],
  experience: [
    { org: 'Nexora Systems', role: 'Senior Product Manager – Enterprise AI', start: '2021', end: 'Present', description: 'Own the AI automation platform used by 120+ enterprise clients. Launched a document-intelligence copilot that cut invoice processing time by 68%.' },
    { org: 'Brightline Logistics', role: 'Product Manager – Digital Transformation', start: '2017', end: '2021', description: 'Led a 3-year ERP modernisation programme for a global logistics client across 14 countries.' },
    { org: 'Fernhill Consulting', role: 'Associate Product Manager', start: '2012', end: '2017', description: 'Shipped workflow tools for banking clients; introduced a delivery playbook adopted across 6 accounts.' }
  ],
  education: [
    { institution: 'Technical University of Munich', qualification: 'MSc, Management & Technology', year: '2012' },
    { institution: 'University of Stuttgart', qualification: 'BSc, Computer Science', year: '2010' }
  ],
  social: { linkedin: 'https://www.linkedin.com/in/example', website: 'https://example.com' },
  openTo: ['Collaborations', 'Speaking & events', 'Mentoring'],
  contact: { email: 'oliver@example.com', phone: '' },
  personal: { about: 'Weekends are for long cycling rides along the river and a good mystery novel. I volunteer teaching digital skills.', languages: ['German', 'English', 'Spanish'] }
});

const { db, pool } = createDb(process.env.DATABASE_URL, 1);
const existing = (await db.select().from(handles).where(eq(handles.handle, HANDLE)).limit(1))[0];
if (existing) {
  console.log('example profile already exists');
} else {
  await db.transaction(async (tx) => {
    const u = (await tx.insert(users).values({ email: 'example-profile@superme.invalid' }).returning())[0]!;
    const vis = defaultVisibility();
    let p = (await tx.insert(profiles).values({ userId: u.id, handle: HANDLE, mode: 'indexed', content, visibility: vis, coverSeed: 3 }).returning())[0]!;
    await tx.insert(handles).values({ handle: HANDLE, profileId: p.id });
    const v = (await tx.insert(profileVersions).values({ profileId: p.id, content, visibility: vis, source: 'seed' }).returning())[0]!;
    p = (await tx.update(profiles).set({ publishedVersionId: v.id, publishedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
  });
  console.log(`example profile created at /${HANDLE}`);
}
await pool.end();
