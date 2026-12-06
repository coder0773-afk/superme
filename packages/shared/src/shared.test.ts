import { describe, expect, it } from 'vitest';
import { autoHandle, checkHandleFormat, defaultVisibility, localDraft, publicContent, sanitizeDraft, coverSvg } from './index.js';

const SOFIA = 'Hi, I’m Sofia Martins from Lisbon, Portugal. I tell Portugal’s food stories — home kitchens, street food and the people behind them. I’ve been creating for about 6 years and have around 1.4M followers on YouTube (youtube.com/@sofiaeatstheworld) and Instagram (@sofiaeatstheworld on Instagram). I studied journalism at the University of Lisbon. Off camera I love backpacking, home cooking and volunteering at community kitchens. I’m open to brand partnerships with food and travel brands, collaborations with other creators, and media interviews. I speak Portuguese, English and Spanish. Reach me at collabs@sofiaeats.com.';

describe('localDraft', () => {
  it('extracts the core facts from a story', () => {
    const p = localDraft(SOFIA);
    expect(p.name).toBe('Sofia Martins');
    expect(p.location.city).toBe('Lisbon');
    expect(p.contact.email).toBe('collabs@sofiaeats.com');
    expect(p.social.youtube).toContain('youtube.com/@sofiaeatstheworld');
    expect(p.social.instagram).toContain('instagram.com/sofiaeatstheworld');
    expect(p.openTo).toEqual(expect.arrayContaining(['Brand partnerships', 'Collaborations', 'Media & interviews']));
    expect(p.personal.languages).toEqual(['Portuguese', 'English', 'Spanish']);
    expect(p.yearsExp).toBe(6);
  });
});

describe('sanitizeDraft', () => {
  it('drops invented junk and bad urls', () => {
    const p = sanitizeDraft({ name: '  A  B ', profession: 'Wizard', social: { website: 'not a url', github: 'github.com/ab' }, openTo: ['Mentoring', 'World domination'], contact: { email: 'nope' }, education: [{ institution: 'X', year: '99' }] });
    expect(p.name).toBe('A B');
    expect(p.profession).toBe('Other');
    expect(p.social.website).toBe('');
    expect(p.social.github).toBe('https://github.com/ab');
    expect(p.openTo).toEqual(['Mentoring']);
    expect(p.contact.email).toBe('');
    expect(p.education[0]!.year).toBe('');
  });
  it('rejects non-objects', () => { expect(() => sanitizeDraft('x')).toThrow(); });
});

describe('handles', () => {
  it('validates format and reserved words', () => {
    expect(checkHandleFormat('oliver-grant').ok).toBe(true);
    expect(checkHandleFormat('ab').ok).toBe(false);
    expect(checkHandleFormat('admin').ok).toBe(false);
    expect(checkHandleFormat('a--b').ok).toBe(false);
  });
  it('auto handles are valid', () => {
    for (let i = 0; i < 50; i++) expect(checkHandleFormat(autoHandle('Sofia Martins')).ok).toBe(true);
    expect(checkHandleFormat(autoHandle('')).ok).toBe(true);
  });
});

describe('publicContent', () => {
  it('hides what the owner hid', () => {
    const p = localDraft(SOFIA);
    const v = defaultVisibility(); v.email = false; v.sections.personal = false;
    const out = publicContent(p, v);
    expect(out.contact.email).toBe('');
    expect(out.personal.about).toBe('');
    expect(out.interests).toEqual([]);
    expect(p.contact.email).toBe('collabs@sofiaeats.com');
  });
});

describe('cover', () => {
  it('is deterministic', () => { expect(coverSvg('abc', 1)).toBe(coverSvg('abc', 1)); expect(coverSvg('abc', 1)).not.toBe(coverSvg('abc', 2)); });
});
