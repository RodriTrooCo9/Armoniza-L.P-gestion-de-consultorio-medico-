import Link from 'next/link';

export default function HomePage() {
  return (
    <main style={{ maxWidth: 920, margin: '3rem auto', padding: '0 1.5rem' }}>
      <h1 style={{ fontSize: '1.875rem', fontWeight: 700, marginBottom: '0.75rem' }}>
        Sistema de Consultorio Dental y Médico
      </h1>
      <p style={{ color: '#475569', marginBottom: '1.5rem' }}>
        Monolito modular NestJS + Next.js (Bolivia, moneda BOB, hora local America/La_Paz) con
        seguridad clínica, auditoría append-only y odontograma avanzado FDI.
      </p>

      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1.5rem' }}>
        <Link
          href="/odontograma"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            background: '#0f766e',
            color: '#ffffff',
            fontWeight: 700,
            fontSize: '0.92rem',
            padding: '0.7rem 1.2rem',
            borderRadius: 10,
            textDecoration: 'none',
          }}
        >
          Abrir Odontograma Avanzado FDI →
        </Link>
      </div>

      <section
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 12,
          padding: '1.25rem',
        }}
      >
        <h2 style={{ fontSize: '1.125rem', fontWeight: 600, marginBottom: '0.65rem' }}>
          Estado de módulos del sistema
        </h2>
        <ul style={{ paddingLeft: '1.25rem', color: '#334155', display: 'grid', gap: '0.4rem' }}>
          <li>
            <strong>Fase 4 (Aprobada):</strong> Autenticación Argon2id/JWT, RBAC granular y
            auditoría inmutable append-only.
          </li>
          <li>
            <strong>Fase 5 (Aprobada):</strong> Pacientes con perfil médico versionado y agenda sin
            solapamientos (PostgreSQL <code>EXCLUDE USING gist</code>).
          </li>
          <li>
            <strong>Fase 6 (En revisión):</strong> Historia clínica versionada con adjuntos
            validados por magic-bytes, planes de tratamiento y odontograma FDI en SVG con separación
            estricta entre observación de usuario final (solo lectura) y edición profesional.
          </li>
          <li>
            <strong>Fase 7 (Próxima):</strong> Consultas configurables por especialidad y caja en
            BOB.
          </li>
        </ul>
      </section>
    </main>
  );
}
