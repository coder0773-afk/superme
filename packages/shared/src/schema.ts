import { z } from 'zod';
import { OPEN_TO, PROFESSIONS, SOCIAL_KEYS } from './constants.js';
import { isEmail, isUrl, normUrl } from './util.js';

const s = (max: number) => z.string().trim().max(max).default('');

/**
 * One validator for every write path: editor, draft update and AI output (SM-008). These values become `href`s on
 * the public page, so only http(s) addresses with a real hostname are accepted. A bare address ("site.com/me") is
 * completed to https; anything else with a scheme (javascript:, data:, vbscript:) fails to parse or is refused.
 */
export const PHONE_RE = /^\+?[\d\s().-]{6,20}$/;
const url = (max: number) => z.string().trim().max(max).transform(normUrl)
  .refine((v) => v === '' || isUrl(v), 'Enter a web address, like https://example.com').default('');
const email = z.string().trim().max(80).refine((v) => v === '' || isEmail(v), 'Enter a valid email address').default('');
const phone = z.string().trim().max(20).refine((v) => v === '' || PHONE_RE.test(v), 'Use digits, spaces, +, ( ) and - only').default('');

export const LocationSchema = z.object({ city: s(40), region: s(40), country: s(40) });
export const ExperienceSchema = z.object({ role: s(80), org: s(80), start: s(20), end: s(20), description: s(300) });
export const EducationSchema = z.object({ institution: s(100), qualification: s(100), year: s(4) });
export const FeaturedSchema = z.object({
  type: z.enum(['Article', 'Project', 'Video', 'Portfolio']).default('Project'),
  title: s(100), url: url(200), description: s(80)
});
export const SocialSchema = z.object(
  Object.fromEntries(SOCIAL_KEYS.map((k) => [k, url(200)])) as Record<(typeof SOCIAL_KEYS)[number], ReturnType<typeof url>>
);
export const PersonalSchema = z.object({ about: s(320), languages: z.array(z.string().trim().max(30)).max(8).default([]) });

/** Everything an owner can say about themselves. Every field is optional: personal or professional, or both. */
export const ProfileContentSchema = z.object({
  name: s(60),
  profession: z.enum(PROFESSIONS).default('Personal profile'),
  designation: s(80),
  organization: s(80),
  headline: s(120),
  about: s(400),
  summary: s(700),
  yearsExp: z.union([z.number().int().min(0).max(60), z.literal('')]).default(''),
  location: LocationSchema.default({ city: '', region: '', country: '' }),
  skills: z.array(z.string().trim().max(60)).max(12).default([]),
  specializations: z.array(z.string().trim().max(60)).max(6).default([]),
  interests: z.array(z.string().trim().max(60)).max(10).default([]),
  experience: z.array(ExperienceSchema).max(8).default([]),
  education: z.array(EducationSchema).max(6).default([]),
  social: SocialSchema.default(Object.fromEntries(SOCIAL_KEYS.map((k) => [k, ''])) as never),
  featured: z.array(FeaturedSchema).max(6).default([]),
  openTo: z.array(z.enum(OPEN_TO)).default([]),
  contact: z.object({ email, phone }).default({ email: '', phone: '' }),
  personal: PersonalSchema.default({ about: '', languages: [] }),
  /** Set by the server only (no upload yet): client values are ignored on every write path (SM-008). */
  photo: s(300)
});
export type ProfileContent = z.infer<typeof ProfileContentSchema>;

export const PRIVACY_MODES = ['private', 'link', 'indexed'] as const;
export const PrivacyModeSchema = z.enum(PRIVACY_MODES);
export type PrivacyMode = z.infer<typeof PrivacyModeSchema>;

/** What the owner shows publicly, per section and per field. */
export const VisibilitySchema = z.object({
  email: z.boolean().default(true),
  phone: z.boolean().default(false),
  location: z.enum(['full', 'city', 'hidden']).default('full'),
  sections: z.object({
    about: z.boolean().default(true), expertise: z.boolean().default(true), experience: z.boolean().default(true),
    education: z.boolean().default(true), personal: z.boolean().default(true), online: z.boolean().default(true),
    featured: z.boolean().default(true)
  }).default({ about: true, expertise: true, experience: true, education: true, personal: true, online: true, featured: true })
});
export type Visibility = z.infer<typeof VisibilitySchema>;

export const FocusSchema = z.enum(['both', 'work', 'personal']);
export type Focus = z.infer<typeof FocusSchema>;

export const emptyProfile = (): ProfileContent => ProfileContentSchema.parse({});
export const defaultVisibility = (): Visibility => VisibilitySchema.parse({});

/* ---------- API request bodies ---------- */
export const EmailSchema = z.string().trim().toLowerCase().email().max(254);
export const OtpRequestBody = z.object({ email: EmailSchema });
export const OtpVerifyBody = z.object({
  email: EmailSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  /** Required only when this email has no account yet (checked server-side before the code is used). */
  acceptTerms: z.boolean().optional(),
  ageConfirmed: z.boolean().optional()
});
export const DraftCreateBody = z.object({ story: z.string().trim().min(40, 'Write a little more — at least a couple of sentences').max(4000), focus: FocusSchema.default('both') });
export const DraftRefineBody = z.object({ instruction: z.string().trim().min(3).max(1500) });
export const DraftUpdateBody = z.object({ content: ProfileContentSchema });
export const PublishBody = z.object({ mode: PrivacyModeSchema });
export const ProfileUpdateBody = z.object({ content: ProfileContentSchema.optional(), visibility: VisibilitySchema.optional() });
export const PrivacyBody = z.object({ mode: PrivacyModeSchema });

export type DraftStatus = 'queued' | 'generating' | 'ready' | 'failed';
export interface DraftDto { id: string; status: DraftStatus; story: string; focus: Focus; content: ProfileContent | null; error?: string | null; claimed: boolean; }
/** `epoch` changes whenever anything a visitor could see changes (version, privacy mode, cover). */
export interface PublicProfileDto { handle: string; mode: PrivacyMode; content: ProfileContent; visibility: Visibility; publishedAt: string; coverSeed: number; epoch: string; }
/** Cheap, uncached visibility check used by the web tier before serving any cached profile render. */
export type PublicProfileMetaDto = { handle: string; epoch: string } | { redirect: string };
export interface MeDto { user: { id: string; email: string } | null; profile: null | { id: string; handle: string; mode: PrivacyMode; published: boolean; publishedAt: string | null; content: ProfileContent; visibility: Visibility; coverSeed: number }; }
