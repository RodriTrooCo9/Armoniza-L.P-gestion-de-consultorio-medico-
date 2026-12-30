import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdvancedOdontogram } from '@/components/odontograma/AdvancedOdontogram';
import { ObservationViewer } from '@/app/odontograma/observacion/[token]/ObservationViewer';
import { fetchApiHealth, getApiBaseUrl } from '@/lib/api';
import {
  createFictitiousDemoOdontogram,
  CreateOdontogramVersionPayload,
} from '@/lib/odontograma-types';
import { FICTITIOUS_PATIENT_ID } from './msw/handlers';
import { server } from './msw/server';

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

describe('Odontograma Avanzado — Separación estricta RBAC (Observación vs Edición)', () => {
  it('renderiza mode="readonly" sin ningún control de edición y permite inspeccionar el detalle clínico de la pieza 16', () => {
    const fictitiousData = createFictitiousDemoOdontogram();

    const { container } = render(
      <AdvancedOdontogram mode="readonly" data={fictitiousData} />,
    );

    // Badge obligatorio de solo lectura
    expect(screen.getByText('Modo Observación (Solo Lectura)')).toBeInTheDocument();
    expect(container.querySelector('[data-odontogram-mode="readonly"]')).toBeInTheDocument();

    // Seleccionar primero otra pieza (21) y luego hacer clic en pieza 16 para verificar el inspector
    const tooth21Button = screen.getByRole('button', {
      name: /Seleccionar pieza completa Incisivo central \(21\)/i,
    });
    fireEvent.click(tooth21Button);
    expect(screen.getByText('Detalle de Pieza 21')).toBeInTheDocument();

    const tooth16Button = screen.getByRole('button', {
      name: /Seleccionar pieza completa Primer molar \(16\)/i,
    });
    fireEvent.click(tooth16Button);

    const inspector = screen.getByRole('region', {
      name: /Inspector de detalle de pieza dental/i,
    });
    expect(within(inspector).getByText('Detalle de Pieza 16')).toBeInTheDocument();
    expect(within(inspector).getByText('Primer molar (16)')).toBeInTheDocument();
    expect(
      within(inspector).getByText(
        'Resina compuesta fotopolimerizable A2 colocada sin sensibilidad.',
      ),
    ).toBeInTheDocument();

    // CERO controles de edición, guardado o motivo de corrección en el DOM
    expect(
      screen.queryByRole('region', { name: /Editor clínico de odontograma/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Motivo de corrección/i)).not.toBeInTheDocument();
    expect(document.getElementById('correction-reason-input')).toBeNull();
    expect(screen.queryByRole('button', { name: /Aplicar al borrador/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publicar versión/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Generar enlace solo lectura/i }),
    ).not.toBeInTheDocument();
    expect(container.querySelectorAll('form')).toHaveLength(0);
    expect(container.querySelectorAll('input, textarea, select')).toHaveLength(0);
  });

  it('renderiza mode="edit" con paleta de condiciones, correctionReason y botón de publicación invocando onPublishVersion', async () => {
    const fictitiousData = createFictitiousDemoOdontogram();
    const onPublishVersion = jest.fn<Promise<void>, [CreateOdontogramVersionPayload]>(
      async () => undefined,
    );

    render(
      <AdvancedOdontogram
        mode="edit"
        data={fictitiousData}
        onPublishVersion={onPublishVersion}
      />,
    );

    expect(screen.getByText('Modo Profesional / Edición Versionada')).toBeInTheDocument();

    const editorSection = screen.getByRole('region', {
      name: /Editor clínico de odontograma/i,
    });
    expect(within(editorSection).getByText(/Paleta de hallazgos \/ condiciones/i)).toBeInTheDocument();

    // Seleccionar cara Distal de la pieza 16
    const tooth16Distal = screen.getByRole('button', {
      name: /Pieza 16, cara Distal:/i,
    });
    fireEvent.click(tooth16Distal);

    // Seleccionar condición "Caries" en la paleta
    const cariesPaletteBtn = within(editorSection).getByRole('button', { name: 'Caries' });
    fireEvent.click(cariesPaletteBtn);

    // Agregar nota clínica ficticia y aplicar al borrador
    const toothNoteInput = within(editorSection).getByLabelText(/Nota clínica para pieza 16/i);
    fireEvent.change(toothNoteInput, {
      target: { value: 'Lesión cariosa ficticia detectada en cara distal de pieza 16' },
    });

    fireEvent.click(within(editorSection).getByRole('button', { name: /Aplicar al borrador/i }));

    // Completar correctionReason obligatorio para v3 y publicar
    const reasonInput = within(editorSection).getByLabelText(/Motivo de corrección/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Actualización clínica ficticia en control periódico' },
    });

    const publishButton = within(editorSection).getByRole('button', {
      name: /Publicar versión v3/i,
    });
    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(onPublishVersion).toHaveBeenCalledTimes(1);
    });

    const submittedPayload = onPublishVersion.mock.calls[0][0];
    expect(submittedPayload.dentitionType).toBe('PERMANENTE');
    expect(submittedPayload.correctionReason).toBe(
      'Actualización clínica ficticia en control periódico',
    );
    expect(submittedPayload.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          toothCode: '16',
          surface: 'DISTAL',
          conditionCode: 'CARIES',
          notes: 'Lesión cariosa ficticia detectada en cara distal de pieza 16',
        }),
      ]),
    );

    expect(
      await screen.findByText(/Versión v3 publicada e inmutablemente registrada/i),
    ).toBeInTheDocument();
  });
});

