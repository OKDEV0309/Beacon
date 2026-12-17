import "./globals.css";
import { Fraunces, Inter } from "next/font/google";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import ConnectionNotices from "@/components/layout/connection-notices";
import CursorFollower from "@/components/layout/cursor-follower";
import Backdrop from "@/components/brand/backdrop";
import { APPEARANCE_SCRIPT } from "@/lib/appearance";
import { RoleProvider } from "@/components/layout/role-provider";
import { getCurrentUser } from "@/lib/server/session";
import { getBusinessTimeZone } from "@/lib/server/business-day";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});
// The Executive style's titles: page and panel headings, dialog titles (Sean, Oct 2026).
const fraunces = Fraunces({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-display",
  display: "swap",
});

export const metadata = {
  title: "Lighthouse — Lead Management Platform",
  description: "Lead generation and appointment-setting CRM for Signature Marketing.",
};

export default async function RootLayout({ children }) {
  // Null on the login page and for signed-out visitors.
  let user = null;
  let timeZone = null;
  if (isSupabaseConfigured) {
    try {
      user = await getCurrentUser();
      // The business's clock, for the date stamped on notes.
      if (user) timeZone = await getBusinessTimeZone();
    } catch {
      user ??= null;
    }
  }

  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${fraunces.variable}`}>
      <body className="antialiased">
        {/* Each person's wallpaper and brightness (Appearance), on before the page draws. */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
        <div aria-hidden className="brightness-veil" />
        <Backdrop />
        {/* Light to begin with (Sean, Nov 2026); anyone who chose Dark or System keeps it. */}
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          <RoleProvider user={user} timeZone={timeZone}>
            {children}
            <Toaster />
            <ConnectionNotices />
          </RoleProvider>
        </ThemeProvider>
        {/* The gem cursor, on every page (Appearance can turn it off). */}
        <CursorFollower />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
