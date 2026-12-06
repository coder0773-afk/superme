import Link from 'next/link';
import { UserX } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="container narrow page">
      <div className="state error"><div className="icon"><UserX /></div><h3>Profile not found</h3>
        <p>There’s nothing at this link. It may have been renamed, deleted or made private.</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}><Link className="btn btn-primary" href="/">Go home</Link><Link className="btn btn-outline" href="/create">Create your identity</Link></div>
      </div>
    </div>
  );
}
