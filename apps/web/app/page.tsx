import Link from 'next/link';
import {
  ArrowDownLeft, ArrowRight, Briefcase, Camera, Check, FileText, Globe, Heart, Info, Languages, Link as LinkIcon, Lock, Mail,
  MessageCircle, PlayCircle, Plus, QrCode, Search, Share, X
} from 'lucide-react';
import { Orb } from '@/components/Orb';
import { Avatar } from '@/components/Avatar';
import { Cover } from '@/components/Cover';
import { EXAMPLE_HANDLE, PLUS_PRICE, SITE_HOST } from '@/lib/site';
import { HomeCta } from './home-cta';

export default function Home() {
  const personas = [
    ['You want to own how you’re known', 'Professional, personal or somewhere in between. Tell your story in your own words, instead of letting old posts or random search results tell it for you.', 'A profile that is genuinely yours',
      <div className="pv pv-own" key="a"><Avatar name="Emma Clarke" seed="emma" size={44} /><div><div className="pv-n">Emma Clarke</div><div className="pv-cat">Teacher</div></div></div>],
    ['You’re active online, but scattered', 'Instagram, YouTube, LinkedIn, a website. People only ever see one piece at a time. You’re more than your content, so show the person behind it.', 'Every account, connected in one link',
      <div className="pv pv-merge" key="b"><div className="pv-apps"><span><Camera /></span><span><PlayCircle /></span><span><Briefcase /></span><span><Globe /></span></div><ArrowRight /><span className="pv-link"><LinkIcon />{SITE_HOST}/sofia</span></div>],
    ['You don’t post, but want to be found', 'No content, no followers, no algorithm. Put a clear, accurate identity on Google so the people who search your name find the real you.', 'Show up when someone searches your name',
      <div className="pv pv-serp" key="c"><div className="pv-q"><Search />james porter lawyer london</div><div className="pv-res"><div className="pv-url">{SITE_HOST} › james-porter</div><div className="pv-title">James Porter – Corporate lawyer, London</div></div></div>],
    ['You want people to reach you', 'Brands, collaborators, clients and recruiters often have no direct way to contact you. Say what you’re open to and how to reach you.', 'Your links and contact, in one place',
      <div className="pv pv-reach" key="d"><span className="talk-pill sm"><span>Brand partnerships</span><i className="talk-go"><ArrowDownLeft /></i></span><span className="pv-msg">Connect</span></div>]
  ] as const;
  const steps = [
    ['Write about yourself', 'Type or speak, the way you’d introduce yourself to someone new. There are no forms to fill in.', <div className="sv sv-type" key="1">I’m Lucy, a pastry chef in Melbourne…<span className="caret" /></div>],
    ['AI drafts your profile', 'Your words become a clean, structured identity. Ask for changes in plain language until it sounds like you.', <div className="sv sv-ai" key="2"><Orb size={44} animate /></div>],
    ['Verify and share', 'Confirm your email, choose who can see it, publish, and put your link wherever people look for you.', <div className="sv sv-link" key="3"><LinkIcon />{SITE_HOST}/lucy</div>]
  ] as const;
  const places = [[Camera, 'Instagram bio'], [Mail, 'Email signature'], [MessageCircle, 'WhatsApp'], [FileText, 'Résumé'], [QrCode, 'Business card'], [Briefcase, 'LinkedIn']] as const;
  const levels = [
    [Lock, 'Private', 'Only you can see it. Anyone who opens your link sees a “not found” page.'],
    [LinkIcon, 'Public link', 'Anyone with your link can view it. Search engines are asked not to list it.'],
    [Search, 'Public and searchable', 'People can also find your identity when they search your name on Google or Bing.']
  ] as const;
  const faqs = [
    ['Do I need to be a creator or post content?', 'No. Super Me is for anyone who wants a clear, personal page about who they are. You write a few lines once; there’s nothing to post or keep up with.'],
    ['Can I keep my profile private?', 'Yes. Profiles can be private, visible only to people with your link, or listed on search engines. You can also hide any section, your location or your contact details.'],
    ['Will my profile show up on Google?', 'Only if you choose “Public and searchable”. Otherwise search engines are asked not to list it, and only people you share the link with can see it.'],
    ['What happens to what I write?', 'Your story is used only to draft your profile. It’s kept with your draft for up to 7 days and deleted after you publish. You can export or delete everything from your dashboard.'],
    ['What does Plus cost?', `Plus will be ₹${PLUS_PRICE} a year, about ₹1 a day, and adds a Connect button, topics people can pick and a custom link. Creating and sharing your profile is always free.`],
    ['Can I change things later?', 'Anytime. Edit any detail from your dashboard, change who can see your profile, or start again from a new story.']
  ];
  return (
    <>
      <div className="container home">
        <section className="hero3">
          <div className="hero-copy">
            <h1>Be known for who you&nbsp;are.</h1>
            <p className="lead">Write a few lines about yourself. Super Me turns them into a polished personal identity, with your story, your links and a way to reach you, all behind one link you control.</p>
            <div className="row wrap hero-ctas" id="hero-ctas"><Link className="btn btn-primary btn-lg" href="/create">Create your identity</Link><Link className="btn btn-quiet btn-lg" href={`/${EXAMPLE_HANDLE}`}>See an example profile</Link></div>
            <div className="for-row"><span>Made for</span>{['Creators', 'Professionals', 'Students', 'Freelancers', 'Anyone'].map((t) => <span className="for-chip" key={t}>{t}</span>)}</div>
          </div>
          <div className="hero-visual" aria-hidden="true">
            <div className="hv-glow" />
            <div className="hv-note"><div className="note-label">What Oliver wrote</div><p>I’m Oliver, a product manager in Berlin. I help big companies take the boring work out of their day with AI. Happy to mentor and speak at events.<span className="caret" /></p></div>
            <div className="hv-orb"><Orb size={40} animate /></div>
            <div className="phone"><div className="phone-in">
              <Cover id={EXAMPLE_HANDLE} seed={3} className="ph-cover" />
              <div className="ph-top"><span className="ph-c"><X /></span><span className="ph-c"><Share /></span></div>
              <div className="ph-hero"><div className="pf-photo"><Avatar name="Oliver Grant" seed={EXAMPLE_HANDLE} size={84} /></div><div className="ph-name">Oliver Grant</div><div className="pf-cat"><Briefcase /><span>Product Manager</span></div><p className="ph-head">Leading digital transformation and AI automation for enterprise operations</p></div>
              <div className="ph-sec"><div className="ph-h">Open to</div>{['Mentoring', 'Speaking & events'].map((t) => <span className="talk-pill sm" key={t}><span>{t}</span><i className="talk-go"><ArrowDownLeft /></i></span>)}</div>
              <div className="ph-cta"><span>Share</span></div>
            </div></div>
            <div className="hv-link"><LinkIcon /><span>{SITE_HOST}/{EXAMPLE_HANDLE}</span><b>Copy</b></div>
          </div>
        </section>

        <section className="band both-band" id="both">
          <div className="band-head"><h2>Professional, personal, or both.</h2><p>Share your work, your life outside it, or a little of each. Nothing is required, and you can hide any part later.</p></div>
          <div className="both">
            <div className="side side-work"><div className="side-k"><Briefcase />Your professional side</div>
              <ul>{['What you do and where', 'Experience and education', 'Skills and expertise', 'Projects, articles and videos'].map((t) => <li key={t}><Check />{t}</li>)}</ul>
              <div className="side-eg"><span className="tag">Product Strategy</span><span className="tag">AI Automation</span><span className="tag">13 yrs experience</span></div></div>
            <div className="side-plus" aria-hidden="true">+</div>
            <div className="side side-life"><div className="side-k"><Heart />Your personal side</div>
              <ul>{['What you love outside work', 'Languages you speak', 'Where you’re from', 'Causes you care about'].map((t) => <li key={t}><Check />{t}</li>)}</ul>
              <div className="side-eg"><span className="tag tag-soft">Cycling</span><span className="tag tag-soft">Mystery novels</span><span className="tag tag-soft"><Languages />3 languages</span></div></div>
          </div>
          <p className="both-note"><Info />When you start, just write. If you only want a professional page, or a purely personal one, you can choose that too.</p>
        </section>

        <section className="band" id="for-you">
          <div className="band-head"><h2>Is Super Me for you?</h2><p>If any of these sound familiar, it was built with you in mind.</p></div>
          <div className="personas">{personas.map(([t, d, g, vis]) => <article className="persona" key={t}>{vis}<h3>{t}</h3><p>{d}</p><div className="persona-get"><Check />{g}</div></article>)}</div>
        </section>

        <section className="band" id="how">
          <div className="band-head"><h2>How it works</h2><p>Three steps. Most people are done in a few minutes.</p></div>
          <ol className="how">{steps.map(([t, d, vis], i) => <li key={t}>{vis}<div className="how-row"><span className="how-n">{i + 1}</span><h3>{t}</h3></div><p>{d}</p></li>)}</ol>
        </section>

        <section className="everywhere">
          <div className="ew-copy"><h2>One link, everywhere you’re found.</h2><p>Put it anywhere people look for you. Update your identity once and every link is up to date.</p></div>
          <div className="ew-visual"><div className="ew-link"><Orb size={26} mono="#fff" n={3} /><span>{SITE_HOST}/<b>yourname</b></span></div>
            <div className="ew-places">{places.map(([I, t]) => <span className="ew-place" key={t}><I />{t}</span>)}</div></div>
        </section>

        <section className="band" id="pricing">
          <div className="band-head"><h2>Free to create.</h2><p>Make your identity for free. Plus, with ways for people to reach you, is coming soon.</p></div>
          <div className="pricing">
            <div className="price-card"><div className="pc-name">Free</div><div className="pc-price">₹0</div><p className="pc-d">Everything you need to show who you are.</p>
              <ul>{['AI-drafted profile from your own words', 'Story, experience, links and featured work', 'Privacy and search engine controls', `Shareable link like ${SITE_HOST}/sofia-martins-4k2q9xm7`].map((t) => <li key={t}><Check />{t}</li>)}</ul>
              <Link className="btn btn-outline btn-lg" href="/create">Create for free</Link></div>
            <div className="price-card plus"><span className="pc-badge">Coming soon</span><div className="pc-name">Plus</div><div className="pc-price">₹{PLUS_PRICE}<span>/year</span></div><p className="pc-d">Let people reach you, on your terms.</p>
              <ul>{['Everything in Free', 'Connect button on your profile', 'Topics people can pick when they reach out', `Your own link: ${SITE_HOST}/yourname`, 'Enquiry inbox, with WhatsApp and phone kept private until you accept'].map((t) => <li key={t}><Check />{t}</li>)}</ul>
              <Link className="btn btn-light btn-lg" href="/create">Start free today</Link></div>
          </div>
        </section>

        <section className="band" id="privacy-info">
          <div className="band-head"><h2>You decide who sees it</h2><p>Pick one when you publish. Change it whenever you like.</p></div>
          <div className="levels">{levels.map(([I, t, d]) => <div className="level" key={t}><I /><h3>{t}</h3><p>{d}</p></div>)}</div>
          <p className="levels-note">There is no directory and no people search on Super Me. Your identity is reached through your own link, or through a search engine if you allow it.</p>
        </section>

        <section className="band faq-band" id="faq">
          <div className="band-head"><h2>Questions</h2><p>Everything people usually ask before they start.</p><Link className="btn btn-outline mt-16" href="/create">Create your identity</Link></div>
          <div className="faq">{faqs.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}<span className="faq-i"><Plus /></span></summary><p>{a}</p></details>)}</div>
        </section>

        <section className="closing"><div><h2>Your story, told by you.</h2><p>Own your identity, let people know who you are, and make it easy to reach you.</p></div><Link className="btn btn-light btn-lg" href="/create">Create your identity</Link></section>
      </div>
      <HomeCta />
    </>
  );
}
