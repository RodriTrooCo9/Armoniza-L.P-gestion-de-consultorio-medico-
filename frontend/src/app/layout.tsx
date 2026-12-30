import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Consultorio Dental y Médico',
  description: 'Sistema web de gestión clínica y administrativa (Bolivia)',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
