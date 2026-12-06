import Link from 'next/link';
import { EXAMPLE_HANDLE } from '@/lib/site';

export function Footer() {
  return (
    <footer className="footer"><div className="container">
      <div>© {new Date().getFullYear()} Super Me</div>
      <div className="links">
        <Link href="/create">Create your identity</Link>
        <Link href={`/${EXAMPLE_HANDLE}`}>Example profile</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <a href="mailto:grievance@superme.in">Grievance officer</a>
      </div>
    </div></footer>
  );
}
