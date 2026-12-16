'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BadgeCheck, Briefcase, Check, CircleAlert, GraduationCap, HandHeart, Handshake, Heart, House, Info, Languages,
  Link as LinkIcon, Lock, MapPin, MessageSquareText, Pencil, Plus, RotateCcw, Search, Star, UserRound
} from 'lucide-react';
import { DraftDto, firstName, Focus, LIMITS, MeDto, PrivacyMode, slugify } from '@superme/shared';
import { api, ApiError, getDraft, getMe } from '@/lib/api';
import { EXAMPLE_STORY, SITE_HOST } from '@/lib/site';
import { Orb } from '@/components/Orb';
import { ProfileView } from '@/components/ProfileView';
import { AuthForm } from '@/components/AuthForm';
import { Turnstile, turnstileEnabled } from '@/components/Turnstile';
import { clearCreateFlow, CREATE_FLOW_KEY } from '@/lib/create-store';

type Stage = 'write' | 'review' | 'verify' | 'publish';
type Saved = { stage: Stage; story: string; focus: Focus; draftId?: string; changes?: string[] };
const KEY = CREATE_FLOW_KEY;
// The part of the Web Speech API used here; TypeScript's DOM lib does not include it.
type SpeechResultEvent = { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> };
type SpeechRec = { lang: string; continuous: boolean; interimResults: boolean; onresult: (ev: SpeechResultEvent) => void; onend: () => void; onerror: () => void; start: () => void; stop: () => void };
type SpeechWindow = { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec; __smRec?: SpeechRec };
const STEP_NO: Record<Stage, number> = { write: 1, review: 1, verify: 2, publish: 3 };
const REFINE_IDEAS = ['Make it sound more personal', 'Make it more professional', 'Shorter, punchier headline', 'Highlight what I’m open to'];
type Nudge = [typeof UserRound, string, string];
const N_WHO: Nudge = [UserRound, 'Who you are', 'I’m '];
const N_WHERE: Nudge = [MapPin, 'Where you’re based', 'I’m based in '];
const N_LINKS: Nudge = [LinkIcon, 'Your accounts & links', 'You can find me on '];
const N_OPEN: Nudge = [Handshake, 'What you’re open to', 'I’m open to '];
const N_WORK: Nudge[] = [[Briefcase, 'What you do', 'I work as '], [Star, 'What you’re known for', 'People know me for '], [GraduationCap, 'Where you studied', 'I studied ']];
const N_LIFE: Nudge[] = [[Heart, 'What you love', 'Outside work I love '], [Languages, 'Languages you speak', 'I speak '], [House, 'Where you’re from', 'I grew up in '], [HandHeart, 'Causes you care about', 'I care deeply about ']];
const DRAFT_MSGS = ['Reading what you wrote…', 'Finding your links and accounts…', 'Picking out your skills…', 'Writing your headline…', 'Putting your profile together…'];

/**
 * A new visit starts with an empty story (owner request, 2026-12-16); the sample is one click away ("Fill with an
 * example"). Browsers that saved the old pre-filled sample before generating anything also start empty.
 */
const load = (): Saved => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s?.stage === 'write' && !s.draftId && String(s.story ?? '').trim() === EXAMPLE_STORY) return { ...s, story: '' };
    if (s?.stage) return s;
  } catch { /* ignore */ }
  return { stage: 'write', story: '', focus: 'both' };
};

