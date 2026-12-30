'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ALL_SURFACES,
  CONDITION_CATALOG,
  CONDITION_LIST,
  CreateOdontogramVersionPayload,
  DENTITION_LABELS,
  DentitionType,
  FIVE_SURFACES,
  formatBoliviaDateTime,
  getToothMetadata,
  ObservationLinkResult,
  OdontogramEntry,
  OdontogramResponse,
  OdontogramVersionView,
  PERMANENT_QUADRANTS,
  SURFACE_LABELS,
  SURFACE_SHORT_LABELS,
  TEMPORAL_QUADRANTS,
  ToothConditionCode,
  ToothSurface,
} from '@/lib/odontograma-types';
import { ToothSvg } from './ToothSvg';
import styles from './odontograma.module.css';

export interface AdvancedOdontogramProps {
  mode: 'readonly' | 'edit';
  data: OdontogramResponse;
  onPublishVersion?: (payload: CreateOdontogramVersionPayload) => Promise<void> | void;
  onGenerateObservationLink?: (
    expiresInHours: number,
  ) => Promise<ObservationLinkResult> | ObservationLinkResult;
  onLoadVersion?: (versionNumber: number) => Promise<OdontogramVersionView | null> | void;
  isPublishing?: boolean;
  isGeneratingLink?: boolean;
}

function entryKey(toothCode: string, surface: ToothSurface): string {
  return `${toothCode}::${surface}`;
}

function entriesEqual(a: OdontogramEntry[], b: OdontogramEntry[]): boolean {
  if (a.length !== b.length) return false;
  const mapA = new Map(a.map((item) => [entryKey(item.toothCode, item.surface), item]));
  for (const item of b) {
    const match = mapA.get(entryKey(item.toothCode, item.surface));
    if (
      !match ||
      match.conditionCode !== item.conditionCode ||
      (match.notes ?? '') !== (item.notes ?? '')
    ) {
      return false;
    }
  }
  return true;
}