describe('ObservationViewer + Simulación API MSW', () => {
  it('carga odontograma sanitizado en modo solo lectura con token válido ficticio vía MSW', async () => {
    const { container } = render(<ObservationViewer token="token-valido-ficticio" />);

    expect(await screen.findByText('Modo Observación (Solo Lectura)')).toBeInTheDocument();
    expect(
      screen.getByText('Paciente Ficticio Observación (CI 0000901-LP)'),
    ).toBeInTheDocument();

    const inspector = screen.getByRole('region', {
      name: /Inspector de detalle de pieza dental/i,
    });
    expect(
      within(inspector).getByText('Restauración estética ficticia en pieza 16 (solo lectura).'),
    ).toBeInTheDocument();

    // Ningún control de edición en vista de usuario final
    expect(screen.queryByLabelText(/Motivo de corrección/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publicar versión/i })).not.toBeInTheDocument();
    expect(container.querySelectorAll('form, input, textarea, select')).toHaveLength(0);
  });

  it('muestra interfaz de error segura cuando el token de observación retorna 401', async () => {
    render(<ObservationViewer token="token-expirado" />);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Enlace de observación no disponible')).toBeInTheDocument();
    expect(
      within(alert).getByText(/El enlace de observación expiró o no es válido/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /Carta dental FDI interactiva/i }),
    ).not.toBeInTheDocument();
  });

  it('responde correctamente en los endpoints simulados de health y versiones de odontograma', async () => {
    const health = await fetchApiHealth();
    expect(health).toEqual({
      status: 'ok',
      database: 'up',
      timestampUtc: '2026-04-15T14:00:00.000Z',
    });

    const versionsRes = await fetch(
      `${getApiBaseUrl()}/odontologia/paciente/${FICTITIOUS_PATIENT_ID}/odontograma/versiones`,
    );
    expect(versionsRes.status).toBe(200);
    const versionsBody = (await versionsRes.json()) as {
      patientId: string;
      versions: Array<{ versionNumber: number }>;
    };
    expect(versionsBody.patientId).toBe(FICTITIOUS_PATIENT_ID);
    expect(versionsBody.versions.map((v) => v.versionNumber)).toEqual([1, 2]);
  });
});
