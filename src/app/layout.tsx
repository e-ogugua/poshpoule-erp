import type { Metadata, Viewport } from 'next';
import { Inter, Playfair_Display } from 'next/font/google';
import { headers } from 'next/headers';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { AuthProvider } from '@/providers/AuthProvider';
import { validateEnvironment } from '@/lib/env-validation';
import './globals.css';
import LayoutClient from '@/components/LayoutClient';
import React from 'react';

// Configure fonts with Next.js font optimization
const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const playfairDisplay = Playfair_Display({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-playfair-display',
  display: 'swap',
});

// Define viewport settings
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  themeColor: '#ffffff',
};

// Check if the current route is under /admin
const isAdminRoute = async () => {
  if (typeof window !== 'undefined') {
    return window.location.pathname.startsWith('/admin');
  }
  try {
    const headersList = await headers();
    const pathname = headersList.get('x-pathname') || '';
    return pathname.startsWith('/admin');
  } catch (e) {
    // If we can't access headers, default to false
  }
};


const siteDescription =
  'Premium organic poultry, fresh eggs, vegetables, and farm-fresh produce from PoshPOULE Farms in Nigeria. Pure, healthy, and sustainably grown.';

const siteUrl =
  process.env.VERCEL_ENV === 'production' || !process.env.VERCEL_URL
    ? 'https://poshpoule-farms.vercel.app'
    : `https://${process.env.VERCEL_URL}`;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'PoshPOULE Farms - Premium Organic Poultry & Fresh Produce',
    template: '%s | PoshPOULE Farms',
  },
  description: siteDescription,
  keywords: 'organic farm, poultry, fresh eggs, vegetables, sustainable farmer, healthy food, PoshPOULE Farms Nigeria',
  authors: [{ name: 'PoshPOULE Farms Ltd' }],
  openGraph: {
    title: 'PoshPOULE Farms - Premium Organic Poultry & Fresh Produce',
    description: siteDescription,
    url: siteUrl,
    siteName: 'PoshPOULE Farms',
    type: 'website',
    locale: 'en_NG',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'PoshPOULE Farms — premium organic poultry, eggs, and fresh produce',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PoshPOULE Farms - Premium Organic Poultry & Fresh Produce',
    description: siteDescription,
    images: ['/og-image.png'],
  },
  other: {
    'google-fonts': 'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Playfair+Display:wght@300;400;500;600;700&display=swap',
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Validate environment variables early - this will throw if any are missing
  validateEnvironment();

  const session = await getServerSession(authOptions);
  const isAdmin = await isAdminRoute();
  const bodyClass = isAdmin ? 'min-h-screen bg-background font-sans antialiased bg-gray-100' : 'min-h-screen bg-background font-sans antialiased';

  return (
    <html lang="en" className={`${inter.variable} ${playfairDisplay.variable}`} suppressHydrationWarning>
      <body className={bodyClass}>
        <AuthProvider session={session}>
          <LayoutClient session={session}>
            {children}
          </LayoutClient>
        </AuthProvider>
      </body>
    </html>
  );
}
