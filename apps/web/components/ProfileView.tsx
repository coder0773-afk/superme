import { BadgeCheck, Briefcase, FileText, FolderKanban, GraduationCap, Image as ImageIcon, Languages, Mail, MapPin, PlayCircle, Star, ArrowUpRight, Phone, Sparkles } from 'lucide-react';
import { firstName, prettyUrl, ProfileContent, SOCIAL_KEYS, SOCIAL_LABELS, Visibility } from '@superme/shared';
import { Avatar } from './Avatar';
import { Cover } from './Cover';
import { PROF_ICON, SOCIAL_ICON } from './icons';

const FEAT_ICON = { Article: FileText, Project: FolderKanban, Video: PlayCircle, Portfolio: ImageIcon } as const;

/**
 * The public identity page body. Pure and server-safe: used for the live profile, the review preview
 * and the owner's dashboard preview. `content` must already be filtered by publicContent().
 */
export function ProfileView({ id, content: v, coverSeed, preview = false, visibility }: { id: string; content: ProfileContent; coverSeed: number; preview?: boolean; visibility?: Visibility }) {
  const first = firstName(v.name) || 'me';
  const socials = SOCIAL_KEYS.filter((k) => v.social[k]);
  const ProfIcon = PROF_ICON[v.profession] ?? Sparkles;
  const roleLine = [v.designation, v.organization && v.organization !== 'Independent' ? v.organization : ''].filter(Boolean).join(' at ');
  const loc = [v.location.city, v.location.city ? '' : v.location.region, v.location.country].filter(Boolean).join(', ');
  const ed0 = v.education[0];
  const facts = ([
    v.yearsExp !== '' ? [Star, `${v.yearsExp} yrs`, 'Experience'] : null,
    v.location.city || v.location.country ? [MapPin, v.location.city || v.location.country, 'Based in'] : null,
    v.organization ? [Briefcase, v.organization, 'Currently at'] : null,
    ed0 ? [GraduationCap, ed0.institution, 'Studied at'] : null
  ].filter(Boolean) as [typeof Star, string, string][]).slice(0, 4);

  const sections: { key: string; title: string; body: React.ReactNode }[] = [];
  if (v.about || v.summary || facts.length) sections.push({
    key: 'about', title: 'About me', body: <>
      {v.about && <p className="pf-lead">{v.about}</p>}
      {v.summary && <p className="pf-body">{v.summary}</p>}
      {facts.length > 0 && <div className="facts-grid">{facts.map(([I, t, k]) => <div className="fact" key={k}><I /><div><div className="fk">{k}</div><div className="ft">{t}</div></div></div>)}</div>}
    </>
  });
  if (v.skills.length || v.specializations.length) sections.push({
    key: 'expertise', title: 'Expertise', body: <>
      {v.skills.length > 0 && <div className="tag-row">{v.skills.map((s) => <span className="tag" key={s}>{s}</span>)}</div>}
      {v.specializations.length > 0 && <><h3>Specialises in</h3><div className="tag-row">{v.specializations.map((s) => <span className="tag tag-soft" key={s}>{s}</span>)}</div></>}
    </>
  });
  if (v.personal.about || v.personal.languages.length || v.interests.length) sections.push({
    key: 'personal', title: 'Beyond work', body: <>
      {v.personal.about && <p className="pf-lead">{v.personal.about}</p>}
      {v.interests.length > 0 && <><h3>Interests</h3><div className="tag-row">{v.interests.map((s) => <span className="tag tag-soft" key={s}>{s}</span>)}</div></>}
      {v.personal.languages.length > 0 && <><h3>Languages</h3><div className="tag-row">{v.personal.languages.map((s) => <span className="tag" key={s}><Languages />{s}</span>)}</div></>}
    </>
  });
  if (v.experience.length) sections.push({
    key: 'experience', title: 'Experience', body: <div className="tl">{v.experience.map((x, i) => (
      <div className="tl-row" key={i}><Avatar name={x.org || x.role} size={44} /><div className="irow-t"><div className="t">{x.role}</div>
        <div className="s">{x.org}{x.start ? ` · ${x.start}${x.end ? '–' + x.end : ''}` : ''}</div>{x.description && <p className="d">{x.description}</p>}</div></div>
    ))}</div>
  });
  if (v.education.length) sections.push({
    key: 'education', title: 'Education', body: <div className="irows">{v.education.map((x, i) => (
      <div className="irow" key={i}><span className="irow-ic"><GraduationCap /></span><div className="irow-t"><div className="t">{x.institution}</div><div className="s">{x.qualification}{x.year ? `, ${x.year}` : ''}</div></div></div>
    ))}</div>
  });
  if (v.featured.length) sections.push({
    key: 'featured', title: 'Featured', body: <div className="hscroll">{v.featured.map((f, i) => { const I = FEAT_ICON[f.type]; return (
      <a className="fcard" href={f.url} target="_blank" rel="noopener nofollow ugc" key={i}><span className="fc-type"><I />{f.type}</span><span className="fc-t">{f.title}</span>{f.description && <span className="fc-d">{f.description}</span>}<span className="fc-u">{prettyUrl(f.url)}</span></a>
    ); })}</div>
  });
  const links: React.ReactNode[] = [];
  if (v.contact.email) links.push(<a className="lk" key="email" href={`mailto:${v.contact.email}`}><span className="irow-ic"><Mail /></span><div className="irow-t"><div className="t">Email</div><div className="s">{v.contact.email}</div></div></a>);
  if (v.contact.phone) links.push(<div className="lk" key="phone"><span className="irow-ic"><Phone /></span><div className="irow-t"><div className="t">Phone</div><div className="s">{v.contact.phone}</div></div></div>);
  for (const k of socials) { const I = SOCIAL_ICON[k]; links.push(
    <a className="lk" key={k} href={v.social[k]} target="_blank" rel="noopener nofollow ugc me"><span className="irow-ic"><I /></span><div className="irow-t"><div className="t">{SOCIAL_LABELS[k]}</div><div className="s">{prettyUrl(v.social[k])}</div></div><span className="irow-go"><ArrowUpRight /></span></a>
  ); }
  if (links.length) sections.push({ key: 'links', title: 'Links & contact', body: <div className="links-grid">{links}</div> });
  else if (visibility?.sections.online !== false) sections.push({ key: 'links', title: 'Contact', body: <p className="pf-body">{first} keeps contact details private.</p> });

  return (
    <div className={`pf ${preview ? 'pf-preview' : ''}`}>
      <Cover id={id} seed={coverSeed} />
      <header className="pf-hero">
        <div className="pf-photo"><Avatar name={v.name || 'You'} seed={id} photo={v.photo} size={preview ? 112 : 148} /></div>
        <h1 className="pf-name"><span>{v.name || 'Your name'}</span></h1>
        <div className="pf-cat"><ProfIcon /><span>{v.profession}</span></div>
        <p className="pf-headline">{v.headline || 'Your headline will appear here'}</p>
        {(roleLine || loc) && <div className="pf-meta">{roleLine && <span><Briefcase />{roleLine}</span>}{loc && <span><MapPin />{loc}</span>}</div>}
        {socials.length > 0 && <div className="pf-social">{socials.map((k) => { const I = SOCIAL_ICON[k]; return <a key={k} className="circ sm" href={v.social[k]} target="_blank" rel="noopener nofollow ugc me" aria-label={SOCIAL_LABELS[k]} title={SOCIAL_LABELS[k]}><I /></a>; })}</div>}
        {!preview && sections.length > 2 && <nav className="pf-index" aria-label="On this page">{sections.map((s) => <a key={s.key} href={`#sec-${s.key}`}>{s.title}</a>)}</nav>}
      </header>
      {sections.length ? sections.map((s) => <section className="pf-sec" id={`sec-${s.key}`} key={s.key}><h2>{s.title}</h2>{s.body}</section>)
        : <div className="state"><div className="icon"><BadgeCheck /></div><h3>Nothing to show yet</h3><p>This person hasn’t made any sections public.</p></div>}
    </div>
  );
}