export function CreateFlow() {
  const router = useRouter();
  const [s, setS] = useState<Saved | null>(null);
  const [me, setMe] = useState<MeDto | null>(null);
  const [draft, setDraft] = useState<DraftDto | null>(null);
  const [busy, setBusy] = useState<false | 'draft' | 'refine' | 'publish'>(false);
  const [msgI, setMsgI] = useState(0);
  const [err, setErr] = useState('');
  const [refineText, setRefineText] = useState('');
  const [mode, setMode] = useState<PrivacyMode>('link');
  // The sign-in email goes on the profile only if the user ticks this (SM-009).
  const [showAccountEmail, setShowAccountEmail] = useState(false);
  const [speechOk, setSpeechOk] = useState(false);
  const [listening, setListening] = useState(false);
  const stopped = useRef(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  // Bot check for drafting before sign-in (SM-005). Tokens are single-use, so the widget is re-mounted after each try.
  const [botToken, setBotToken] = useState('');
  const [botKey, setBotKey] = useState(0);
  const onBotToken = useCallback((t: string) => setBotToken(t), []);

  // Restore progress (story text, stage and draft) so a refresh or the email round-trip never loses work.
  useEffect(() => {
    const saved = load();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only state, read after mount so server and client first render match
    setS(saved);
    getMe().then(setMe).catch(() => setMe({ user: null, profile: null }));
    if (saved.draftId) getDraft(saved.draftId).then(setDraft).catch(() => setS({ ...saved, stage: 'write', draftId: undefined }));
    else if (saved.stage !== 'write') setS({ ...saved, stage: 'write' });
    setSpeechOk(typeof window !== 'undefined' && ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window));
  }, []);
  useEffect(() => { if (s) localStorage.setItem(KEY, JSON.stringify(s)); }, [s]);
  useEffect(() => { if (!busy) return; const t = setInterval(() => setMsgI((i) => (i + 1) % DRAFT_MSGS.length), 2200); return () => clearInterval(t); }, [busy]);

  const update = (patch: Partial<Saved>) => setS((x) => (x ? { ...x, ...patch } : x));
  const go = (stage: Stage) => { update({ stage }); setErr(''); window.scrollTo(0, 0); };
  // Forget the story and draft on this browser after a confirm (SM-030), e.g. on a shared device. The draft on the
  // server is not reachable without this browser's cookie and expires on its own.
  const startOver = () => {
    if (!window.confirm('Start over? Your story and this draft will be removed from this browser.')) return;
    stopped.current = true;
    clearCreateFlow();
    setDraft(null); setRefineText(''); setErr('');
    setS({ stage: 'write', story: '', focus: 'both' });
    window.scrollTo(0, 0);
  };

  const poll = useCallback(async (id: string): Promise<DraftDto> => {
    const t0 = Date.now();
    for (;;) {
      if (stopped.current) throw new ApiError(0, 'stopped', '');
      const d = await getDraft(id);
      if (d.status === 'ready' || d.status === 'failed') return d;
      if (Date.now() - t0 > 90_000) throw new ApiError(0, 'timeout', 'This is taking longer than usual. Please try again.');
      await new Promise((r) => setTimeout(r, 900));
    }
  }, []);

  const generate = async () => {
    if (!s) return;
    const story = s.story.trim();
    if (story.length < LIMITS.storyMin) { setErr('Write a little more — a couple of sentences about who you are is enough.'); taRef.current?.focus(); return; }
    const needsBotCheck = turnstileEnabled && !me?.user;
    if (needsBotCheck && !botToken) { setErr('Please complete the security check.'); return; }
    setErr(''); stopped.current = false; setBusy('draft'); setMsgI(0);
    try {
      const turnstileToken = needsBotCheck ? botToken : undefined;
      if (needsBotCheck) { setBotToken(''); setBotKey((k) => k + 1); }
      const d0 = await api<DraftDto>('/drafts', { method: 'POST', body: { story, focus: s.focus, turnstileToken } });
      const d = await poll(d0.id);
      if (d.status === 'failed' || !d.content) throw new ApiError(0, 'failed', d.error || 'We couldn’t draft your profile. Please try again.');
      setDraft(d); update({ draftId: d.id, stage: 'review', changes: [] }); window.scrollTo(0, 0);
    } catch (e) { if ((e as ApiError).code !== 'stopped') setErr((e as ApiError).message); }
    finally { setBusy(false); }
  };

  const refine = async (instruction: string) => {
    if (!draft || instruction.trim().length < 3) { setErr('Tell us what to change.'); return; }
    setErr(''); stopped.current = false; setBusy('refine'); setMsgI(0);
    try {
      await api<DraftDto>(`/drafts/${draft.id}/refine`, { method: 'POST', body: { instruction } });
      const d = await poll(draft.id);
      setDraft(d);
      if (d.error) setErr(d.error);
      else { update({ changes: [...(s?.changes ?? []), instruction].slice(-6) }); setRefineText(''); }
    } catch (e) { if ((e as ApiError).code !== 'stopped') setErr((e as ApiError).message); }
    finally { setBusy(false); }
  };

  const publish = async () => {
    if (!draft) return;
    setErr(''); setBusy('publish');
    try {
      const p = await api<{ handle: string }>('/me/profile/publish', { method: 'POST', body: { draftId: draft.id, mode, showAccountEmail: showAccountEmail && !draft.content?.contact.email } });
      localStorage.removeItem(KEY);
      router.push(mode === 'private' ? '/dashboard?published=1' : `/${p.handle}?published=1`);
    } catch (e) { setErr((e as ApiError).message); setBusy(false); }
  };

  const toggleMic = () => {
    const w = window as unknown as SpeechWindow;
    const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!SR || !s) return;
    if (listening) { w.__smRec?.stop(); return; }
    const rec = new SR(); w.__smRec = rec;
    rec.lang = navigator.language || 'en-US'; rec.continuous = true; rec.interimResults = false;
    const base = s.story.trim();
    let added = '';
    rec.onresult = (ev) => { for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) added += ' ' + ev.results[i][0].transcript.trim(); update({ story: (base + added).slice(0, LIMITS.storyMax) }); };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.start(); setListening(true);
  };

  if (!s || !me) return <div className="container page"><div className="onb"><div className="skel" style={{ height: 34, width: 280 }} /><div className="skel" style={{ height: 260, borderRadius: 24, marginTop: 24 }} /></div></div>;

  if (me.profile?.published && s.stage === 'write' && !s.draftId) {
    return (
      <div className="container narrow page"><div className="state success"><div className="icon"><BadgeCheck /></div><h3>Your identity is already live</h3>
        <p>You’re signed in as <b>{me.user?.email}</b>. Manage it from your dashboard, or edit any detail directly.</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}><Link className="btn btn-primary" href="/dashboard">Open dashboard</Link><Link className="btn btn-outline" href={`/${me.profile.handle}`}>View public profile</Link></div></div></div>
    );
  }

  const stage: Stage = s.stage === 'verify' && me.user ? 'publish' : s.stage;
  const n = STEP_NO[stage];
  // Render helpers, called as functions (not <Components/>): a component declared inside render is a new type on every
  // render, so React would remount its DOM each time (restarting the orb animation, dropping focus from the Stop button).
  const dock = ({ onNext, label, ai, back }: { onNext: () => void; label: string; ai?: boolean; back?: Stage }) => (
    <div className="onb-dock"><div className="onb-dock-in">
      {back && <button className="circ" onClick={() => go(back)} aria-label="Back"><ArrowLeft /></button>}
      <button className={`dock-btn ${ai ? 'dock-ai' : ''}`} onClick={onNext} disabled={!!busy}><span className="dock-l">{ai && <Orb size={20} mono="#fff" />}{label}</span><span className="dock-n" aria-label={`Step ${n} of 3`}>{n}/3</span></button>
    </div></div>
  );
  const drafting = () => busy === 'draft' || busy === 'refine' ? (
    <div className="drafting" role="status" aria-live="polite"><div className="drafting-inner"><Orb size={132} animate mono="rgba(255,255,255,.92)" />
      <h3>{busy === 'draft' ? 'Generating your profile' : 'Updating your draft'}</h3><p>{DRAFT_MSGS[msgI]}</p>
      <button className="btn btn-glass" onClick={() => { stopped.current = true; setBusy(false); }}>Stop</button></div></div>
  ) : null;
  const errBox = () => err ? <div className="err-box mt-16" role="alert"><CircleAlert /><span>{err}</span></div> : null;

  /* ---------- Step 1a: tell your story ---------- */
  if (stage === 'write') {
    const nudges: Nudge[] = s.focus === 'work' ? [N_WHO, ...N_WORK, N_WHERE, N_LINKS, N_OPEN] : s.focus === 'personal' ? [N_WHO, N_WHERE, ...N_LIFE, N_LINKS] : [N_WHO, N_WORK[0]!, N_WHERE, N_LIFE[0]!, N_LIFE[1]!, N_LINKS, N_OPEN];
    const addNudge = (start: string) => { const t = s.story.trim(); update({ story: (t ? t + (/[.!?]$/.test(t) ? ' ' : '. ') : '') + start }); setTimeout(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }, 0); };
    return (
      <div className="container page"><div className="onb onb-write" id="onb">
        <div className="onb-head"><h1>Tell us about yourself</h1><p>Write the way you’d introduce yourself to someone new — no forms, no fields. AI turns it into a polished profile, and nothing goes live until you’ve reviewed it.</p></div>
        <div className="focus-row mt-24"><span>What would you like to share? <em>Optional</em></span>
          <div className="focus-seg" role="radiogroup" aria-label="What to share">{([['both', 'Both'], ['work', 'Professional'], ['personal', 'Personal']] as const).map(([k, l]) => (
            <button type="button" role="radio" aria-checked={s.focus === k} className={s.focus === k ? 'active' : ''} key={k} onClick={() => update({ focus: k })}>{l}</button>))}</div></div>
        <div className="write-grid mt-16"><div className="write-main">
          <div className={`composer ${err ? 'invalid' : ''}`} id="composer">
            <textarea ref={taRef} id="story" className="story" maxLength={LIMITS.storyMax} aria-label="About you, in your own words" value={s.story} onChange={(e) => { update({ story: e.target.value }); setErr(''); }}
              placeholder="e.g. I’m Lucy, a pastry chef in Melbourne. I run a small home bakery and post recipes on Instagram (@lucybakes). I’ve been baking for 8 years, trained in Paris, and I’d love to collaborate with cafés and food brands…" />
            <div className="composer-bar">
              {speechOk && <button className="mic-orb" onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Speak instead of typing'} aria-pressed={listening}><Orb size={22} mono="#fff" animate={listening} /><span>{listening ? 'Listening… tap to stop' : 'Speak'}</span></button>}
              <span className="spacer" /><span className="counter">{s.story.length}/{LIMITS.storyMax}</span>
              <button className="composer-go" onClick={generate} disabled={!!busy}><Orb size={18} mono="#fff" />Generate my profile<span>1/3</span></button>
            </div>
          </div>
          {!me?.user && <Turnstile key={botKey} action="draft" onToken={onBotToken} />}
          {errBox()}
        </div><aside className="write-side">
          <div className="nudges"><span className="small muted">Not sure what to write? Tap to add:</span>
            <div className="chip-row mt-8">{nudges.map(([I, l, st]) => <button className="chip" key={l} onClick={() => addNudge(st)}><I />{l}</button>)}</div></div>
          <p className="small muted mt-16"><Info size={14} /> Professional, personal or both — write about whatever you want people to know. You can mention links like instagram.com/you or “@you on YouTube”.</p>
          {s.story.trim() === EXAMPLE_STORY
            ? <button className="btn btn-quiet mt-16" onClick={() => { update({ story: '' }); taRef.current?.focus(); }}>Sample filled in. Clear it and write your own</button>
            : <button className="btn btn-quiet mt-16" onClick={() => update({ story: EXAMPLE_STORY })}>Not sure how? Fill with an example</button>}
          <p className="xs subtle mt-16"><Lock size={12} /> Your story is used only to draft your profile and is deleted after you publish, or after 7 days.</p>
        </aside></div>
        {dock({ onNext: generate, label: 'Generate my profile', ai: true })}
        {drafting()}
      </div></div>
    );
  }

  if (!draft?.content) return <div className="container page"><div className="onb"><div className="skel" style={{ height: 400, borderRadius: 24 }} /></div></div>;
  const c = draft.content;
  const previewId = slugify(c.name) || 'you';

  /* ---------- Step 1b: review the draft ---------- */
  if (stage === 'review') {
    return (
      <div className="container page"><div className="onb wide" id="onb">
        <div className="onb-head"><h1>Here’s your draft{c.name ? ', ' + firstName(c.name) : ''}</h1><p>Read it through. Want something changed? Just say it in your own words.</p></div>
        <div className="review-grid mt-24">
          <div className="preview-frame"><div className="bar"><span className="dots"><i /><i /><i /></span><span className="url">{SITE_HOST}/{previewId}-········</span></div>
            <div className="inner" id="draft-preview"><ProfileView id={previewId} content={c} coverSeed={0} preview /></div></div>
          <aside className="stack">
            <div className="card"><div className="card-title"><MessageSquareText /> Change anything</div><p className="small muted mt-8">Tell us what to add, remove or reword.</p>
              <textarea id="refine" className="textarea mt-16" rows={4} maxLength={1500} value={refineText} onChange={(e) => setRefineText(e.target.value)} placeholder="e.g. Add that I speak French and German. Make the headline more fun. Remove my phone number." />
              <div className="suggest-chips">{REFINE_IDEAS.map((r) => <button type="button" key={r} onClick={() => setRefineText((t) => (t.trim() ? t.trim() + ' ' : '') + r + '.')}><Plus />{r}</button>)}</div>
              <button className="btn btn-ai mt-16" style={{ width: '100%' }} onClick={() => refine(refineText)} disabled={!!busy}><Orb size={18} mono="#fff" />Update my draft</button>
              {(s.changes ?? []).length > 0 && <div className="changes mt-16"><div className="xs subtle">Changes so far</div>{s.changes!.slice(-4).map((x, i) => <div className="change" key={i}><Check /><span>{x}</span></div>)}</div>}
              {errBox()}
            </div>
            <button className="btn btn-ghost" onClick={() => go('write')}><Pencil />Rewrite my story</button>
            <button className="btn btn-ghost" onClick={startOver} disabled={!!busy}><RotateCcw />Start over</button>
          </aside>
        </div>
        {dock({ onNext: () => go(me.user ? 'publish' : 'verify'), label: me.user ? 'Continue to publish' : 'Looks good, continue', back: 'write' })}
        {drafting()}
      </div></div>
    );
  }

  /* ---------- Step 2: verify email ---------- */
  if (stage === 'verify') {
    return (
      <div className="container page"><div className="auth-wrap" id="onb">
        <div className="auth-side"><button className="btn btn-ghost btn-sm back-link" onClick={() => go('review')}><ArrowLeft />Back to your draft</button>
          <h1>Verify your email</h1><p>Your draft is saved. Confirm your email so this identity is yours, then choose who can see it and publish.</p>
          <ul className="auth-steps"><li className="done"><span><Check /></span>Tell your story &amp; review the draft</li><li className="on"><span>2</span>Verify your email</li><li><span>3</span>Publish</li></ul></div>
        <div className="card pad-lg auth-card"><div className="auth-step-k">Step 2 of 3</div>
          <AuthForm mode="signup" initialEmail={c.contact.email} onDone={async () => { const m = await getMe(); setMe(m); go('publish'); }} />
          <p className="auth-foot">Already have an identity? <Link className="link-btn" href="/sign-in">Sign in</Link></p></div>
      </div></div>
    );
  }

  /* ---------- Step 3: publish ---------- */
  const levels: [PrivacyMode, typeof Lock, string, string][] = [
    ['private', Lock, 'Private', 'Only you can see it for now.'],
    ['link', LinkIcon, 'Public link', 'Anyone with your link can view it. Hidden from search engines.'],
    ['indexed', Search, 'Public + search engines', 'People can also find you when they search your name on Google or Bing.']
  ];
  return (
    <div className="container page"><div className="onb onb-publish" id="onb">
      <div className="onb-head"><h1>Almost there</h1><p>One choice, then your identity is live.</p></div>
      <div className="pub-grid mt-24"><div className="card pad-lg" id="pub-form">
        <div className="acct-chip"><BadgeCheck /><div><span>Signed in as</span><b>{me.user?.email}</b></div><em>Verified</em></div>
        <div className="field mt-24"><span className="label">Who can see your identity?</span>
          <div className="vis-list mt-8" role="radiogroup">{levels.map(([v, I, t, d]) => (
            <label className={`radio-card ${mode === v ? 'active' : ''}`} key={v}><input type="radio" name="lvl" value={v} checked={mode === v} onChange={() => setMode(v)} /><span><span className="t"><I /> {t}</span><br /><span className="d">{d}</span></span></label>
          ))}</div></div>
        {!c.contact.email && me.user?.email && (
          <label className="consent mt-16"><input type="checkbox" checked={showAccountEmail} onChange={(e) => setShowAccountEmail(e.target.checked)} />
            <span>Show my sign-in email (<b>{me.user.email}</b>) on my profile so people can contact me</span></label>
        )}
        <p className="small muted mt-16">Your link will look like <b>{SITE_HOST}/{previewId}-4k2q9xm7</b>. You can hide your location, contact details or any section later.</p>
        {errBox()}
      </div>
      <div className="card pad-lg"><span className="label">Preview</span><div className="preview-frame mt-8"><div className="inner"><ProfileView id={previewId} content={showAccountEmail && !c.contact.email && me.user?.email ? { ...c, contact: { ...c.contact, email: me.user.email } } : c} coverSeed={0} preview /></div></div></div>
      </div>
      {dock({ onNext: publish, label: busy === 'publish' ? 'Publishing…' : 'Publish my identity', back: 'review' })}
    </div></div>
  );
}
