'use client';

import React from 'react';
import {
  CONDITION_CATALOG,
  getToothMetadata,
  OdontogramEntry,
  SURFACE_LABELS,
  ToothConditionCode,
  ToothSurface,
} from '@/lib/odontograma-types';
import styles from './odontograma.module.css';

interface ToothSvgProps {
  toothCode: string;
  entries: OdontogramEntry[];
  isSelected: boolean;
  selectedSurface: ToothSurface | null;
  onSelectTooth: (toothCode: string, surface: ToothSurface) => void;
  compact?: boolean;
}

function getSurfaceFill(conditionCode?: ToothConditionCode): string {
  if (!conditionCode || conditionCode === 'SANO') {
    return '#ffffff';
  }
  return CONDITION_CATALOG[conditionCode].color;
}

export function ToothSvg({
  toothCode,
  entries,
  isSelected,
  selectedSurface,
  onSelectTooth,
  compact = false,
}: ToothSvgProps) {
  const meta = getToothMetadata(toothCode);

  const entryBySurface = new Map<ToothSurface, OdontogramEntry>();
  for (const entry of entries) {
    entryBySurface.set(entry.surface, entry);
  }

  const wholeToothEntry = entryBySurface.get('PIEZA_COMPLETA');
  const wholeCondition = wholeToothEntry?.conditionCode;
  const hasNotes = entries.some((item) => Boolean(item.notes && item.notes.trim().length > 0));
  const hasAnyFinding = entries.some((item) => item.conditionCode !== 'SANO');

  // Orientación anatómica FDI según cuadrante (vista clínica frontal del paciente)
  const topSurface: ToothSurface = meta.isUpper ? 'VESTIBULAR' : 'LINGUAL_PALATINA';
  const bottomSurface: ToothSurface = meta.isUpper ? 'LINGUAL_PALATINA' : 'VESTIBULAR';
  const rightSurface: ToothSurface = meta.isRightSide ? 'MESIAL' : 'DISTAL';
  const leftSurface: ToothSurface = meta.isRightSide ? 'DISTAL' : 'MESIAL';
  const centerSurface: ToothSurface = 'OCLUSAL_INCISAL';

  const polygons: Array<{
    surface: ToothSurface;
    points: string;
  }> = [
    { surface: topSurface, points: '8,8 56,8 43,21 21,21' },
    { surface: bottomSurface, points: '21,43 43,43 56,56 8,56' },
    { surface: leftSurface, points: '8,8 21,21 21,43 8,56' },
    { surface: rightSurface, points: '56,8 56,56 43,43 43,21' },
    { surface: centerSurface, points: '21,21 43,21 43,43 21,43' },
  ];

  const svgSize = compact ? 42 : 48;
  const isAbsent = wholeCondition === 'AUSENTE';

  const handleSurfaceKeyDown = (
    event: React.KeyboardEvent<SVGPolygonElement>,
    surface: ToothSurface,
  ) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelectTooth(toothCode, surface);
    }
  };

  const labelButton = (
    <button
      type="button"
      className={styles.toothCodeLabel}
      onClick={() => onSelectTooth(toothCode, 'PIEZA_COMPLETA')}
      aria-label={`Seleccionar pieza completa ${meta.name}`}
      title={`${meta.name} — clic para seleccionar pieza completa`}
    >
      <span>{toothCode}</span>
      {hasNotes && (
        <span
          aria-label="Tiene notas clínicas"
          title="Tiene notas clínicas"
          style={{
            width: 6,
            height: 6,
            borderRadius: '999px',
            backgroundColor: '#2563eb',
            display: 'inline-block',
          }}
        />
      )}
    </button>
  );

  return (
    <div
      className={`${styles.toothButtonWrap} ${
        isSelected ? styles.toothButtonWrapSelected : ''
      }`}
      data-tooth-code={toothCode}
    >
      {meta.isUpper && labelButton}

      <svg
        width={svgSize}
        height={svgSize}
        viewBox="0 0 64 64"
        className={styles.toothSvg}
        role="group"
        aria-label={`Odontograma ${meta.name}`}
      >
        {/* Fondo sutil para piezas con hallazgos */}
        <rect
          x="5"
          y="5"
          width="54"
          height="54"
          rx="8"
          fill={hasAnyFinding ? '#f8fafc' : '#ffffff'}
          stroke={isSelected ? '#2563eb' : '#e2e8f0'}
          strokeWidth={isSelected ? 2 : 1}
        />

        {/* Cinco caras anatómicas clickeables */}
        <g opacity={isAbsent ? 0.42 : 1}>
          {polygons.map(({ surface, points }) => {
            const entry = entryBySurface.get(surface);
            const conditionCode = entry?.conditionCode;
            const conditionDef = conditionCode ? CONDITION_CATALOG[conditionCode] : null;
            const isSurfaceSelected = isSelected && selectedSurface === surface;
            const fill = getSurfaceFill(conditionCode);
            const ariaDesc = conditionDef
              ? `Pieza ${toothCode}, cara ${SURFACE_LABELS[surface]}: ${conditionDef.label}`
              : `Pieza ${toothCode}, cara ${SURFACE_LABELS[surface]}: Sano`;

            return (
              <polygon
                key={surface}
                points={points}
                fill={fill}
                stroke={isSurfaceSelected ? '#1d4ed8' : '#475569'}
                strokeWidth={isSurfaceSelected ? 2.6 : 1.3}
                strokeLinejoin="round"
                className={styles.surfacePolygon}
                role="button"
                tabIndex={0}
                aria-label={ariaDesc}
                aria-pressed={isSurfaceSelected}
                onClick={() => onSelectTooth(toothCode, surface)}
                onKeyDown={(event) => handleSurfaceKeyDown(event, surface)}
              >
                <title>{ariaDesc}</title>
              </polygon>
            );
          })}
        </g>

        {/* Marca visual específica de sellante en cara oclusal */}
        {entryBySurface.get('OCLUSAL_INCISAL')?.conditionCode === 'SELLANTE' && (
          <path
            d="M25 32 L32 25 L39 32 L32 39 Z"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.2"
            pointerEvents="none"
          />
        )}

        {/* Overlays vectoriales para condiciones de pieza completa */}
        {wholeCondition === 'CORONA' && (
          <g pointerEvents="none">
            <rect
              x="6"
              y="6"
              width="52"
              height="52"
              rx="10"
              fill="none"
              stroke="#d97706"
              strokeWidth="4"
            />
            <rect
              x="10.5"
              y="10.5"
              width="43"
              height="43"
              rx="7"
              fill="none"
              stroke="#fbbf24"
              strokeWidth="1.6"
            />
          </g>
        )}

        {wholeCondition === 'ENDODONCIA' && (
          <g pointerEvents="none">
            {meta.isUpper ? (
              <>
                <line
                  x1="32"
                  y1="3"
                  x2="32"
                  y2="34"
                  stroke="#7c3aed"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <polygon points="32,2 26,12 38,12" fill="#7c3aed" />
                <circle cx="32" cy="32" r="4" fill="#7c3aed" stroke="#ffffff" strokeWidth="1.2" />
              </>
            ) : (
              <>
                <line
                  x1="32"
                  y1="30"
                  x2="32"
                  y2="61"
                  stroke="#7c3aed"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <polygon points="32,62 26,52 38,52" fill="#7c3aed" />
                <circle cx="32" cy="32" r="4" fill="#7c3aed" stroke="#ffffff" strokeWidth="1.2" />
              </>
            )}
          </g>
        )}

        {wholeCondition === 'IMPLANTE' && (
          <g pointerEvents="none" stroke="#0e7490" strokeLinecap="round">
            <rect
              x="26"
              y="14"
              width="12"
              height="36"
              rx="4"
              fill="rgba(8, 145, 178, 0.22)"
              strokeWidth="2.2"
            />
            <line x1="23" y1="22" x2="41" y2="20" strokeWidth="2.4" />
            <line x1="23" y1="30" x2="41" y2="28" strokeWidth="2.4" />
            <line x1="23" y1="38" x2="41" y2="36" strokeWidth="2.4" />
            <line x1="25" y1="45" x2="39" y2="44" strokeWidth="2.2" />
          </g>
        )}

        {wholeCondition === 'AUSENTE' && (
          <g pointerEvents="none" stroke="#1e293b" strokeWidth="4.2" strokeLinecap="round">
            <line x1="10" y1="10" x2="54" y2="54" />
            <line x1="54" y1="10" x2="10" y2="54" />
          </g>
        )}

        {wholeCondition === 'EXTRACCION_INDICADA' && (
          <g pointerEvents="none">
            <rect
              x="6"
              y="6"
              width="52"
              height="52"
              rx="8"
              fill="rgba(220, 38, 38, 0.08)"
              stroke="#dc2626"
              strokeWidth="2.2"
              strokeDasharray="4 3"
            />
            <line
              x1="11"
              y1="11"
              x2="53"
              y2="53"
              stroke="#dc2626"
              strokeWidth="3.8"
              strokeDasharray="6 3"
              strokeLinecap="round"
            />
            <line
              x1="53"
              y1="11"
              x2="11"
              y2="53"
              stroke="#dc2626"
              strokeWidth="3.8"
              strokeDasharray="6 3"
              strokeLinecap="round"
            />
          </g>
        )}

        {wholeCondition === 'FRACTURA' && (
          <polyline
            points="14,12 29,24 22,34 40,42 35,53 50,56"
            fill="none"
            stroke="#ea580c"
            strokeWidth="3.2"
            strokeLinejoin="round"
            strokeLinecap="round"
            pointerEvents="none"
          />
        )}

        {wholeCondition === 'PROTESIS_FIJA' && (
          <g pointerEvents="none">
            <line
              x1="4"
              y1={meta.isUpper ? 12 : 52}
              x2="60"
              y2={meta.isUpper ? 12 : 52}
              stroke="#1d4ed8"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <circle cx="14" cy={meta.isUpper ? 12 : 52} r="3.5" fill="#ffffff" stroke="#1d4ed8" strokeWidth="2" />
            <circle cx="50" cy={meta.isUpper ? 12 : 52} r="3.5" fill="#ffffff" stroke="#1d4ed8" strokeWidth="2" />
          </g>
        )}

        {wholeCondition === 'PROTESIS_REMOVIBLE' && (
          <g pointerEvents="none">
            <line
              x1="5"
              y1={meta.isUpper ? 11 : 53}
              x2="59"
              y2={meta.isUpper ? 11 : 53}
              stroke="#9333ea"
              strokeWidth="2.8"
              strokeDasharray="5 3"
            />
            <line
              x1="5"
              y1={meta.isUpper ? 16 : 48}
              x2="59"
              y2={meta.isUpper ? 16 : 48}
              stroke="#9333ea"
              strokeWidth="2.8"
              strokeDasharray="5 3"
            />
          </g>
        )}
      </svg>

      {!meta.isUpper && labelButton}
    </div>
  );
}
