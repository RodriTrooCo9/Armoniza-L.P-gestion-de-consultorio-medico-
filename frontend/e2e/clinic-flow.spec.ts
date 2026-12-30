import { expect, test } from '@playwright/test';

test.describe('Flujo UI Odontograma Avanzado FDI (Datos 100% Ficticios)', () => {
  test('Home -> /odontograma: verifica solo lectura por defecto y publicación de nueva versión en modo profesional', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(
      page.getByRole('heading', { name: 'Sistema de Consultorio Dental y Médico' }),
    ).toBeVisible();

    await page.getByRole('link', { name: /Abrir Odontograma Avanzado FDI/i }).click();
    await expect(page).toHaveURL(/\/odontograma$/);

    // 1. Por defecto: Usuario Final — Solo Observación (CERO controles de edición)
    await expect(page.getByText('Modo Observación (Solo Lectura)')).toBeVisible();
    await expect(page.locator('[data-odontogram-mode="readonly"]')).toBeVisible();
    await expect(
      page.locator('section[aria-label="Editor clínico de odontograma"]'),
    ).toHaveCount(0);
    await expect(page.locator('#correction-reason-input')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Publicar versión/i })).toHaveCount(0);

    // Verificar que al hacer clic en pieza 16 se inspecciona su detalle clínico
    await page
      .getByRole('button', { name: /Seleccionar pieza completa Primer molar \(16\)/i })
      .click();
    await expect(page.getByText('Detalle de Pieza 16')).toBeVisible();

    // Verificar versión inicial v2
    await expect(page.getByText(/Versión mostrada:\s*v2/i)).toBeVisible();

    // 2. Cambiar a Profesional / Admin — Edición
    await page.getByRole('button', { name: /Profesional \/ Admin — Edición/i }).click();
    await expect(page.getByText('Modo Profesional / Edición Versionada')).toBeVisible();
    await expect(page.locator('[data-odontogram-mode="edit"]')).toBeVisible();

    const editor = page.locator('section[aria-label="Editor clínico de odontograma"]');
    await expect(editor).toBeVisible();

    // Seleccionar pieza FDI 15 y aplicar condición + nota ficticia
    await page
      .getByRole('button', { name: /Seleccionar pieza completa Segundo premolar \(15\)/i })
      .click();
    await editor.getByRole('button', { name: 'O/I', exact: true }).click();
    await editor.getByRole('button', { name: 'Caries', exact: true }).click();
    await editor
      .locator('#tooth-note-input')
      .fill('Lesión cariosa ficticia registrada en prueba E2E');
    await editor.getByRole('button', { name: 'Aplicar al borrador' }).click();

    // Completar correctionReason obligatorio y publicar v3
    await editor
      .locator('#correction-reason-input')
      .fill('Actualización clínica ficticia E2E en pieza 15');
    await editor.getByRole('button', { name: /Publicar versión v3/i }).click();

    // Verificar que el contador de versiones incrementa limpiamente a v3 conservando v2 histórica
    await expect(
      page.getByText(/Versión v3 publicada e inmutablemente registrada/i),
    ).toBeVisible();
    await expect(page.getByText(/Versión mostrada:\s*v3/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /v3 \(Vigente\)/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /v2 \(Histórica\)/i })).toBeVisible();
  });
});

