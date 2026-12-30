'use client';

import Link from 'next/link';
import React, { useState } from 'react';
import { AdvancedOdontogram } from '@/components/odontograma/AdvancedOdontogram';
import { getApiBaseUrl } from '@/lib/api';
import {
  createFictitiousDemoOdontogram,
  CreateOdontogramVersionPayload,
  normalizeOdontogramResponse,
  normalizeVersionFromApi,
  ObservationLinkResult,
  OdontogramResponse,
  OdontogramVersionView,
} from '@/lib/odontograma-types';

type PreviewRole = 'end_user_readonly' | 'professional_edit';

export default function OdontogramaPage() {
  const [sourceMode, setSourceMode] = useState<'demo' | 'live'>('demo');
  const [previewRole, setPreviewRole] = useState<PreviewRole>('end_user_readonly');
  const [odontogramData, setOdontogramData] = useState<OdontogramResponse>(() =>
    createFictitiousDemoOdontogram(),
  );

  // Conexión opcional con backend en vivo
  const [showApiPanel, setShowApiPanel] = useState<boolean>(false);
  const [patientIdInput, setPatientIdInput] = useState<string>('');
  const [bearerTokenInput, setBearerTokenInput] = useState<string>('');
  const [isLoadingApi, setIsLoadingApi] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [isGeneratingLink, setIsGeneratingLink] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [apiNotice, setApiNotice] = useState<string | null>(null);

  const effectiveMode: 'readonly' | 'edit' =
    sourceMode === 'live'
      ? odontogramData.canEdit
        ? 'edit'
        : 'readonly'
      : previewRole === 'professional_edit'
        ? 'edit'
        : 'readonly';

  const loadFromBackend = async (targetPatientId: string, token: string) => {
    const cleanPatientId = targetPatientId.trim();
    const cleanToken = token.trim().replace(/^Bearer\s+/i, '');
    if (!cleanPatientId || !cleanToken) {
      setApiError('Ingrese un Patient ID (UUID) y un token JWT Bearer válido.');
      return;
    }

    setIsLoadingApi(true);
    setApiError(null);
    setApiNotice(null);

    try {
      const apiBase = getApiBaseUrl();
      const headers = {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/json',
      };

      const mainRes = await fetch(
        `${apiBase}/odontologia/paciente/${encodeURIComponent(cleanPatientId)}/odontograma`,
        { headers, cache: 'no-store' },
      );

      if (!mainRes.ok) {
        if (mainRes.status === 403) {
          throw new Error(
            'Acceso denegado (403): su rol no tiene permiso ODONTOGRAM_READ (ej. RECEPCION no puede consultar datos clínicos).',
          );
        }
        if (mainRes.status === 401) {
          throw new Error('No autenticado (401): token JWT inválido o expirado.');
        }
        throw new Error(`Error del servidor al consultar odontograma (${mainRes.status}).`);
      }

      const mainJson = (await mainRes.json()) as Record<string, unknown>;

      // Intentar cargar también el historial completo de versiones
      let versionsList: OdontogramVersionView[] | undefined;
      try {
        const histRes = await fetch(
          `${apiBase}/odontologia/paciente/${encodeURIComponent(cleanPatientId)}/odontograma/versiones`,
          { headers, cache: 'no-store' },
        );
        if (histRes.ok) {
          const histJson = (await histRes.json()) as unknown;
          const rawVersions = Array.isArray(histJson)
            ? histJson
            : histJson &&
                typeof histJson === 'object' &&
                Array.isArray((histJson as Record<string, unknown>).versions)
              ? ((histJson as Record<string, unknown>).versions as unknown[])
              : [];
          if (rawVersions.length > 0) {
            versionsList = rawVersions.map((v) =>
              normalizeVersionFromApi(v as Record<string, unknown>),
            );
          }
        }
      } catch {
        // Si falla el historial complementario, mantenemos la versión vigente ya obtenida
      }

      const normalized = normalizeOdontogramResponse(mainJson, versionsList);
      setOdontogramData(normalized);
      setSourceMode('live');
      setApiNotice(
        normalized.canEdit
          ? 'Conectado en vivo con backend. RBAC confirmó modo EDICIÓN (ODONTOGRAM_WRITE).'
          : 'Conectado en vivo con backend. RBAC confirmó modo SOLO LECTURA (canEdit: false).',
      );
    } catch (error) {
      setApiError(
        error instanceof Error
          ? error.message
          : 'No se pudo conectar con la API del odontograma.',
      );
    } finally {
      setIsLoadingApi(false);
    }
  };

  const handleLoadVersionFromBackend = async (
    versionNumber: number,
  ): Promise<OdontogramVersionView | null> => {
    if (sourceMode !== 'live') return null;
    const cleanPatientId = patientIdInput.trim();
    const cleanToken = bearerTokenInput.trim().replace(/^Bearer\s+/i, '');
    if (!cleanPatientId || !cleanToken) return null;

    const apiBase = getApiBaseUrl();
    const res = await fetch(
      `${apiBase}/odontologia/paciente/${encodeURIComponent(cleanPatientId)}/odontograma/versiones/${versionNumber}`,
      {
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      },
    );
    if (!res.ok) return null;

    const json = (await res.json()) as Record<string, unknown>;
    const rawVersion =
      json.version && typeof json.version === 'object'
        ? (json.version as Record<string, unknown>)
        : json;
    const loaded = normalizeVersionFromApi(rawVersion);

    setOdontogramData((prev) => {
      const others = prev.versions.filter((v) => v.versionNumber !== loaded.versionNumber);
      return {
        ...prev,
        versions: [...others, loaded].sort((a, b) => a.versionNumber - b.versionNumber),
      };
    });

    return loaded;
  };

  const handlePublishVersion = async (payload: CreateOdontogramVersionPayload) => {
    setIsPublishing(true);
    setApiError(null);

    try {
      if (sourceMode === 'live') {
        const cleanPatientId = patientIdInput.trim();
        const cleanToken = bearerTokenInput.trim().replace(/^Bearer\s+/i, '');
        const apiBase = getApiBaseUrl();

        const res = await fetch(
          `${apiBase}/odontologia/paciente/${encodeURIComponent(cleanPatientId)}/odontograma/versiones`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cleanToken}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify(payload),
          },
        );

        if (!res.ok) {
          let detail = `Error ${res.status} al publicar nueva versión.`;
          try {
            const errBody = (await res.json()) as { message?: string | string[] };
            if (Array.isArray(errBody.message)) {
              detail = errBody.message.join('. ');
            } else if (typeof errBody.message === 'string') {
              detail = errBody.message;
            }
          } catch {
            // ignorar parse error
          }
          throw new Error(detail);
        }

        await loadFromBackend(cleanPatientId, cleanToken);
        return;
      }

      // Modo vista previa local: crea nueva versión inmutable en memoria
      setOdontogramData((prev) => {
        const lastVersionNumber = prev.currentVersion?.versionNumber ?? 0;
        const nextVersionNumber = lastVersionNumber + 1;
        const newVersion: OdontogramVersionView = {
          id: `00000000-0000-4000-8000-${String(600 + nextVersionNumber).padStart(12, '0')}`,
          versionNumber: nextVersionNumber,
          previousVersionId: prev.currentVersion?.id ?? null,
          dentitionType: payload.dentitionType,
          summaryNotes: payload.summaryNotes ?? null,
          correctionReason: payload.correctionReason ?? null,
          authorName: 'Profesional Demo (Vista Previa Local)',
          createdAt: new Date().toISOString(),
          entries: payload.entries.map((entry, index) => ({
            id: `demo-v${nextVersionNumber}-${index + 1}`,
            toothCode: entry.toothCode,
            surface: entry.surface,
            conditionCode: entry.conditionCode,
            notes: entry.notes ?? null,
          })),
        };

        return {
          ...prev,
          currentVersion: newVersion,
          versions: [...prev.versions, newVersion],
        };
      });
    } finally {
      setIsPublishing(false);
    }
  };

  const handleGenerateObservationLink = async (
    expiresInHours: number,
  ): Promise<ObservationLinkResult> => {
    setIsGeneratingLink(true);
    try {
      if (sourceMode === 'live') {
        const cleanPatientId = patientIdInput.trim();
        const cleanToken = bearerTokenInput.trim().replace(/^Bearer\s+/i, '');
        const apiBase = getApiBaseUrl();

        const res = await fetch(
          `${apiBase}/odontologia/paciente/${encodeURIComponent(cleanPatientId)}/odontograma/enlace-observacion`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cleanToken}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ expiresInHours }),
          },
        );

        if (!res.ok) {
          throw new Error(
            `No se pudo generar el enlace firmado de observación (HTTP ${res.status}).`,
          );
        }

        const json = (await res.json()) as Record<string, unknown>;
        const token = String(json.token ?? '');
        const expiresAt =
          typeof json.expiresAt === 'string'
            ? json.expiresAt
            : new Date(Date.now() + expiresInHours * 3600_000).toISOString();

        return {
          token,
          observationPath: `/odontograma/observacion/${encodeURIComponent(token)}`,
          expiresAt,
        };
      }

      throw new Error(
        'Para emitir enlaces firmados con HMAC-SHA256 conecte un paciente real en "Conexión con Backend (API)". En vista previa local puede probar la experiencia solo lectura cambiando el rol arriba a "Usuario Final — Solo Observación".',
      );
    } finally {
      setIsGeneratingLink(false);
    }
  };

  const handleResetDemo = () => {
    setSourceMode('demo');
    setOdontogramData(createFictitiousDemoOdontogram());
    setApiError(null);
    setApiNotice(null);
  };

  return (
    <main style={{ maxWidth: 1320, margin: '0 auto', padding: '1.75rem 1.25rem 3rem' }}>
      {/* Encabezado */}
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
          marginBottom: '1.25rem',
        }}
      >
        <div>
          <div style={{ marginBottom: '0.3rem' }}>
            <Link
              href="/"
              style={{
                fontSize: '0.82rem',
                color: '#0369a1',
                textDecoration: 'none',
                fontWeight: 600,
              }}
            >
              ← Volver al inicio
            </Link>
          </div>
          <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: '#0f172a' }}>
            Odontograma Avanzado FDI
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#475569' }}>
            Separación estricta entre observación de usuario final (solo lectura) y edición clínica
            versionada (append-only).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setShowApiPanel((v) => !v)}
            style={{
              border: '1px solid #cbd5e1',
              background: showApiPanel ? '#eff6ff' : '#ffffff',
              color: '#0f172a',
              fontSize: '0.82rem',
              fontWeight: 600,
              padding: '0.5rem 0.85rem',
              borderRadius: 9,
              cursor: 'pointer',
            }}
          >
            {showApiPanel ? 'Ocultar conexión API' : 'Conexión con Backend (API)'}
          </button>
          {sourceMode === 'live' && (
            <button
              type="button"
              onClick={handleResetDemo}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#334155',
                fontSize: '0.82rem',
                fontWeight: 600,
                padding: '0.5rem 0.85rem',
                borderRadius: 9,
                cursor: 'pointer',
              }}
            >
              Volver a Vista Previa Demo
            </button>
          )}
        </div>
      </header>

      {/* Selector de rol para vista previa interactiva */}
      {sourceMode === 'demo' && (
        <section
          aria-label="Selector de modo de vista previa"
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 12,
            padding: '0.9rem 1.1rem',
            marginBottom: '1rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div>
            <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0f172a' }}>
              Vista Previa Interactiva (Datos 100% Ficticios)
            </div>
            <p style={{ fontSize: '0.78rem', color: '#475569' }}>
              Pruebe ambas vistas inmediatamente. En producción el backend aplica RBAC estricto (
              <code>canEdit</code> + <code>ODONTOGRAM_WRITE</code>).
            </p>
          </div>

          <div
            role="group"
            aria-label="Cambiar rol de vista previa"
            style={{
              display: 'inline-flex',
              flexWrap: 'wrap',
              gap: '0.35rem',
              background: '#f1f5f9',
              padding: '0.25rem',
              borderRadius: 10,
            }}
          >
            <button
              type="button"
              onClick={() => setPreviewRole('end_user_readonly')}
              style={{
                border: 'none',
                borderRadius: 8,
                padding: '0.45rem 0.85rem',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: previewRole === 'end_user_readonly' ? '#0369a1' : 'transparent',
                color: previewRole === 'end_user_readonly' ? '#ffffff' : '#334155',
              }}
            >
              Usuario Final — Solo Observación
            </button>
            <button
              type="button"
              onClick={() => setPreviewRole('professional_edit')}
              style={{
                border: 'none',
                borderRadius: 8,
                padding: '0.45rem 0.85rem',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: previewRole === 'professional_edit' ? '#047857' : 'transparent',
                color: previewRole === 'professional_edit' ? '#ffffff' : '#334155',
              }}
            >
              Profesional / Admin — Edición
            </button>
          </div>
        </section>
      )}

      {/* Panel opcional de conexión en vivo al backend NestJS */}
      {showApiPanel && (
        <section
          aria-label="Conexión con backend en vivo"
          style={{
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: 12,
            padding: '1rem 1.15rem',
            marginBottom: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
          }}
        >
          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#0f172a' }}>
            Conectar con Backend NestJS ({getApiBaseUrl()})
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '0.65rem',
            }}
          >
            <div>
              <label
                htmlFor="api-patient-id"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, marginBottom: '0.2rem' }}
              >
                Patient ID (UUID)
              </label>
              <input
                id="api-patient-id"
                type="text"
                placeholder="Ej. 00000000-0000-4000-8000-000000000101"
                value={patientIdInput}
                onChange={(e) => setPatientIdInput(e.target.value)}
                style={{
                  width: '100%',
                  border: '1px solid #cbd5e1',
                  borderRadius: 8,
                  padding: '0.5rem 0.65rem',
                  fontSize: '0.83rem',
                }}
              />
            </div>
            <div>
              <label
                htmlFor="api-bearer-token"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, marginBottom: '0.2rem' }}
              >
                Access Token (JWT Bearer)
              </label>
              <input
                id="api-bearer-token"
                type="password"
                placeholder="Pegue el JWT obtenido en /api/v1/auth/login"
                value={bearerTokenInput}
                onChange={(e) => setBearerTokenInput(e.target.value)}
                style={{
                  width: '100%',
                  border: '1px solid #cbd5e1',
                  borderRadius: 8,
                  padding: '0.5rem 0.65rem',
                  fontSize: '0.83rem',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={isLoadingApi}
              onClick={() => loadFromBackend(patientIdInput, bearerTokenInput)}
              style={{
                border: 'none',
                background: '#1d4ed8',
                color: '#ffffff',
                fontSize: '0.83rem',
                fontWeight: 700,
                padding: '0.55rem 0.95rem',
                borderRadius: 8,
                cursor: 'pointer',
              }}
            >
              {isLoadingApi ? 'Consultando API...' : 'Cargar odontograma desde API'}
            </button>
            <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
              El modo (solo lectura vs edición) será impuesto automáticamente según el campo{' '}
              <code>canEdit</code> del backend.
            </span>
          </div>

          {apiError && (
            <div
              role="alert"
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                borderRadius: 8,
                padding: '0.6rem 0.8rem',
                fontSize: '0.82rem',
              }}
            >
              {apiError}
            </div>
          )}

          {apiNotice && (
            <div
              style={{
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                color: '#1e40af',
                borderRadius: 8,
                padding: '0.6rem 0.8rem',
                fontSize: '0.82rem',
              }}
            >
              {apiNotice}
            </div>
          )}
        </section>
      )}

      {/* Componente principal del Odontograma Avanzado */}
      <AdvancedOdontogram
        mode={effectiveMode}
        data={odontogramData}
        onPublishVersion={effectiveMode === 'edit' ? handlePublishVersion : undefined}
        onGenerateObservationLink={
          effectiveMode === 'edit' ? handleGenerateObservationLink : undefined
        }
        onLoadVersion={sourceMode === 'live' ? handleLoadVersionFromBackend : undefined}
        isPublishing={isPublishing}
        isGeneratingLink={isGeneratingLink}
      />
    </main>
  );
}
