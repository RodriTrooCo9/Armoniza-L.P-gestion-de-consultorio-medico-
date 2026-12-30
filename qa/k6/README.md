# Pruebas de Carga y Rendimiento con k6 (Fase 8 — RNF-06)

Script de carga para validar los objetivos de rendimiento del sistema del Consultorio Dental y Médico (Bolivia) sobre un entorno **local o de staging con datos 100% ficticios**.

> **Advertencia:** Nunca ejecutar contra producción ni usar credenciales o datos de pacientes reales.

---

## 1. Objetivos y Umbrales (RNF-06)

| Métrica k6 | Umbral | Descripción |
|---|---|---|
| `http_req_failed` | `rate<0.01` (< 1%) | Tasa global de errores HTTP |
| `http_req_duration{type:read}` | `p(95)<300` (< 300 ms) | Percentil 95 de lecturas (`health`, `pacientes`, `agenda`, `odontograma`, `cierre-diario`) |
| `http_req_duration{type:write}` | `p(95)<500` (< 500 ms) | Percentil 95 de escrituras (`auth/login`, semilla de paciente, emisión de enlace de observación auditado) |
| Concurrencia | Hasta **50 VUs** | Ramp-up (20 → 50 VUs), meseta sostenida (2m a 50 VUs) y ramp-down |

---

## 2. Variables de Entorno

| Variable | Obligatoria | Valor por defecto | Descripción |
|---|---|---|---|
| `BASE_URL` | No | `http://localhost:8080/api/v1` | URL base del API tras Caddy o NestJS |
| `K6_ADMIN_EMAIL` | **Sí** | — | Correo ficticio de cuenta `ADMIN` en staging (ej. `admin@consultorio.test`) |
| `K6_ADMIN_PASSWORD` | **Sí** | — | Contraseña de la cuenta `ADMIN` de staging |
| `K6_ODONTO_EMAIL` | **Sí** | — | Correo ficticio de cuenta `ODONTOLOGO` en staging (ej. `odonto@consultorio.test`) |
| `K6_ODONTO_PASSWORD` | **Sí** | — | Contraseña de la cuenta `ODONTOLOGO` de staging |
| `K6_PROFILE` | No | `full` | `full` (50 VUs RNF-06) o `smoke` (5 VUs rápido) |
| `K6_PATIENT_ID` | No | Auto-detectado / creado | UUID de un paciente ficticio activo para pruebas de odontograma |
| `K6_PROFESSIONAL_ID` | No | Auto-detectado (`/auth/me`) | UUID del profesional para `agenda/citas/disponibilidad` |
| `K6_RESOURCE_ID` | No | Auto-detectado (`/agenda/recursos`) | UUID de sillón/consultorio activo |

---

## 3. Ejecución

### Opción A: Con `k6` instalado localmente

```bash
export BASE_URL="http://localhost:8080/api/v1"
export K6_ADMIN_EMAIL="admin@consultorio.test"
export K6_ADMIN_PASSWORD="ClaveFicticiaAdmin2026!"
export K6_ODONTO_EMAIL="odonto@consultorio.test"
export K6_ODONTO_PASSWORD="ClaveFicticiaOdonto2026!"

# Perfil completo RNF-06 (50 VUs)
k6 run qa/k6/clinic-load.js

# Perfil rápido de verificación (5 VUs)
K6_PROFILE=smoke k6 run qa/k6/clinic-load.js
```

### Opción B: Con Docker (`grafana/k6`)

Si los servicios corren en Docker Compose (`consultorio_net`), usar `http://proxy:80/api/v1` dentro de la red o `host.docker.internal:8080/api/v1` desde el host:

```bash
docker run --rm -i \
  --network host \
  -e BASE_URL="http://localhost:8080/api/v1" \
  -e K6_ADMIN_EMAIL="admin@consultorio.test" \
  -e K6_ADMIN_PASSWORD="ClaveFicticiaAdmin2026!" \
  -e K6_ODONTO_EMAIL="odonto@consultorio.test" \
  -e K6_ODONTO_PASSWORD="ClaveFicticiaOdonto2026!" \
  -v "$(pwd)/qa/k6:/scripts:ro" \
  grafana/k6:latest run /scripts/clinic-load.js
```

Para exportar resumen JSON en CI/CD:

```bash
k6 run --summary-export=qa/k6/summary.json qa/k6/clinic-load.js
```

---

## 4. Checklist de Análisis de Cuellos de Botella

Si alguno de los umbrales (`p(95) < 300 ms` en lecturas o `< 500 ms` en escrituras) se degrada bajo 50 VUs, revisar en orden:

1. **CPU y Memoria de Contenedores (`docker stats`):**
   - Ejecutar `docker stats --no-stream consultorio_backend consultorio_postgres consultorio_proxy consultorio_frontend`.
   - Verificar si Argon2id (`POST /auth/login`) satura CPU durante ráfagas de inicio de sesión simultáneas.
   - Comprobar picos de heap de Node.js en `consultorio_backend` o presión de memoria/buffers en `consultorio_postgres`.
2. **PostgreSQL `pg_stat_statements`:**
   - Habilitar/consultar consultas más costosas por tiempo promedio y total:
     ```sql
     SELECT calls,
            round(mean_exec_time::numeric, 2) AS mean_ms,
            round(total_exec_time::numeric, 2) AS total_ms,
            rows,
            left(query, 120) AS query_sample
     FROM pg_stat_statements
     ORDER BY mean_exec_time DESC
     LIMIT 15;
     ```
   - Verificar con `EXPLAIN (ANALYZE, BUFFERS)` el uso de índices en:
     - `audit_logs` (`created_at`, `patient_id`, `module`)
     - `appointments` (restricciones GiST `ex_appointments_no_overlap_*` e índice por `starts_at`)
     - `patients` (búsquedas por `last_name`, `first_name`, `ci`)
     - `payments` (`paid_at` para `cierre-diario`)
3. **Slow Query Logs en PostgreSQL:**
   - Activar en staging `log_min_duration_statement = 200` (ms) para capturar consultas lentas reales durante la meseta de 50 VUs y revisar con `docker compose logs postgres | grep "duration:"`.
4. **Pool de Conexiones Prisma y Contención de Escritura:**
   - Confirmar `connection_limit` adecuado en `DATABASE_URL` y revisar `pg_stat_activity` para detectar conexiones `idle in transaction` o esperas de locks (`wait_event_type = 'Lock'`).
5. **Proxy Caddy y Compresión:**
   - Verificar logs de Caddy (`docker compose logs proxy`) ante timeouts `502`/`504` o saturación de sockets entre `proxy` y `backend:3001`.