test.describe('@fullstack Flujo clínico integral contra Docker Compose', () => {
  test('@fullstack login -> paciente ficticio -> cita -> nota clínica + corrección -> odontograma + enlace observación -> presupuesto + pago parcial', async ({
    page,
    request,
  }) => {
    const apiBase =
      process.env.E2E_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080/api/v1';
    const odontoEmail = process.env.E2E_ODONTO_EMAIL ?? 'odontologo.qa@consultorio.test';
    const odontoPassword = process.env.E2E_ODONTO_PASSWORD;
    const adminEmail = process.env.E2E_ADMIN_EMAIL ?? 'admin.qa@consultorio.test';
    const adminPassword = process.env.E2E_ADMIN_PASSWORD;

    test.skip(
      !odontoPassword || !adminPassword,
      'Defina E2E_ODONTO_PASSWORD y E2E_ADMIN_PASSWORD (entorno staging/Docker Compose) para ejecutar @fullstack.',
    );

    // 1. Verificar salud del backend y PostgreSQL
    const healthRes = await request.get(`${apiBase}/health`);
    expect(healthRes.status()).toBe(200);
    const health = (await healthRes.json()) as { status: string; database: string };
    expect(health.status).toBe('ok');
    expect(health.database).toBe('up');

    // 2. Autenticación de ADMIN y ODONTOLOGO (datos ficticios)
    const adminLoginRes = await request.post(`${apiBase}/auth/login`, {
      data: { email: adminEmail, password: adminPassword },
    });
    expect(adminLoginRes.status()).toBe(200);
    const adminAuth = (await adminLoginRes.json()) as { accessToken: string };
    const adminHeaders = { Authorization: `Bearer ${adminAuth.accessToken}` };

    const odontoLoginRes = await request.post(`${apiBase}/auth/login`, {
      data: { email: odontoEmail, password: odontoPassword },
    });
    expect(odontoLoginRes.status()).toBe(200);
    const odontoAuth = (await odontoLoginRes.json()) as {
      accessToken: string;
      user?: { id: string };
    };
    const odontoHeaders = { Authorization: `Bearer ${odontoAuth.accessToken}` };

    let professionalId = odontoAuth.user?.id;
    if (!professionalId) {
      const meRes = await request.get(`${apiBase}/auth/me`, { headers: odontoHeaders });
      expect(meRes.status()).toBe(200);
      const me = (await meRes.json()) as { id: string };
      professionalId = me.id;
    }

    // 3. Registrar paciente ficticio
    const suffix = Date.now().toString().slice(-6);
    const patientRes = await request.post(`${apiBase}/pacientes`, {
      headers: odontoHeaders,
      data: {
        ci: `99${suffix}`,
        firstName: 'Mateo Ficticio',
        lastName: `Quispe QA ${suffix}`,
        birthDate: '1992-05-14',
        sex: 'M',
        phone: '70000123',
        email: `mateo.qa.${suffix}@consultorio.test`,
        address: 'Av. Demo Ficticia 100, La Paz',
      },
    });
    expect(patientRes.status()).toBe(201);
    const patient = (await patientRes.json()) as { id: string };

    // 4. Asegurar recurso de agenda y agendar cita sin solapamientos
    const resourcesRes = await request.get(`${apiBase}/agenda/recursos`, {
      headers: adminHeaders,
    });
    expect(resourcesRes.status()).toBe(200);
    const resources = (await resourcesRes.json()) as Array<{ id: string; isActive: boolean }>;
    let resourceId = resources.find((r) => r.isActive)?.id;
    if (!resourceId) {
      const createdResourceRes = await request.post(`${apiBase}/agenda/recursos`, {
        headers: adminHeaders,
        data: { name: `Sillón E2E ${suffix}`, type: 'SILLON', isActive: true },
      });
      expect(createdResourceRes.status()).toBe(201);
      const createdResource = (await createdResourceRes.json()) as { id: string };
      resourceId = createdResource.id;
    }

    // Programar cita en una fecha futura determinista dentro de horario laboral (La Paz UTC-4)
    const futureDayOffset = 30 + (Number(suffix) % 60);
    const slotStart = new Date(Date.now() + futureDayOffset * 86_400_000);
    slotStart.setUTCHours(14, 0, 0, 0);
    const slotEnd = new Date(slotStart.getTime() + 30 * 60_000);

    const appointmentRes = await request.post(`${apiBase}/agenda/citas`, {
      headers: odontoHeaders,
      data: {
        patientId: patient.id,
        professionalId,
        resourceId,
        startsAt: slotStart.toISOString(),
        endsAt: slotEnd.toISOString(),
        adminReason: 'Control odontológico E2E ficticio',
      },
    });
    expect(appointmentRes.status()).toBe(201);
    const appointment = (await appointmentRes.json()) as { id: string };

    // 5. Crear nota clínica v1 y corrección inmutable v2
    const noteRes = await request.post(`${apiBase}/historia-clinica/notas`, {
      headers: odontoHeaders,
      data: {
        patientId: patient.id,
        appointmentId: appointment.id,
        noteType: 'EVOLUCION',
        title: 'Evaluación odontológica E2E v1',
        content: 'Registro clínico ficticio inicial en pieza 16.',
        diagnosisCode: 'K02.1',
      },
    });
    expect(noteRes.status()).toBe(201);
    const note = (await noteRes.json()) as { id: string };

    const correctionRes = await request.post(
      `${apiBase}/historia-clinica/notas/${note.id}/correcciones`,
      {
        headers: odontoHeaders,
        data: {
          correctionReason: 'Aclaración diagnóstica ficticia en prueba E2E',
          title: 'Evaluación odontológica E2E v2',
          content: 'Registro clínico ficticio corregido preservando historial append-only.',
          diagnosisCode: 'K02.2',
        },
      },
    );
    expect(correctionRes.status()).toBe(201);

    // 6. Crear versión de odontograma v1 + generar enlace de observación solo lectura y abrirlo en navegador
    const odontoVersionRes = await request.post(
      `${apiBase}/odontologia/paciente/${patient.id}/odontograma/versiones`,
      {
        headers: odontoHeaders,
        data: {
          dentitionType: 'PERMANENTE',
          appointmentId: appointment.id,
          summaryNotes: 'Odontograma inicial E2E ficticio (nota interna).',
          entries: [
            {
              toothCode: '16',
              surface: 'OCLUSAL_INCISAL',
              conditionCode: 'CARIES',
              notes: 'Hallazgo ficticio E2E en pieza 16.',
            },
          ],
        },
      },
    );
    expect(odontoVersionRes.status()).toBe(201);

    const linkRes = await request.post(
      `${apiBase}/odontologia/paciente/${patient.id}/odontograma/enlace-observacion`,
      {
        headers: odontoHeaders,
        data: { expiresInHours: 24 },
      },
    );
    expect(linkRes.status()).toBe(201);
    const linkData = (await linkRes.json()) as { token: string; observationPath: string };
    expect(linkData.token).toBeTruthy();

    await page.goto(`/odontograma/observacion/${encodeURIComponent(linkData.token)}`);
    await expect(page.getByText('Modo Observación (Solo Lectura)')).toBeVisible();
    await expect(page.locator('#correction-reason-input')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Publicar versión/i })).toHaveCount(0);

    // 7. Crear presupuesto en BOB y registrar pago parcial (verificando saldo)
    const budgetRes = await request.post(`${apiBase}/caja/presupuestos`, {
      headers: odontoHeaders,
      data: {
        patientId: patient.id,
        items: [
          {
            description: 'Restauración resina pieza 16 (E2E ficticio)',
            quantity: 1,
            unitPriceBob: 500,
          },
        ],
      },
    });
    expect(budgetRes.status()).toBe(201);
    const budget = (await budgetRes.json()) as { id: string; totalBob: string };
    expect(budget.totalBob).toBe('500.00');

    const paymentRes = await request.post(`${apiBase}/caja/presupuestos/${budget.id}/pagos`, {
      headers: adminHeaders,
      data: {
        amountBob: 200,
        method: 'QR',
        reference: `QR-E2E-${suffix}`,
      },
    });
    expect(paymentRes.status()).toBe(201);
    const paymentMutation = (await paymentRes.json()) as {
      budget: { status: string; paidTotalBob: string; balanceBob: string };
    };
    expect(paymentMutation.budget.status).toBe('PARCIALMENTE_PAGADO');
    expect(paymentMutation.budget.paidTotalBob).toBe('200.00');
    expect(paymentMutation.budget.balanceBob).toBe('300.00');
  });
});
