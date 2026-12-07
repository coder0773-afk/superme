export const PROFESSIONS = [
  'Product Manager', 'Software Developer', 'Data Scientist', 'Doctor', 'Entrepreneur', 'Teacher', 'Lawyer',
  'Designer', 'Digital Marketer', 'Photographer', 'Consultant', 'Student', 'Content Creator', 'Artist / Musician',
  'Personal profile', 'Other'
] as const;

export const OPEN_TO = [
  'Collaborations', 'Brand partnerships', 'Freelance projects', 'Job opportunities', 'Speaking & events',
  'Mentoring', 'Media & interviews', 'Just saying hello'
] as const;

export const SOCIAL_KEYS = ['linkedin', 'instagram', 'youtube', 'twitter', 'github', 'website', 'portfolio'] as const;
export type SocialKey = (typeof SOCIAL_KEYS)[number];

export const SOCIAL_LABELS: Record<SocialKey, string> = {
  linkedin: 'LinkedIn', instagram: 'Instagram', youtube: 'YouTube', twitter: 'X (Twitter)',
  github: 'GitHub', website: 'Website', portfolio: 'Portfolio'
};

export const SKILL_SUGGESTIONS: Record<string, string[]> = {
  'Product Manager': ['Product Strategy', 'Roadmapping', 'Stakeholder Management', 'AI Automation', 'Agile & Scrum', 'User Research', 'Data Analysis'],
  'Software Developer': ['JavaScript', 'TypeScript', 'React', 'Node.js', 'Python', 'System Design', 'AWS'],
  'Data Scientist': ['Python', 'Machine Learning', 'SQL', 'Statistics', 'LLM Applications', 'MLOps'],
  Doctor: ['Clinical Diagnosis', 'Patient Care', 'Preventive Medicine', 'Clinical Research'],
  Entrepreneur: ['Fundraising', 'Go-to-Market', 'Team Building', 'Business Strategy'],
  Teacher: ['Curriculum Design', 'Classroom Management', 'EdTech Tools', 'Mentoring'],
  Lawyer: ['Contract Drafting', 'Litigation', 'Corporate Law', 'Legal Research'],
  Designer: ['Product Design', 'Figma', 'Design Systems', 'User Research', 'Prototyping'],
  'Digital Marketer': ['SEO', 'Performance Marketing', 'Content Strategy', 'Marketing Analytics'],
  Photographer: ['Portrait Photography', 'Lightroom', 'Visual Storytelling', 'Photo Editing'],
  Consultant: ['Strategy', 'Change Management', 'Financial Modelling', 'Stakeholder Management'],
  Student: ['Python', 'Research', 'Communication', 'Problem Solving'],
  'Content Creator': ['Video Editing', 'Storytelling', 'Instagram Growth', 'Brand Partnerships', 'Video Production'],
  'Artist / Musician': ['Performance', 'Songwriting', 'Music Production', 'Visual Art'],
  'Personal profile': ['Communication', 'Travel', 'Cooking', 'Volunteering'],
  Other: ['Communication', 'Leadership', 'Problem Solving']
};

/** Handles that can never be claimed: routes, staff words and obvious impersonation bait. */
export const RESERVED_HANDLES = new Set([
  'admin', 'administrator', 'api', 'app', 'auth', 'billing', 'blog', 'create', 'dashboard', 'edit', 'help', 'home',
  'inbox', 'legal', 'login', 'logout', 'me', 'new', 'pricing', 'privacy', 'profile', 'root', 'security', 'settings',
  'sign-in', 'signin', 'sign-up', 'signup', 'sitemap', 'staff', 'static', 'status', 'superme', 'super-me', 'support',
  'system', 'terms', 'www', 'about', 'how-it-works', 'contact', 'robots', 'favicon', 'og', '_next', 'assets',
  // Internal render route for public profiles (apps/web/app/profile-render); never a user handle.
  'profile-render'
]);

export const LIMITS = {
  storyMax: 4000,
  storyMin: 40,
  otpTtlSeconds: 600,
  otpMaxAttempts: 5,
  otpResendSeconds: 30,
  otpPerEmailPerHour: 5,
  otpPerIpPerHour: 20,
  // Code checks per IP per hour (SM-003). Generous enough for a shared office or mobile carrier NAT; per-email
  // guessing is already bounded to otpPerEmailPerHour × otpMaxAttempts by the atomic attempt counter.
  otpVerifyPerIpPerHour: 60,
  draftsPerUserPerDay: 10,
  draftsPerAnonPerDay: 3,
  anonDraftTtlDays: 7,
  /** Drafts owned by an account (claimed at sign-in, or started while signed in): owner decision 2026-12-07 (SM-026). */
  ownedDraftTtlDays: 30,
  handleRedirectDays: 90
} as const;
