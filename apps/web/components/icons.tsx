import {
  AtSign, BarChart3, BookOpen, Briefcase, Camera, Code2, Compass, FolderOpen, Globe, GraduationCap, Megaphone, Music, PenTool,
  PlayCircle, Rocket, Scale, Sparkles, Stethoscope, UserRound, Video, type LucideIcon
} from 'lucide-react';
import type { SocialKey } from '@superme/shared';

export const PROF_ICON: Record<string, LucideIcon> = {
  'Product Manager': Compass, 'Software Developer': Code2, 'Data Scientist': BarChart3, Doctor: Stethoscope, Entrepreneur: Rocket,
  Teacher: GraduationCap, Lawyer: Scale, Designer: PenTool, 'Digital Marketer': Megaphone, Photographer: Camera, Consultant: Briefcase,
  Student: BookOpen, 'Content Creator': Video, 'Artist / Musician': Music, 'Personal profile': UserRound, Other: Sparkles
};

/** Neutral glyphs for each network (no brand logos). */
export const SOCIAL_ICON: Record<SocialKey, LucideIcon> = {
  linkedin: Briefcase, instagram: Camera, youtube: PlayCircle, twitter: AtSign, github: Code2, website: Globe, portfolio: FolderOpen
};
