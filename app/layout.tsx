import type React from "react"
import type { Metadata, Viewport } from "next"
import { Inter } from "next/font/google"
import "./globals.css"
import { ThemeProvider } from "@/components/providers/theme-provider"
import { QueryProvider } from "@/components/providers/query-provider"
import { AuthProvider } from "@/components/providers/auth-provider"
import { Header } from "@/components/layout/header"
import { ChatAssistant } from "@/components/chat/chat-assistant"
import { Toaster } from "react-hot-toast"

const inter = Inter({ 
  subsets: ["latin"],
  variable: '--font-inter',
})

export const metadata: Metadata = {
  title: "POWERCAST AI // INDUSTRIAL_COMMAND_CENTER",
  description: "High-precision grid telemetry, autonomous load forecasting, and industrial-grade optimization engine powered by XGBoost and Groq Intelligence.",
  generator: "Powercast AI Core v2.0",
  applicationName: "Powercast AI",
  keywords: ["energy", "grid forecasting", "industrial futurism", "load prediction", "TNEB", "power management"],
  authors: [{ name: "Industrial Intelligence Systems" }],
  manifest: "/manifest.json",
  icons: { icon: "/icon.svg" },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Powercast AI",
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#050b1a",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning className={inter.variable}>
      <head>
        <meta charSet="utf-8" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="theme-color" content="#050b1a" />
      </head>
      <body className="antialiased bg-(--background) text-(--text-primary) font-sans" suppressHydrationWarning>
        <ThemeProvider>
          <QueryProvider>
            <AuthProvider>
              <Header />
              <main className="min-h-screen pt-16">
                {children}
              </main>
              <ChatAssistant />
              <Toaster 
                position="bottom-right"
                toastOptions={{
                  style: {
                    background: 'var(--surface-elevated)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-default)',
                    borderRadius: '0px',
                    fontSize: '10px',
                    fontWeight: '900',
                    textTransform: 'uppercase',
                    letterSpacing: '0.1em',
                  },
                }}
              />
            </AuthProvider>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}

