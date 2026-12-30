import http from 'k6/http';
import { check, group, sleep } from 'k6';

/**
 * Prueba de carga y rendimiento con k6 (Fase 8 — RNF-06).
 *
 * Objetivos RNF-06:
 * - 50 usuarios virtuales concurrentes (ramp-up -> carga sostenida -> ramp-down)
 * - Tasa de errores HTTP < 1%
 * - p95 < 300 ms en lecturas (`type:read`)
 * - p95 < 500 ms en escrituras (`type:write`)
 *
 * IMPORTANTE: Ejecutar exclusivamente contra entornos locales o de staging con datos 100% ficticios.
 */

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080/api/v1').replace(/\/+$/, '');
const PROFILE = (__ENV.K6_PROFILE || 'full').toLowerCase();

const STAGES_BY_PROFILE = {
  smoke: [
    { duration: '10s', target: 5 },
    { duration: '20s', target: 5 },
    { duration: '10s', target: 0 },
  ],
  full: [
    { duration: '30s', target: 20 },
    { duration: '45s', target: 50 },
    { duration: '2m', target: 50 },
    { duration: '30s', target: 0 },
  ],
};

export const options = {
  stages: STAGES_BY_PROFILE[PROFILE] || STAGES_BY_PROFILE.full,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{type:read}': ['p(95)<300'],
    'http_req_duration{type:write}': ['p(95)<500'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function requireEnv(name) {
  const value = __ENV[name];
  if (!value || !String(value).trim()) {
    throw new Error(
      `Variable de entorno obligatoria faltante: ${name}. Define credenciales ficticias de staging antes de ejecutar k6.`,
    );
  }
  return String(value).trim();
}

function getLaPazDateString(offsetDays = 0) {
  // Bolivia (America/La_Paz) opera en UTC-4 sin cambio de horario de verano.
  const ms = Date.now() - 4 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

function jsonHeaders(token) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function loginAs(email, password, roleLabel) {
  const res = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email, password }),
    {
      headers: jsonHeaders(),
      tags: { type: 'write', endpoint: `auth_login_${roleLabel}` },
    },
  );

  const ok = check(res, {
    [`login ${roleLabel} responde 200`]: (r) => r.status === 200,
    [`login ${roleLabel} devuelve accessToken`]: (r) => Boolean(r.json('accessToken')),
  });

  if (!ok) {
    throw new Error(
      `No se pudo autenticar ${roleLabel} (${email}) contra ${BASE_URL}/auth/login: status=${res.status}`,
    );
  }

  return res.json('accessToken');
}

export function setup() {
  // 1. Verificación inicial de salud
  const healthRes = http.get(`${BASE_URL}/health`, {
    tags: { type: 'read', endpoint: 'health_setup' },
  });
  check(healthRes, {
    'setup health 200': (r) => r.status === 200,
    'setup health status ok': (r) => r.json('status') === 'ok',
  });

  // 2. Autenticación con credenciales ficticias provistas por entorno
  const adminEmail = requireEnv('K6_ADMIN_EMAIL');
  const adminPassword = requireEnv('K6_ADMIN_PASSWORD');
  const odontoEmail = requireEnv('K6_ODONTO_EMAIL');
  const odontoPassword = requireEnv('K6_ODONTO_PASSWORD');

  const adminToken = loginAs(adminEmail, adminPassword, 'admin');
  const odontoToken = loginAs(odontoEmail, odontoPassword, 'odonto');

  // 3. Obtener perfil del odontólogo para consultas de disponibilidad
  const meRes = http.get(`${BASE_URL}/auth/me`, {
    headers: jsonHeaders(odontoToken),
    tags: { type: 'read', endpoint: 'auth_me' },
  });
  const professionalId = __ENV.K6_PROFESSIONAL_ID || (meRes.status === 200 ? meRes.json('id') : null);

  // 4. Resolver o crear un paciente ficticio de prueba para lecturas clínicas
  let patientId = __ENV.K6_PATIENT_ID || null;
  if (!patientId) {
    const patientsRes = http.get(`${BASE_URL}/pacientes?limit=1&offset=0&isActive=true`, {
      headers: jsonHeaders(adminToken),
      tags: { type: 'read', endpoint: 'pacientes_seed_lookup' },
    });
    if (patientsRes.status === 200) {
      const items = patientsRes.json('items');
      if (Array.isArray(items) && items.length > 0 && items[0].id) {
        patientId = items[0].id;
      }
    }
  }

  if (!patientId) {
    const uniqueSuffix = String(Date.now()).slice(-6);
    const createPatientRes = http.post(
      `${BASE_URL}/pacientes`,
      JSON.stringify({
        ci: `9${uniqueSuffix}`,
        ciComplement: 'K6',
        firstName: 'Paciente',
        lastName: `Carga Ficticio ${uniqueSuffix}`,
        birthDate: '1992-05-15',
        sex: 'F',
        phone: `70${uniqueSuffix}`,
        email: `paciente.k6.${uniqueSuffix}@consultorio.test`,
        address: 'Zona Central Ficticia, La Paz',
      }),
      {
        headers: jsonHeaders(adminToken),
        tags: { type: 'write', endpoint: 'pacientes_seed_create' },
      },
    );
    check(createPatientRes, {
      'setup crea paciente ficticio 201': (r) => r.status === 201,
    });
    if (createPatientRes.status === 201) {
      patientId = createPatientRes.json('id');
    }
  }

  // 5. Resolver recurso activo (sillón/consultorio) para endpoint de disponibilidad
  let resourceId = __ENV.K6_RESOURCE_ID || null;
  if (!resourceId) {
    const resourcesRes = http.get(`${BASE_URL}/agenda/recursos?isActive=true`, {
      headers: jsonHeaders(adminToken),
      tags: { type: 'read', endpoint: 'agenda_recursos_lookup' },
    });
    if (resourcesRes.status === 200) {
      const list = resourcesRes.json();
      if (Array.isArray(list) && list.length > 0 && list[0].id) {
        resourceId = list[0].id;
      }
    }
  }

  return {
    adminToken,
    odontoToken,
    patientId,
    professionalId,
    resourceId,
    todayLaPaz: getLaPazDateString(0),
    nextWeekLaPaz: getLaPazDateString(7),
    tomorrowLaPaz: getLaPazDateString(1),
  };
}

