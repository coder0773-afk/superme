'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, CircleAlert, Plus, Trash2 } from 'lucide-react';
import {
  MeDto, OPEN_TO, PROFESSIONS, ProfileContent, ProfileContentSchema, SOCIAL_KEYS, SOCIAL_LABELS, Visibility
} from '@superme/shared';
import { api, ApiError, getMe } from '@/lib/api';

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export default function EditPage() {
  const router = useRouter();
  const [me, setMe] = useState<MeDto | null>(null);
  const [c, setC] = useState<ProfileContent | null>(null);
  const [v, setV] = useState<Visibility | null>(null);
  const [saved, setSaved] = useState<string>('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getMe().then((m) => {
      if (!m.user) return router.replace('/sign-in');
      if (!m.profile) return router.replace('/create');
      setMe(m); setC(m.profile.content); setV(m.profile.visibility); setSaved(JSON.stringify([m.profile.content, m.profile.visibility]));
    });
  }, [router]);
  const dirty = useMemo(() => !!c && saved !== JSON.stringify([c, v]), [c, v, saved]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (!me || !c || !v) return <div className="container page"><div className="skel" style={{ height: 400, borderRadius: 24 }} /></div>;
  const set = <K extends keyof ProfileContent>(k: K, val: ProfileContent[K]) => setC({ ...c, [k]: val });
  const save = async () => {
    setErr('');
    const parsed = ProfileContentSchema.safeParse(c);
    if (!parsed.success) { const i = parsed.error.issues[0]; setErr(`${i?.path.join(' › ')}: ${i?.message}`); return; }
    setBusy(true);
    try {
      const p = await api<MeDto['profile']>('/me/profile', { method: 'PUT', body: { content: parsed.data, visibility: v } });
      setC(p!.content); setV(p!.visibility); setSaved(JSON.stringify([p!.content, p!.visibility]));
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const text = (k: 'name' | 'designation' | 'organization' | 'headline', label: string, max: number, ph = '') => (
    <div className="field"><label className="label" htmlFor={`f-${k}`}>{label}</label><input id={`f-${k}`} className="input" maxLength={max} value={c[k]} placeholder={ph} onChange={(e) => set(k, e.target.value)} /></div>
  );
  const toggle = (on: boolean, label: string, onChange: (b: boolean) => void) => (
    <div className="row" key={label} style={{ justifyContent: 'space-between' }}><span className="small">{label}</span>
      <label className="toggle"><input type="checkbox" checked={on} aria-label={label} onChange={(e) => onChange(e.target.checked)} /><span /></label></div>
  );

  return (
    <div className="container page"><div className="onb wide">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <div><Link className="btn btn-ghost btn-sm back-link" href="/dashboard"><ArrowLeft />Dashboard</Link><h1 className="mt-8">Edit your profile</h1>
          <p className="muted">{me.profile!.published ? 'Saving updates your live profile straight away.' : 'Changes are saved to your profile.'}</p></div>
        <div className="row">{dirty ? <span className="small muted">Unsaved changes</span> : saved && <span className="small" style={{ color: 'var(--success)' }}><Check size={14} /> Saved</span>}
          <button className="btn btn-primary" onClick={save} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save changes'}</button></div>
      </div>
      {err && <div className="err-box mt-16" role="alert"><CircleAlert /><span>{err}</span></div>}

      <div className="dash-layout mt-24">
        <div className="stack">
          <div className="card pad-lg"><div className="card-title">Basics</div><div className="form-grid mt-16">
            {text('name', 'Name', 60)}
            <div className="field"><label className="label" htmlFor="f-prof">Category</label><select id="f-prof" className="select" value={c.profession} onChange={(e) => set('profession', e.target.value as ProfileContent['profession'])}>{PROFESSIONS.map((p) => <option key={p}>{p}</option>)}</select></div>
            {text('designation', 'Title or role', 80, 'e.g. Pastry chef')}
            {text('organization', 'Organisation', 80)}
            <div className="field full"><label className="label" htmlFor="f-headline">Headline</label><input id="f-headline" className="input" maxLength={120} value={c.headline} onChange={(e) => set('headline', e.target.value)} /></div>
            <div className="field"><label className="label" htmlFor="f-city">City</label><input id="f-city" className="input" maxLength={40} value={c.location.city} onChange={(e) => set('location', { ...c.location, city: e.target.value })} /></div>
            <div className="field"><label className="label" htmlFor="f-country">Country</label><input id="f-country" className="input" maxLength={40} value={c.location.country} onChange={(e) => set('location', { ...c.location, country: e.target.value })} /></div>
            <div className="field"><label className="label" htmlFor="f-years">Years of experience</label><input id="f-years" className="input" inputMode="numeric" value={c.yearsExp} onChange={(e) => { const n = parseInt(e.target.value, 10); set('yearsExp', Number.isFinite(n) ? Math.min(60, Math.max(0, n)) : ''); }} /></div>
          </div></div>

          <div className="card pad-lg"><div className="card-title">About you</div>
            <div className="field mt-16"><label className="label" htmlFor="f-about">Introduction <span className="xs subtle">{c.about.length}/400</span></label><textarea id="f-about" className="textarea" rows={3} maxLength={400} value={c.about} onChange={(e) => set('about', e.target.value)} /></div>
            <div className="field mt-16"><label className="label" htmlFor="f-summary">More about your work <span className="xs subtle">{c.summary.length}/700</span></label><textarea id="f-summary" className="textarea" rows={4} maxLength={700} value={c.summary} onChange={(e) => set('summary', e.target.value)} /></div>
            <div className="field mt-16"><label className="label" htmlFor="f-skills">Skills <span className="xs subtle">comma separated, up to 12</span></label><input id="f-skills" className="input" defaultValue={c.skills.join(', ')} onBlur={(e) => set('skills', list(e.target.value).slice(0, 12))} /></div>
          </div>

          <div className="card pad-lg"><div className="card-title">Beyond work</div>
            <div className="field mt-16"><label className="label" htmlFor="f-pabout">Life outside work <span className="xs subtle">{c.personal.about.length}/320</span></label><textarea id="f-pabout" className="textarea" rows={3} maxLength={320} value={c.personal.about} onChange={(e) => set('personal', { ...c.personal, about: e.target.value })} /></div>
            <div className="field mt-16"><label className="label" htmlFor="f-int">Interests <span className="xs subtle">comma separated</span></label><input id="f-int" className="input" defaultValue={c.interests.join(', ')} onBlur={(e) => set('interests', list(e.target.value).slice(0, 10))} /></div>
            <div className="field mt-16"><label className="label" htmlFor="f-lang">Languages <span className="xs subtle">comma separated</span></label><input id="f-lang" className="input" defaultValue={c.personal.languages.join(', ')} onBlur={(e) => set('personal', { ...c.personal, languages: list(e.target.value).slice(0, 8) })} /></div>
          </div>

          <div className="card pad-lg"><div className="row" style={{ justifyContent: 'space-between' }}><div className="card-title">Experience</div>
            <button className="btn btn-outline btn-sm" disabled={c.experience.length >= 8} onClick={() => set('experience', [...c.experience, { role: '', org: '', start: '', end: '', description: '' }])}><Plus />Add</button></div>
            <div className="stack mt-16">{c.experience.map((x, i) => (
              <div className="edit-list-item" key={i}><div className="form-grid">
                <div className="field"><label className="label">Role</label><input className="input" maxLength={80} value={x.role} onChange={(e) => set('experience', c.experience.map((y, j) => (j === i ? { ...y, role: e.target.value } : y)))} /></div>
                <div className="field"><label className="label">Organisation</label><input className="input" maxLength={80} value={x.org} onChange={(e) => set('experience', c.experience.map((y, j) => (j === i ? { ...y, org: e.target.value } : y)))} /></div>
                <div className="field"><label className="label">From</label><input className="input" maxLength={20} value={x.start} onChange={(e) => set('experience', c.experience.map((y, j) => (j === i ? { ...y, start: e.target.value } : y)))} /></div>
                <div className="field"><label className="label">To</label><input className="input" maxLength={20} value={x.end} placeholder="Present" onChange={(e) => set('experience', c.experience.map((y, j) => (j === i ? { ...y, end: e.target.value } : y)))} /></div>
                <div className="field full"><label className="label">What you did</label><textarea className="textarea" rows={2} maxLength={300} value={x.description} onChange={(e) => set('experience', c.experience.map((y, j) => (j === i ? { ...y, description: e.target.value } : y)))} /></div>
              </div><div className="row-end"><button className="btn btn-ghost btn-sm" onClick={() => set('experience', c.experience.filter((_, j) => j !== i))}><Trash2 />Remove</button></div></div>
            ))}{c.experience.length === 0 && <p className="small muted">No experience added. That’s fine for a personal profile.</p>}</div>
          </div>

          <div className="card pad-lg"><div className="row" style={{ justifyContent: 'space-between' }}><div className="card-title">Education</div>
            <button className="btn btn-outline btn-sm" disabled={c.education.length >= 6} onClick={() => set('education', [...c.education, { institution: '', qualification: '', year: '' }])}><Plus />Add</button></div>
            <div className="stack mt-16">{c.education.map((x, i) => (
              <div className="edit-list-item" key={i}><div className="form-grid">
                <div className="field"><label className="label">Institution</label><input className="input" maxLength={100} value={x.institution} onChange={(e) => set('education', c.education.map((y, j) => (j === i ? { ...y, institution: e.target.value } : y)))} /></div>
                <div className="field"><label className="label">Qualification</label><input className="input" maxLength={100} value={x.qualification} onChange={(e) => set('education', c.education.map((y, j) => (j === i ? { ...y, qualification: e.target.value } : y)))} /></div>
                <div className="field"><label className="label">Year</label><input className="input" maxLength={4} inputMode="numeric" value={x.year} onChange={(e) => set('education', c.education.map((y, j) => (j === i ? { ...y, year: e.target.value.replace(/\D/g, '') } : y)))} /></div>
              </div><div className="row-end"><button className="btn btn-ghost btn-sm" onClick={() => set('education', c.education.filter((_, j) => j !== i))}><Trash2 />Remove</button></div></div>
            ))}</div>
          </div>

          <div className="card pad-lg"><div className="card-title">Links</div><div className="form-grid mt-16">{SOCIAL_KEYS.map((k) => (
            <div className="field" key={k}><label className="label" htmlFor={`s-${k}`}>{SOCIAL_LABELS[k]}</label><input id={`s-${k}`} className="input" type="url" maxLength={200} placeholder="https://" value={c.social[k]} onChange={(e) => set('social', { ...c.social, [k]: e.target.value.trim() })} /></div>
          ))}</div></div>

          <div className="card pad-lg"><div className="card-title">Open to</div><div className="chip-row mt-16">{OPEN_TO.map((t) => {
            const on = c.openTo.includes(t);
            return <button type="button" key={t} className={`chip ${on ? 'active' : ''}`} aria-pressed={on} onClick={() => set('openTo', on ? c.openTo.filter((x) => x !== t) : [...c.openTo, t])}>{on && <Check />}{t}</button>;
          })}</div></div>
        </div>

        <aside className="stack">
          <div className="card pad-lg"><div className="card-title">Contact</div>
            <div className="field mt-16"><label className="label" htmlFor="c-email">Contact email</label><input id="c-email" className="input" type="email" maxLength={80} value={c.contact.email} onChange={(e) => set('contact', { ...c.contact, email: e.target.value.trim() })} /></div>
            <div className="field mt-16"><label className="label" htmlFor="c-phone">Phone</label><input id="c-phone" className="input" type="tel" maxLength={20} value={c.contact.phone} onChange={(e) => set('contact', { ...c.contact, phone: e.target.value })} /></div>
          </div>
          <div className="card pad-lg"><div className="card-title">What visitors see</div><div className="stack mt-16">
            {toggle(v.email, 'Show my email', (b) => setV({ ...v, email: b }))}
            {toggle(v.phone, 'Show my phone number', (b) => setV({ ...v, phone: b }))}
            <div className="field"><label className="label" htmlFor="v-loc">Location</label><select id="v-loc" className="select" value={v.location} onChange={(e) => setV({ ...v, location: e.target.value as Visibility['location'] })}><option value="full">City and country</option><option value="city">City only</option><option value="hidden">Hidden</option></select></div>
            {(Object.keys(v.sections) as (keyof Visibility['sections'])[]).map((k) => toggle(v.sections[k], `Show ${({ about: 'about', expertise: 'skills', experience: 'experience', education: 'education', personal: 'life outside work', online: 'links', featured: 'featured work' } as const)[k]}`, (b) => setV({ ...v, sections: { ...v.sections, [k]: b } })))}
          </div></div>
        </aside>
      </div>
    </div></div>
  );
}
