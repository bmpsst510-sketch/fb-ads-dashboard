import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import TopNav from "@/components/TopNav";
import { ShareModeProvider } from "@/components/ShareMode";
import { isShareMode } from "@/lib/share-gate";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// SHARE_MODE is read per request. A static shell would freeze the full
// navigation (or hide it) into HTML that no longer matches the server env.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (isShareMode()) {
    return {
      title: "Bokun 旅遊分析",
      description: "Sky Horse tour bookings",
      robots: { index: false, follow: false },
    };
  }
  return {
    title: "FB Ads Dashboard",
    description: "Facebook Ads performance dashboard",
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const shareMode = isShareMode();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-slate-950 text-slate-100">
        {shareMode ? null : <TopNav />}
        <ShareModeProvider shareMode={shareMode}>{children}</ShareModeProvider>
      </body>
    </html>
  );
}