export default function (data) {
  group('1. Healthcheck', () => {
    const res = http.get(`${BASE_URL}/health`, {
      tags: { type: 'read', endpoint: 'health' },
    });
    check(res, {
      'health responde 200': (r) => r.status === 200,
      'health database up': (r) => r.json('database') === 'up',
    });
  });

  group('2. Listado de pacientes (administrativo)', () => {
    const res = http.get(`${BASE_URL}/pacientes?limit=20&offset=0&isActive=true`, {
      headers: jsonHeaders(data.adminToken),
      tags: { type: 'read', endpoint: 'pacientes_list' },
    });
    check(res, {
      'pacientes list 200': (r) => r.status === 200,
      'pacientes devuelve items': (r) => Array.isArray(r.json('items')),
    });
  });

  group('3. Agenda: listado de citas y disponibilidad', () => {
    const listRes = http.get(
      `${BASE_URL}/agenda/citas?from=${data.todayLaPaz}&to=${data.nextWeekLaPaz}`,
      {
        headers: jsonHeaders(data.odontoToken),
        tags: { type: 'read', endpoint: 'agenda_citas_list' },
      },
    );
    check(listRes, {
      'agenda citas 200': (r) => r.status === 200,
      'agenda timeZone America/La_Paz': (r) => r.json('timeZone') === 'America/La_Paz',
    });

    if (data.professionalId && data.resourceId) {
      const availRes = http.get(
        `${BASE_URL}/agenda/citas/disponibilidad?professionalId=${data.professionalId}&resourceId=${data.resourceId}&date=${data.tomorrowLaPaz}&duration=30`,
        {
          headers: jsonHeaders(data.odontoToken),
          tags: { type: 'read', endpoint: 'agenda_disponibilidad' },
        },
      );
      check(availRes, {
        'agenda disponibilidad 200': (r) => r.status === 200,
        'agenda disponibilidad devuelve slots': (r) => Array.isArray(r.json('slots')),
      });
    }
  });

  if (data.patientId) {
    group('4. Odontología: lectura y escritura controlada (enlace observación)', () => {
      const odontoRes = http.get(
        `${BASE_URL}/odontologia/paciente/${data.patientId}/odontograma`,
        {
          headers: jsonHeaders(data.odontoToken),
          tags: { type: 'read', endpoint: 'odontograma_read' },
        },
      );
      check(odontoRes, {
        'odontograma read 200': (r) => r.status === 200,
        'odontograma mode EDIT para ODONTOLOGO': (r) => r.json('mode') === 'EDIT',
      });

      // Escritura controlada que ejercita firma HMAC + auditoría append-only sin contaminar pacientes/citas
      if (__ITER % 5 === 0) {
        const linkRes = http.post(
          `${BASE_URL}/odontologia/paciente/${data.patientId}/odontograma/enlace-observacion`,
          JSON.stringify({ expiresInHours: 1 }),
          {
            headers: jsonHeaders(data.odontoToken),
            tags: { type: 'write', endpoint: 'odontograma_observation_link' },
          },
        );
        check(linkRes, {
          'enlace observación 201': (r) => r.status === 201,
          'enlace observación READ_ONLY': (r) => r.json('mode') === 'READ_ONLY',
        });
      }
    });
  }

  group('5. Caja: cierre diario en BOB (America/La_Paz)', () => {
    const closingRes = http.get(
      `${BASE_URL}/caja/cierre-diario?date=${data.todayLaPaz}`,
      {
        headers: jsonHeaders(data.adminToken),
        tags: { type: 'read', endpoint: 'caja_cierre_diario' },
      },
    );
    check(closingRes, {
      'caja cierre-diario 200': (r) => r.status === 200,
      'caja currency BOB': (r) => r.json('currency') === 'BOB',
      'caja timeZone America/La_Paz': (r) => r.json('timeZone') === 'America/La_Paz',
    });
  });

  sleep(1);
}
