import type { Metadata } from "next";
import { Atkinson_Hyperlegible, Kalam } from "next/font/google";
import "./globals.css";

const atkinson = Atkinson_Hyperlegible({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-atkinson" });
const kalam = Kalam({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-kalam" });

export const metadata: Metadata = {
  title: "Class quality check",
  description: "Rate an online class recording as Poor, Average, Good or Excellent, with the evidence behind it.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${atkinson.variable} ${kalam.variable}`}>
      <body>{children}</body>
    </html>
  );
}
