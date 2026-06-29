import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Netflix Cookie Checker — Dashboard",
  description: "Validate, extract, and sort Netflix cookies — Live/Dead checker with parallel processing",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id">
      <head>
        <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23e50914'/%3E%3Ctext x='16' y='23' text-anchor='middle' fill='white' font-size='20' font-family='sans-serif' font-weight='bold'%3EN%3C/text%3E%3C/svg%3E" />
        <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800;900&display=swap" rel="stylesheet" />
        <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css" />
      </head>
      <body>
        <div className="bg-hero" />
        {children}
      </body>
    </html>
  );
}