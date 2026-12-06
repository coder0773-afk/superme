'use client';
import Link from 'next/link';
import { useEffect, useRef } from 'react';

/** Sticky mobile CTA that appears once the hero buttons scroll out of view. */
export function HomeCta() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hc = document.getElementById('hero-ctas');
    if (!hc || !bar.current || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => bar.current?.classList.toggle('show', !!e && !e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(hc);
    return () => io.disconnect();
  }, []);
  return <div className="home-cta" id="home-cta" ref={bar}><Link className="btn-sheet brand" href="/create">Create your identity</Link></div>;
}
