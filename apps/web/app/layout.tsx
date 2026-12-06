import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SITE_URL } from '@/lib/site';
import './styles/superme.css';
import './styles/overrides.css';

const manrope = localFont({ src: './fonts/manrope.woff2', weight: '200 800', display: 'swap', variable: '--font-manrope' });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'Super Me — Be known for who you are', template: '%s — Super Me' },
  description: 'Write a few lines about yourself. Super Me turns them into a polished personal profile you control, behind one link.',
  openGraph: { siteName: 'Super Me', type: 'website' },
  twitter: { card: 'summary_large_image' }
};

export const viewport: Viewport = { themeColor: '#F2F2F3', colorScheme: 'light' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>
        <a className="sr-only" href="#app">Skip to content</a>
        <Header />
        <main id="app">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
