import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie — Safe Food Ordering",
  description:
    "Presentation UI for Twiggy Genie: diet/allergen-enforced menus, authoritative carts, confirmation-gated checkout, and tool traces.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