export function AdvancedOdontogram({
  mode,
  data,
  onPublishVersion,
  onGenerateObservationLink,
  onLoadVersion,
  isPublishing = false,
  isGeneratingLink = false,
}: AdvancedOdontogramProps) {
  const isEditMode = mode === 'edit';

  const sortedVersions = useMemo(() => {
    const map = new Map<number, OdontogramVersionView>();
    for (const v of data.versions) {
      map.set(v.versionNumber, v);
    }
    if (data.currentVersion) {
      map.set(data.currentVersion.versionNumber, data.currentVersion);
    }
    return Array.from(map.values()).sort((a, b) => a.versionNumber - b.versionNumber);
  }, [data.versions, data.currentVersion]);

  const latestVersion =
    data.currentVersion ??
    (sortedVersions.length > 0 ? sortedVersions[sortedVersions.length - 1] : null);

  const [selectedVersionNumber, setSelectedVersionNumber] = useState<number>(
    latestVersion?.versionNumber ?? 1,
  );
  const [selectedTooth, setSelectedTooth] = useState<string>('16');
  const [selectedSurface, setSelectedSurface] = useState<ToothSurface>('OCLUSAL_INCISAL');
  const [dentitionView, setDentitionView] = useState<DentitionType>(
    latestVersion?.dentitionType ?? 'PERMANENTE',
  );

  // Estado de borrador — utilizado ÚNICAMENTE cuando mode === 'edit'
  const [draftEntries, setDraftEntries] = useState<OdontogramEntry[]>(
    latestVersion?.entries ?? [],
  );
  const [draftCondition, setDraftCondition] = useState<ToothConditionCode>('CARIES');
  const [draftNote, setDraftNote] = useState<string>('');
  const [summaryNotes, setSummaryNotes] = useState<string>('');
  const [correctionReason, setCorrectionReason] = useState<string>('');
  const [editorFeedback, setEditorFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [linkHours, setLinkHours] = useState<number>(24);
  const [generatedLink, setGeneratedLink] = useState<ObservationLinkResult | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  useEffect(() => {
    if (latestVersion) {
      setSelectedVersionNumber(latestVersion.versionNumber);
      setDentitionView(latestVersion.dentitionType);
      setDraftEntries(latestVersion.entries);
    } else {
      setDraftEntries([]);
    }
  }, [latestVersion?.id, latestVersion?.versionNumber]);

  const inspectedVersion = useMemo(() => {
    return (
      sortedVersions.find((v) => v.versionNumber === selectedVersionNumber) ?? latestVersion
    );
  }, [sortedVersions, selectedVersionNumber, latestVersion]);

  const isViewingLatest =
    !latestVersion || inspectedVersion?.versionNumber === latestVersion.versionNumber;

  // En modo lectura o al ver una versión histórica inmutable, mostramos las entradas exactas de la versión
  const activeEntries = useMemo(() => {
    if (isEditMode && isViewingLatest) {
      return draftEntries;
    }
    return inspectedVersion?.entries ?? [];
  }, [isEditMode, isViewingLatest, draftEntries, inspectedVersion]);

  const entriesByTooth = useMemo(() => {
    const grouped = new Map<string, OdontogramEntry[]>();
    for (const entry of activeEntries) {
      const list = grouped.get(entry.toothCode) ?? [];
      list.push(entry);
      grouped.set(entry.toothCode, list);
    }
    return grouped;
  }, [activeEntries]);

  const selectedToothEntries = entriesByTooth.get(selectedTooth) ?? [];
  const selectedToothMeta = getToothMetadata(selectedTooth);

  const hasUnsavedDraftChanges = useMemo(() => {
    if (!isEditMode || !isViewingLatest) return false;
    const baseEntries = latestVersion?.entries ?? [];
    const baseDentition = latestVersion?.dentitionType ?? 'PERMANENTE';
    return !entriesEqual(draftEntries, baseEntries) || dentitionView !== baseDentition;
  }, [isEditMode, isViewingLatest, draftEntries, latestVersion, dentitionView]);

  const handleSelectToothSurface = (toothCode: string, surface: ToothSurface) => {
    setSelectedTooth(toothCode);
    setSelectedSurface(surface);

    if (isEditMode) {
      const existing = activeEntries.find(
        (item) => item.toothCode === toothCode && item.surface === surface,
      );
      if (existing) {
        setDraftCondition(existing.conditionCode);
        setDraftNote(existing.notes ?? '');
      } else {
        setDraftNote('');
      }
    }
  };

  const handleSelectVersion = async (versionNumber: number) => {
    setSelectedVersionNumber(versionNumber);
    const localVersion = sortedVersions.find((v) => v.versionNumber === versionNumber);
    if (localVersion) {
      setDentitionView(localVersion.dentitionType);
    } else if (onLoadVersion) {
      await onLoadVersion(versionNumber);
    }
  };

  const handleApplyCondition = () => {
    if (!isEditMode || !isViewingLatest) return;

    setDraftEntries((prev) => {
      const filtered = prev.filter(
        (item) => !(item.toothCode === selectedTooth && item.surface === selectedSurface),
      );
      if (draftCondition === 'SANO' && draftNote.trim() === '') {
        return filtered;
      }
      return [
        ...filtered,
        {
          toothCode: selectedTooth,
          surface: selectedSurface,
          conditionCode: draftCondition,
          notes: draftNote.trim() ? draftNote.trim() : null,
        },
      ];
    });
    setEditorFeedback({
      type: 'info',
      message: `Aplicado "${CONDITION_CATALOG[draftCondition].label}" en pieza ${selectedTooth} (${SURFACE_LABELS[selectedSurface]}). Recuerde publicar la nueva versión.`,
    });
  };

  const handleClearSurface = () => {
    if (!isEditMode || !isViewingLatest) return;
    setDraftEntries((prev) =>
      prev.filter(
        (item) => !(item.toothCode === selectedTooth && item.surface === selectedSurface),
      ),
    );
    setDraftNote('');
    setEditorFeedback({
      type: 'info',
      message: `Hallazgo removido del borrador en pieza ${selectedTooth} (${SURFACE_LABELS[selectedSurface]}).`,
    });
  };

  const handleDiscardDraft = () => {
    if (!isEditMode) return;
    setDraftEntries(latestVersion?.entries ?? []);
    setDentitionView(latestVersion?.dentitionType ?? 'PERMANENTE');
    setSummaryNotes('');
    setCorrectionReason('');
    setEditorFeedback({
      type: 'info',
      message: 'Borrador descartado. Se restauró la última versión publicada.',
    });
  };

  const handlePublish = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isEditMode || !onPublishVersion) return;

    const nextVersionNumber = (latestVersion?.versionNumber ?? 0) + 1;
    if (nextVersionNumber > 1 && correctionReason.trim().length < 3) {
      setEditorFeedback({
        type: 'error',
        message:
          'Para publicar una nueva versión (v2+) debe indicar el motivo de corrección o actualización clínica.',
      });
      return;
    }

    try {
      setEditorFeedback(null);
      await onPublishVersion({
        dentitionType: dentitionView,
        summaryNotes: summaryNotes.trim() || undefined,
        correctionReason: correctionReason.trim() || undefined,
        entries: draftEntries.map((item) => ({
          toothCode: item.toothCode,
          surface: item.surface,
          conditionCode: item.conditionCode,
          notes: item.notes?.trim() || undefined,
        })),
      });
      setSummaryNotes('');
      setCorrectionReason('');
      setEditorFeedback({
        type: 'success',
        message: `Versión v${nextVersionNumber} publicada e inmutablemente registrada.`,
      });
    } catch (error) {
      setEditorFeedback({
        type: 'error',
        message:
          error instanceof Error ? error.message : 'No se pudo publicar la nueva versión.',
      });
    }
  };

  const handleCreateObservationLink = async () => {
    if (!isEditMode || !onGenerateObservationLink) return;
    try {
      setCopiedLink(false);
      const result = await onGenerateObservationLink(linkHours);
      setGeneratedLink(result);
    } catch (error) {
      setEditorFeedback({
        type: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'No se pudo generar el enlace de observación.',
      });
    }
  };

  const handleCopyLink = async () => {
    if (!generatedLink || typeof window === 'undefined') return;
    const fullUrl = generatedLink.observationPath.startsWith('http')
      ? generatedLink.observationPath
      : `${window.location.origin}${generatedLink.observationPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
    } catch {
      setCopiedLink(false);
    }
  };

  const showPermanent = dentitionView === 'PERMANENTE' || dentitionView === 'MIXTA';
  const showTemporal = dentitionView === 'TEMPORAL' || dentitionView === 'MIXTA';

  const summaryFindingsCount = activeEntries.filter((e) => e.conditionCode !== 'SANO').length;
  const affectedTeethCount = new Set(
    activeEntries.filter((e) => e.conditionCode !== 'SANO').map((e) => e.toothCode),
  ).size;

  const renderQuadrant = (codes: readonly string[], compact = false) =>
    codes.map((code) => (
      <ToothSvg
        key={code}
        toothCode={code}
        entries={entriesByTooth.get(code) ?? []}
        isSelected={selectedTooth === code}
        selectedSurface={selectedTooth === code ? selectedSurface : null}
        onSelectTooth={handleSelectToothSurface}
        compact={compact}
      />
    ));

  return (
    <div className={styles.container} data-odontogram-mode={mode}>
      {/* Banner explícito de modo Observación vs Edición */}
      {isEditMode ? (
        <div className={styles.modeBannerEdit} role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span className={`${styles.modeBadge} ${styles.modeBadgeEdit}`}>
              Modo Profesional / Edición Versionada
            </span>
            <span style={{ fontSize: '0.86rem' }}>
              Exclusivo para <strong>ODONTOLOGO</strong> y <strong>ADMIN</strong>. Cada cambio
              publica una nueva versión inmutable (append-only) y auditada.
            </span>
          </div>
          {data.patientLabel && (
            <span style={{ fontSize: '0.84rem', fontWeight: 700 }}>{data.patientLabel}</span>
          )}
        </div>
      ) : (
        <div className={styles.modeBannerReadonly} role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span className={`${styles.modeBadge} ${styles.modeBadgeReadonly}`}>
              Modo Observación (Solo Lectura)
            </span>
            <span style={{ fontSize: '0.86rem' }}>
              Vista exclusiva para consultar piezas, caras, hallazgos e historial de versiones.
              Sin controles de modificación.
            </span>
          </div>
          {data.patientLabel && (
            <span style={{ fontSize: '0.84rem', fontWeight: 700 }}>{data.patientLabel}</span>
          )}
        </div>
      )}

      {/* Barra superior: selector de dentición + métricas clínicas */}
      <div className={styles.headerControls}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155' }}>
            Arcada FDI:
          </span>
          <div className={styles.segmentedGroup} role="group" aria-label="Tipo de dentición">
            {(['PERMANENTE', 'TEMPORAL', 'MIXTA'] as DentitionType[]).map((type) => (
              <button
                key={type}
                type="button"
                className={`${styles.segmentedBtn} ${
                  dentitionView === type ? styles.segmentedBtnActive : ''
                }`}
                onClick={() => setDentitionView(type)}
              >
                {type === 'PERMANENTE'
                  ? 'Permanente'
                  : type === 'TEMPORAL'
                    ? 'Temporal'
                    : 'Mixta'}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', fontSize: '0.82rem', color: '#475569' }}>
          <span>
            Versión mostrada:{' '}
            <strong style={{ color: '#0f172a' }}>
              v{inspectedVersion?.versionNumber ?? 0}
            </strong>
          </span>
          <span>
            Piezas con hallazgos:{' '}
            <strong style={{ color: '#0f172a' }}>{affectedTeethCount}</strong>
          </span>
          <span>
            Registros activos:{' '}
            <strong style={{ color: '#0f172a' }}>{summaryFindingsCount}</strong>
          </span>
        </div>
      </div>

      {/* Línea de tiempo de versiones inmutables */}
      <div className={styles.panelCard}>
        <div className={styles.panelTitle}>
          <span>Historial de Versiones (Append-Only)</span>
          <span style={{ fontSize: '0.76rem', fontWeight: 500, color: '#64748b' }}>
            Hora local: America/La_Paz
          </span>
        </div>

        {sortedVersions.length === 0 ? (
          <p style={{ fontSize: '0.84rem', color: '#64748b' }}>
            Aún no existen versiones registradas para este odontograma.
          </p>
        ) : (
          <div className={styles.versionTimeline}>
            {sortedVersions.map((ver) => {
              const isCurrentSelection = ver.versionNumber === inspectedVersion?.versionNumber;
              const isLatest = ver.versionNumber === latestVersion?.versionNumber;
              return (
                <button
                  key={ver.id}
                  type="button"
                  className={`${styles.versionChip} ${
                    isCurrentSelection ? styles.versionChipActive : ''
                  }`}
                  onClick={() => handleSelectVersion(ver.versionNumber)}
                >
                  <span>
                    v{ver.versionNumber} {isLatest ? '(Vigente)' : '(Histórica)'}
                  </span>
                  <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                    {formatBoliviaDateTime(ver.createdAt)} · {ver.entries.length} hallazgo(s)
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {inspectedVersion && (
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              padding: '0.7rem 0.85rem',
              fontSize: '0.82rem',
              color: '#334155',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.3rem',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <span>
                <strong>Dentición:</strong> {DENTITION_LABELS[inspectedVersion.dentitionType]}
              </span>
              <span>
                <strong>Fecha:</strong> {formatBoliviaDateTime(inspectedVersion.createdAt)}
              </span>
              {inspectedVersion.authorName && (
                <span>
                  <strong>Profesional:</strong> {inspectedVersion.authorName}
                </span>
              )}
            </div>
            {inspectedVersion.summaryNotes && (
              <p>
                <strong>Resumen clínico:</strong> {inspectedVersion.summaryNotes}
              </p>
            )}
            {inspectedVersion.correctionReason && (
              <p>
                <strong>Motivo de nueva versión:</strong> {inspectedVersion.correctionReason}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Cuerpo principal: Arcadas SVG + Inspector / Editor lateral */}
      <div className={styles.mainLayout}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Carta Odontograma FDI interactiva */}
          <section className={styles.chartCard} aria-label="Carta dental FDI interactiva">
            <div className={styles.archSection}>
              {showPermanent && (
                <>
                  <div className={styles.archHeaderRow}>
                    <span>Cuadrante 1 · Superior Derecho (18–11)</span>
                    <span>Línea Media</span>
                    <span>Cuadrante 2 · Superior Izquierdo (21–28)</span>
                  </div>
                  <div className={styles.archRow}>
                    <div className={styles.quadrantRowRight}>
                      {renderQuadrant(PERMANENT_QUADRANTS.upperRight)}
                    </div>
                    <div className={styles.midlineVertical} aria-hidden="true" />
                    <div className={styles.quadrantRowLeft}>
                      {renderQuadrant(PERMANENT_QUADRANTS.upperLeft)}
                    </div>
                  </div>
                </>
              )}

              {showTemporal && (
                <>
                  <div className={styles.archHeaderRow}>
                    <span>Cuadrante 5 · Temporal Sup. Der. (55–51)</span>
                    <span>Temporal Superior</span>
                    <span>Cuadrante 6 · Temporal Sup. Izq. (61–65)</span>
                  </div>
                  <div className={styles.archRow}>
                    <div className={styles.quadrantRowRight}>
                      {renderQuadrant(TEMPORAL_QUADRANTS.upperRight, dentitionView === 'MIXTA')}
                    </div>
                    <div className={styles.midlineVertical} aria-hidden="true" />
                    <div className={styles.quadrantRowLeft}>
                      {renderQuadrant(TEMPORAL_QUADRANTS.upperLeft, dentitionView === 'MIXTA')}
                    </div>
                  </div>
                </>
              )}

              <div className={styles.archHorizontalDivider}>
                <span>Plano Oclusal · Derecha del paciente | Izquierda del paciente</span>
              </div>

              {showTemporal && (
                <>
                  <div className={styles.archRow}>
                    <div className={styles.quadrantRowRight}>
                      {renderQuadrant(TEMPORAL_QUADRANTS.lowerRight, dentitionView === 'MIXTA')}
                    </div>
                    <div className={styles.midlineVertical} aria-hidden="true" />
                    <div className={styles.quadrantRowLeft}>
                      {renderQuadrant(TEMPORAL_QUADRANTS.lowerLeft, dentitionView === 'MIXTA')}
                    </div>
                  </div>
                  <div className={styles.archHeaderRow}>
                    <span>Cuadrante 8 · Temporal Inf. Der. (85–81)</span>
                    <span>Temporal Inferior</span>
                    <span>Cuadrante 7 · Temporal Inf. Izq. (71–75)</span>
                  </div>
                </>
              )}

              {showPermanent && (
                <>
                  <div className={styles.archRow}>
                    <div className={styles.quadrantRowRight}>
                      {renderQuadrant(PERMANENT_QUADRANTS.lowerRight)}
                    </div>
                    <div className={styles.midlineVertical} aria-hidden="true" />
                    <div className={styles.quadrantRowLeft}>
                      {renderQuadrant(PERMANENT_QUADRANTS.lowerLeft)}
                    </div>
                  </div>
                  <div className={styles.archHeaderRow}>
                    <span>Cuadrante 4 · Inferior Derecho (48–41)</span>
                    <span>Línea Media</span>
                    <span>Cuadrante 3 · Inferior Izquierdo (31–38)</span>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Leyenda clínica estandarizada */}
          <section className={styles.panelCard} aria-label="Leyenda clínica del odontograma">
            <div className={styles.panelTitle}>
              <span>Leyenda Clínica Estandarizada (FDI)</span>
              <span style={{ fontSize: '0.75rem', fontWeight: 500, color: '#64748b' }}>
                Haga clic en cualquier pieza o cara para inspeccionar detalles
              </span>
            </div>
            <div className={styles.legendGrid}>
              {CONDITION_LIST.map((cond) => (
                <div key={cond.code} className={styles.legendItem} title={cond.description}>
                  <span
                    className={styles.colorDot}
                    style={{
                      backgroundColor: cond.color,
                      borderColor: cond.strokeColor,
                    }}
                  />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.78rem' }}>{cond.label}</div>
                    <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                      {cond.scope === 'SURFACE'
                        ? 'Por cara'
                        : cond.scope === 'TOOTH'
                          ? 'Pieza completa'
                          : 'Pieza o cara'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Resumen navegable de hallazgos de la versión */}
          <section className={styles.panelCard} aria-label="Resumen de hallazgos registrados">
            <div className={styles.panelTitle}>
              <span>Hallazgos de la Versión v{inspectedVersion?.versionNumber ?? 0}</span>
              <span style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>
                {summaryFindingsCount} registro(s)
              </span>
            </div>
            {activeEntries.length === 0 ? (
              <p style={{ fontSize: '0.84rem', color: '#64748b' }}>
                Sin hallazgos patológicos ni restauraciones registradas en esta versión.
              </p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '0.5rem' }}>
                {activeEntries.map((entry) => {
                  const def = CONDITION_CATALOG[entry.conditionCode];
                  const isCurrent =
                    entry.toothCode === selectedTooth && entry.surface === selectedSurface;
                  return (
                    <button
                      key={entryKey(entry.toothCode, entry.surface)}
                      type="button"
                      onClick={() => handleSelectToothSurface(entry.toothCode, entry.surface)}
                      style={{
                        textAlign: 'left',
                        border: isCurrent ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                        background: isCurrent ? '#eff6ff' : '#f8fafc',
                        borderRadius: 10,
                        padding: '0.55rem 0.7rem',
                        cursor: 'pointer',
                      }}
                    >
                      <div className={styles.findingHeader}>
                        <strong style={{ color: '#0f172a' }}>
                          Pieza {entry.toothCode} · {SURFACE_SHORT_LABELS[entry.surface]}
                        </strong>
                        <span
                          className={styles.conditionPill}
                          style={{ backgroundColor: def.badgeBg, color: def.badgeText }}
                        >
                          <span
                            className={styles.colorDot}
                            style={{ backgroundColor: def.color, borderColor: def.strokeColor }}
                          />
                          {def.shortLabel}
                        </span>
                      </div>
                      {entry.notes && (
                        <p style={{ fontSize: '0.75rem', color: '#475569', marginTop: '0.25rem' }}>
                          {entry.notes}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Panel lateral: Inspector de detalle (siempre visible) + Editor (SOLO en mode === 'edit') */}
        <aside className={styles.sidebar}>
          {/* Inspector de pieza seleccionada (Observación + Edición) */}
          <section className={styles.panelCard} aria-label="Inspector de detalle de pieza dental">
            <div className={styles.panelTitle}>
              <span>Detalle de Pieza {selectedTooth}</span>
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  background: '#f1f5f9',
                  color: '#334155',
                  padding: '0.18rem 0.55rem',
                  borderRadius: 999,
                }}
              >
                {SURFACE_LABELS[selectedSurface]}
              </span>
            </div>

            <div style={{ fontSize: '0.82rem', color: '#475569' }}>
              <div style={{ fontWeight: 700, color: '#0f172a' }}>{selectedToothMeta.name}</div>
              <div>{selectedToothMeta.quadrantLabel}</div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>
                Estado por superficie y pieza completa:
              </div>

              {selectedToothEntries.length === 0 ? (
                <div className={styles.findingItem}>
                  <div className={styles.findingHeader}>
                    <span>Sin hallazgos registrados</span>
                    <span
                      className={styles.conditionPill}
                      style={{
                        backgroundColor: CONDITION_CATALOG.SANO.badgeBg,
                        color: CONDITION_CATALOG.SANO.badgeText,
                      }}
                    >
                      Sano
                    </span>
                  </div>
                </div>
              ) : (
                selectedToothEntries.map((entry) => {
                  const def = CONDITION_CATALOG[entry.conditionCode];
                  return (
                    <div
                      key={entryKey(entry.toothCode, entry.surface)}
                      className={styles.findingItem}
                      style={
                        entry.surface === selectedSurface
                          ? { borderColor: '#2563eb', background: '#eff6ff' }
                          : undefined
                      }
                    >
                      <div className={styles.findingHeader}>
                        <strong>{SURFACE_LABELS[entry.surface]}</strong>
                        <span
                          className={styles.conditionPill}
                          style={{ backgroundColor: def.badgeBg, color: def.badgeText }}
                        >
                          <span
                            className={styles.colorDot}
                            style={{ backgroundColor: def.color, borderColor: def.strokeColor }}
                          />
                          {def.label}
                        </span>
                      </div>
                      <p style={{ fontSize: '0.76rem', color: '#475569' }}>
                        {entry.notes ? entry.notes : def.description}
                      </p>
                    </div>
                  );
                })
              )}

              {/* Vista compacta de las 5 caras para inspección rápida */}
              <div style={{ marginTop: '0.25rem' }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 600, color: '#64748b', marginBottom: '0.3rem' }}>
                  Inspeccionar cara de pieza {selectedTooth}:
                </div>
                <div className={styles.surfaceBtnGrid}>
                  {ALL_SURFACES.map((surface) => {
                    const hasCond = selectedToothEntries.some((e) => e.surface === surface);
                    return (
                      <button
                        key={surface}
                        type="button"
                        className={`${styles.surfaceBtn} ${
                          selectedSurface === surface ? styles.surfaceBtnActive : ''
                        }`}
                        onClick={() => handleSelectToothSurface(selectedTooth, surface)}
                      >
                        {SURFACE_SHORT_LABELS[surface]}
                        {hasCond ? ' •' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* BLOQUE EXCLUSIVO DE EDICIÓN — NUNCA RENDERIZADO EN MODO READONLY */}
          {isEditMode && (
            <>
              <section className={styles.panelCard} aria-label="Editor clínico de odontograma">
                <div className={styles.panelTitle}>
                  <span>Editor Clínico (Pieza {selectedTooth})</span>
                  {hasUnsavedDraftChanges && (
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        background: '#fef3c7',
                        color: '#92400e',
                        padding: '0.16rem 0.5rem',
                        borderRadius: 999,
                      }}
                    >
                      Cambios sin publicar
                    </span>
                  )}
                </div>

                {!isViewingLatest ? (
                  <div className={`${styles.alertBox} ${styles.alertWarn}`}>
                    <p style={{ marginBottom: '0.5rem' }}>
                      Está inspeccionando la versión histórica inmutable{' '}
                      <strong>v{inspectedVersion?.versionNumber}</strong>. Para editar, vuelva a la
                      versión vigente (<strong>v{latestVersion?.versionNumber}</strong>).
                    </p>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() =>
                        latestVersion && handleSelectVersion(latestVersion.versionNumber)
                      }
                    >
                      Volver a versión vigente (v{latestVersion?.versionNumber})
                    </button>
                  </div>
                ) : (
                  <>
                    <div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '0.35rem' }}>
                        1. Objetivo ({SURFACE_LABELS[selectedSurface]}):
                      </div>
                      <div className={styles.surfaceBtnGrid}>
                        {ALL_SURFACES.map((surface) => (
                          <button
                            key={surface}
                            type="button"
                            className={`${styles.surfaceBtn} ${
                              selectedSurface === surface ? styles.surfaceBtnActive : ''
                            }`}
                            onClick={() => handleSelectToothSurface(selectedTooth, surface)}
                          >
                            {SURFACE_SHORT_LABELS[surface]}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '0.35rem' }}>
                        2. Paleta de hallazgos / condiciones:
                      </div>
                      <div className={styles.paletteGrid}>
                        {CONDITION_LIST.map((cond) => (
                          <button
                            key={cond.code}
                            type="button"
                            className={`${styles.paletteBtn} ${
                              draftCondition === cond.code ? styles.paletteBtnActive : ''
                            }`}
                            onClick={() => {
                              setDraftCondition(cond.code);
                              if (
                                cond.scope === 'TOOTH' &&
                                FIVE_SURFACES.includes(selectedSurface)
                              ) {
                                setSelectedSurface('PIEZA_COMPLETA');
                              }
                            }}
                          >
                            <span
                              className={styles.colorDot}
                              style={{
                                backgroundColor: cond.color,
                                borderColor: cond.strokeColor,
                              }}
                            />
                            <span>{cond.shortLabel}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="tooth-note-input"
                        style={{
                          display: 'block',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          color: '#334155',
                          marginBottom: '0.3rem',
                        }}
                      >
                        3. Nota clínica para pieza {selectedTooth} ({SURFACE_LABELS[selectedSurface]}):
                      </label>
                      <textarea
                        id="tooth-note-input"
                        rows={2}
                        maxLength={300}
                        className={styles.textarea}
                        placeholder="Ej. Resina compuesta A2, control en 6 meses..."
                        value={draftNote}
                        onChange={(e) => setDraftNote(e.target.value)}
                      />
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        style={{ flex: 1 }}
                        onClick={handleApplyCondition}
                      >
                        Aplicar al borrador
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={handleClearSurface}
                      >
                        Limpiar cara
                      </button>
                    </div>

                    {editorFeedback && (
                      <div
                        className={`${styles.alertBox} ${
                          editorFeedback.type === 'success'
                            ? styles.alertSuccess
                            : editorFeedback.type === 'error'
                              ? styles.alertError
                              : styles.alertInfo
                        }`}
                      >
                        {editorFeedback.message}
                      </div>
                    )}

                    {/* Publicación de nueva versión inmutable */}
                    <form
                      onSubmit={handlePublish}
                      style={{
                        borderTop: '1px solid #e2e8f0',
                        paddingTop: '0.8rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.6rem',
                      }}
                    >
                      <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0f172a' }}>
                        Publicar Nueva Versión Inmutable (v{(latestVersion?.versionNumber ?? 0) + 1})
                      </div>

                      <div>
                        <label
                          htmlFor="version-summary-input"
                          style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: '#334155', marginBottom: '0.2rem' }}
                        >
                          Resumen clínico de la versión (opcional)
                        </label>
                        <textarea
                          id="version-summary-input"
                          rows={2}
                          className={styles.textarea}
                          placeholder="Resumen general de evolución o hallazgos..."
                          value={summaryNotes}
                          onChange={(e) => setSummaryNotes(e.target.value)}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="correction-reason-input"
                          style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: '#334155', marginBottom: '0.2rem' }}
                        >
                          Motivo de corrección / actualización{' '}
                          {(latestVersion?.versionNumber ?? 0) >= 1 ? '(obligatorio)' : '(opcional)'}
                        </label>
                        <input
                          id="correction-reason-input"
                          type="text"
                          maxLength={300}
                          className={styles.input}
                          placeholder="Ej. Actualización tras tratamiento restaurador"
                          value={correctionReason}
                          onChange={(e) => setCorrectionReason(e.target.value)}
                          required={(latestVersion?.versionNumber ?? 0) >= 1}
                        />
                      </div>

                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button
                          type="submit"
                          className={styles.primaryBtn}
                          style={{ flex: 1 }}
                          disabled={isPublishing || !onPublishVersion}
                        >
                          {isPublishing
                            ? 'Publicando...'
                            : `Publicar versión v${(latestVersion?.versionNumber ?? 0) + 1}`}
                        </button>
                        {hasUnsavedDraftChanges && (
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={handleDiscardDraft}
                          >
                            Descartar
                          </button>
                        )}
                      </div>
                    </form>
                  </>
                )}
              </section>

              {/* Generador de enlace de observación solo lectura para usuario final */}
              <section className={styles.panelCard} aria-label="Enlace de observación para usuario final">
                <div className={styles.panelTitle}>
                  <span>Enlace para Usuario Final (Solo Lectura)</span>
                </div>
                <p style={{ fontSize: '0.78rem', color: '#475569' }}>
                  Genera un enlace temporal firmado para que el paciente o usuario final observe su
                  odontograma sin ninguna capacidad de edición ni acceso a notas internas.
                </p>

                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <select
                    aria-label="Vigencia del enlace de observación"
                    className={styles.select}
                    style={{ width: 'auto' }}
                    value={linkHours}
                    onChange={(e) => setLinkHours(Number(e.target.value))}
                  >
                    <option value={24}>24 horas</option>
                    <option value={48}>48 horas</option>
                    <option value={72}>72 horas</option>
                  </select>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    style={{ flex: 1 }}
                    disabled={isGeneratingLink || !onGenerateObservationLink}
                    onClick={handleCreateObservationLink}
                  >
                    {isGeneratingLink ? 'Generando...' : 'Generar enlace solo lectura'}
                  </button>
                </div>

                {generatedLink && (
                  <div className={`${styles.alertBox} ${styles.alertSuccess}`}>
                    <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>
                      Enlace de observación listo
                    </div>
                    <div
                      style={{
                        fontSize: '0.74rem',
                        wordBreak: 'break-all',
                        background: '#ffffff',
                        padding: '0.4rem 0.55rem',
                        borderRadius: 6,
                        border: '1px solid #a7f3d0',
                        marginBottom: '0.45rem',
                      }}
                    >
                      {generatedLink.observationPath}
                    </div>
                    <div style={{ fontSize: '0.73rem', marginBottom: '0.45rem' }}>
                      Expira: {formatBoliviaDateTime(generatedLink.expiresAt)}
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={handleCopyLink}
                      >
                        {copiedLink ? '¡Enlace copiado!' : 'Copiar URL'}
                      </button>
                      <a
                        href={generatedLink.observationPath}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.secondaryBtn}
                        style={{ textDecoration: 'none' }}
                      >
                        Abrir vista solo lectura
                      </a>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
