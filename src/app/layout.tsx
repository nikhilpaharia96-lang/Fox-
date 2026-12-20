import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Novu® London — High-Fashion Novus",
  description: "Fully 3D fashion characters, ready to redesign digital couture.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#e9e6e1" }}>{children}</body>
    </html>
  );
}
