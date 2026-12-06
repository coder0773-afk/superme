import type { Metadata } from 'next';
import { CreateFlow } from './create-flow';

export const metadata: Metadata = { title: 'Create your identity', robots: { index: false } };

export default function CreatePage() { return <CreateFlow />; }
