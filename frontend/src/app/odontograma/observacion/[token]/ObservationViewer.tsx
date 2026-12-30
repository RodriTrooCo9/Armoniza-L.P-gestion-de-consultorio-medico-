'use client';

import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { AdvancedOdontogram } from '@/components/odontograma/AdvancedOdontogram';
import { getApiBaseUrl } from '@/lib/api';
import {
  formatBoliviaDateTime,
  normalizeOdontogramResponse,
  OdontogramResponse,
} from '@/lib/odontograma-types';

interface ObservationViewerProps {
  token: string;
}

export function ObservationViewer({ token }: ObservationViewerProps) {
  const [data, setData] = useState<OdontogramResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function fetchReadOnlyOdontogram() {
      setLoading(true);
      setErrorMessage(null);

      try {
        const apiBase = getApiBaseUrl();
        const res = await fetch(
          `${apiBase}/odontologia/observacion/${encodeURIComponent(token)}`,
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          },
        );

        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            throw new Error(
              'El enlace de observación expiró o no es válido. Solicite un nuevo enlace temporal a su consultorio.',
            );
          }
          if (res.status === 404) {
            throw new Error(
              'No se encontró el odontograma asociado a este enlace de observación.',
            );
          }
          throw new Error(`No fue posible cargar la vista de observación (HTTP ${res.status}).`);
        }

        const raw = (await res.json()) as Record<string, unknown>;
        const normalized = normalizeOdontogramResponse({
          ...raw,
          mode: 'READ_ONLY',
          canEdit: false,
        });

        if (active) {
          setData(normalized);
        }
      } catch (error) {
        if (active) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Error inesperado al consultar el enlace de observación.',
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    fetchReadOnlyOdontogram();

    return () => {
      active = false;
    };
  }, [token]);

  return (
    <main style={{ maxWidth: 1320, margin: '0 auto', padding: '1.75rem 1.25rem 3rem' }}>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
          marginBottom: '1.25rem',
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.55rem', fontWeight: 800, color: '#0f172a' }}>
            Consulta de Odontograma — Usuario Final
          </h1>
          <p style={{ fontSize: '0.86rem', color: '#475569' }}>
            Enlace temporal de solo observación. Puede hacer clic en cada pieza y cara para ver sus
            detalles clínicos.
          </p>
        </div>

        {data?.expiresAt && (
          <div
            style={{
              fontSize: '0.78rem',
              background: '#f1f5f9',
              color: '#334155',
              padding: '0.4rem 0.75rem',
              borderRadius: 999,
              fontWeight: 600,
            }}
          >
            Enlace vigente hasta: {formatBoliviaDateTime(data.expiresAt)}
          </div>
        )}
      </header>

      {loading && (
        <section
          aria-busy="true"
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 12,
            padding: '2rem',
            textAlign: 'center',
            color: '#475569',
          }}
        >
          Verificando enlace temporal y cargando odontograma en modo solo lectura...
        </section>
      )}

      {!loading && errorMessage && (
        <section
          role="alert"
          style={{
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: 12,
            padding: '1.5rem',
            color: '#991b1b',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
          }}
        >
          <h2 style={{ fontSize: '1.05rem', fontWeight: 700 }}>
            Enlace de observación no disponible
          </h2>
          <p style={{ fontSize: '0.88rem' }}>{errorMessage}</p>
          <div>
            <Link
              href="/odontograma"
              style={{
                display: 'inline-block',
                background: '#ffffff',
                border: '1px solid #fca5a5',
                color: '#991b1b',
                padding: '0.45rem 0.85rem',
                borderRadius: 8,
                fontSize: '0.82rem',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              Ir a la vista principal del odontograma
            </Link>
          </div>
        </section>
      )}

      {/* SIEMPRE estrictamente mode="readonly" — CERO controles de edición */}
      {!loading && !errorMessage && data && (
        <AdvancedOdontogram mode="readonly" data={data} />
      )}
    </main>
  );
}
