# Fase 1: Requerimientos, Casos de Uso y Criterios de Aceptación

**Proyecto:** Sistema Web para Consultorio Dental y Médico (Bolivia)  
**Arquitectura:** Monolito modular en capas (`Controller → Service → Repository → PostgreSQL`), frontend (Next.js) y backend (NestJS) separados.  
**Estado:** Pendiente de aprobación para pasar a Fase 2 (Modelo de Datos).

---

## 1. Alcance y Exclusiones

### En alcance (v1)
- Gestión de 8 módulos de negocio: `auth-usuarios`, `pacientes`, `agenda`, `historia-clinica`, `odontologia`, `consultas`, `caja` y `auditoria`.
- Contexto operativo de Bolivia: moneda en bolivianos (`BOB`), documento de identidad (`CI` y complemento opcional), zona horaria `America/La_Paz` (almacenada en UTC en base de datos) e interfaz en español.
- Seguridad alineada a OWASP Top 10 y OWASP ASVS, con RBAC estricto en backend y trazabilidad de accesos clínicos.

### Fuera de alcance en esta versión
- Facturación electrónica SIAT (Impuestos Nacionales).
- Redis / BullMQ (colas y recordatorios automáticos en segundo plano).
- Gestión de inventario de insumos y vencimientos.
- Portal de autogestión para pacientes.

---

## 2. Actores y Matriz de Permisos (RBAC en Backend)

| Módulo | `ADMIN` | `ODONTOLOGO` | `MEDICO` | `RECEPCION` |
|---|---|---|---|---|
| **auth-usuarios** | CRUD usuarios y roles | Ver/editar su propio perfil y clave | Ver/editar su propio perfil y clave | Ver/editar su propio perfil y clave |
| **pacientes** (datos personales/contacto) | Leer / Crear / Editar / Desactivar | Leer / Crear / Editar | Leer / Crear / Editar | Leer / Crear / Editar |
| **pacientes** (alergias y antecedentes) | Leer (solo si requerido; auditado) | Leer / Crear / Corregir (versionado) | Leer / Crear / Corregir (versionado) | **Sin acceso** |
| **agenda** (sillones/consultorios y citas) | Gestión total | Ver agenda, crear/actualizar citas | Ver agenda, crear/actualizar citas | Gestión de citas y confirmación |
| **historia-clinica** (notas, diagnósticos, recetas, adjuntos) | **Sin acceso por defecto** (o solo metadatos; nunca edición clínica) | Leer / Crear / Corregir (versionado) | Leer / Crear / Corregir (versionado) | **Sin acceso** |
| **odontologia** (odontograma y plan de tratamiento) | Sin acceso clínico | Leer / Crear / Corregir (versionado) | Solo lectura (si historia unificada) | **Sin acceso** |
| **consultas** (plantillas por especialidad) | CRUD plantillas | Leer plantillas / Registrar consultas | Leer plantillas / Registrar consultas | **Sin acceso** |
| **caja** (presupuestos, pagos, deudas, cierre) | Gestión total y reportes | Crear presupuestos / ver estado de pago | Crear presupuestos / ver estado de pago | Crear presupuestos, registrar pagos y cierre diario |
| **auditoria** | Solo lectura y filtrado | Sin acceso | Sin acceso | Sin acceso |

**Decisión de arquitectura:** Los permisos se validan siempre en el backend mediante Guards de NestJS y verificación a nivel de `Service` (denegar por defecto). Además, las respuestas de `pacientes` y `agenda` usan DTOs diferenciados para `RECEPCION` a fin de garantizar que nunca se filtren campos clínicos en el payload JSON.

---

## 3. Requerimientos Funcionales (RF)

### Módulo 1: `auth-usuarios`
- **RF-01 (Autenticación segura):** El sistema debe autenticar usuarios por correo electrónico y contraseña almacenada con hash **Argon2id**, emitiendo tokens JWT de corta duración y refresh tokens rotativos revocables.
- **RF-02 (Gestión de usuarios y roles):** El `ADMIN` puede crear usuarios, asignar un rol (`ADMIN`, `ODONTOLOGO`, `MEDICO`, `RECEPCION`), asignar especialidad/matrícula profesional cuando corresponda y activar/desactivar cuentas (sin borrado físico).
- **RF-03 (Protección contra fuerza bruta):** El sistema debe aplicar límite de intentos de inicio de sesión y bloqueo temporal progresivo ante credenciales inválidas repetidas.
- **RF-04 (Cambio de contraseña y cierre de sesión):** Todo usuario autenticado puede cambiar su contraseña (invalidando sesiones previas) y cerrar sesión revocando su refresh token.

### Módulo 2: `pacientes`
- **RF-05 (Registro y búsqueda de pacientes):** Permitir registrar, editar y buscar pacientes por nombre, apellidos, número de CI o teléfono. Incluye soporte para tutor/responsable en menores de edad.
- **RF-06 (Desactivación lógica):** Los pacientes no se eliminan físicamente; solo pueden marcarse como inactivos para preservar la integridad de historias clínicas y registros de caja.
- **RF-07 (Alergias y antecedentes médicos):** Permitir a profesionales clínicos registrar y actualizar alergias, enfermedades de base y medicación actual, ocultos para el rol `RECEPCION`.
- **RF-08 (Unicidad controlada):** Prevenir duplicados accidentales validando CI (cuando se proporciona) con opción de búsqueda previa antes del alta.

### Módulo 3: `agenda`
- **RF-09 (Gestión de recursos):** El `ADMIN` puede configurar sillones odontológicos, consultorios médicos y horarios base de disponibilidad por profesional.
- **RF-10 (Gestión de citas):** Permitir crear, reprogramar y cambiar el estado de una cita (`PROGRAMADA`, `CONFIRMADA`, `EN_ATENCION`, `ATENDIDA`, `CANCELADA`, `NO_ASISTIO`).
- **RF-11 (Prevención estricta de solapamientos):** El sistema debe impedir dos citas activas (no canceladas) que se superpongan en el tiempo para el **mismo profesional** o para el **mismo sillón/consultorio**, incluso ante solicitudes concurrentes.
- **RF-12 (Vistas de agenda):** Consultar la agenda filtrada por día/semana, profesional, sillón/consultorio y estado, sin exponer notas clínicas.

### Módulo 4: `historia-clinica`
- **RF-13 (Registro clínico):** Los roles `ODONTOLOGO` y `MEDICO` pueden registrar notas de evolución, diagnósticos (texto y código CIE-10 opcional) y recetas asociadas a un paciente (y opcionalmente a una cita).
- **RF-14 (Inmutabilidad y versionado):** Ningún registro clínico puede borrarse ni sobrescribirse. Toda corrección genera una **nueva versión** enlazada a la anterior, conservando la versión previa íntegra junto con autor, fecha/hora (UTC) y motivo de la corrección.
- **RF-15 (Historial de versiones):** Los profesionales clínicos pueden consultar la versión vigente y el historial completo de versiones anteriores de cualquier nota clínica.
- **RF-16 (Archivos adjuntos):** Permitir adjuntar radiografías, fotografías clínicas y documentos PDF validando tipo MIME, firma de archivo y tamaño máximo, con acceso restringido a roles clínicos y descarga auditada.

### Módulo 5: `odontologia`
- **RF-17 (Odontograma interactivo FDI):** Registrar y visualizar el odontograma en SVG con notación FDI (32 piezas permanentes `11–48` y 20 temporales `51–85`), permitiendo marcar hallazgos/tratamientos a nivel de **pieza completa** (ausente, implante, endodoncia, corona, etc.) y por **cara** (`vestibular`, `lingual/palatina`, `mesial`, `distal`, `oclusal/incisal`).
- **RF-18 (Versionado del odontograma):** Cada actualización del odontograma conserva el estado anterior como snapshot/versión histórica con autor y fecha, sin borrado.
- **RF-19 (Plan de tratamiento odontológico):** Registrar procedimientos planificados por pieza/cara, con estado (`PROPUESTO`, `EN_PROCESO`, `COMPLETADO`, `CANCELADO`), profesional responsable y costo estimado en `BOB`.
- **RF-20 (Integración con caja):** Permitir generar un presupuesto en el módulo `caja` a partir de ítems seleccionados del plan de tratamiento, invocando únicamente el servicio público de `caja`.

### Módulo 6: `consultas`
- **RF-21 (Plantillas configurables por especialidad):** El `ADMIN` puede crear y versionar plantillas de formularios por especialidad (ej. Medicina General, Pediatría, Ortodoncia) definiendo secciones y campos tipados (`text`, `textarea`, `number`, `date`, `select`, `multiselect`, `boolean`) y reglas de obligatoriedad.
- **RF-22 (Registro de consulta dinámica):** Los profesionales clínicos pueden llenar y guardar una consulta usando la plantilla activa de su especialidad, validando las respuestas en el backend contra el esquema de esa versión de plantilla.
- **RF-23 (Inmutabilidad y versionado de consultas):** Al igual que la historia clínica, una consulta registrada no se borra; cualquier corrección crea una nueva versión referenciando la versión exacta de plantilla utilizada, con autor y fecha.

### Módulo 7: `caja`
- **RF-24 (Presupuestos):** Crear presupuestos detallados por paciente (ítems, cantidad, precio unitario, descuento opcional y total en `BOB`), ya sea manualmente o a partir de un plan de tratamiento.
- **RF-25 (Pagos parciales y totales):** Registrar pagos contra un presupuesto o cuenta del paciente indicando método de pago (`EFECTIVO`, `QR`, `TRANSFERENCIA`, `TARJETA`), referencia opcional y fecha, actualizando automáticamente el saldo pendiente.
- **RF-26 (Anulación auditada):** Los pagos no se borran; si hubo un error, se registra una anulación/reversión con motivo, autor y fecha (restringida a `ADMIN` o con permiso explícito).
- **RF-27 (Comprobante interno y cierre de caja):** Generar comprobante interno de pago (no fiscal SIAT) y emitir resumen/cierre diario de ingresos por método de pago.

### Módulo 8: `auditoria`
- **RF-28 (Registro automático inmutable):** Registrar en bitácora append-only (sin `UPDATE` ni `DELETE`) los eventos críticos:
  - Autenticación (login exitoso, login fallido, logout, cambio de contraseña, cambios de rol).
  - **Acceso de lectura (`READ`) y creación/corrección (`CREATE`/`CORRECT`) sobre historia clínica, odontograma, consultas y adjuntos.**
  - Operaciones financieras de caja (pagos y anulaciones).
- **RF-29 (Metadatos mínimos de auditoría):** Cada registro incluye `usuarioId`, `rol`, `accion`, `recurso`, `recursoId`, `pacienteId` (si aplica), `fechaHoraUtc`, `ip`, `userAgent` y resumen no sensible del cambio (nunca contraseñas ni tokens).
- **RF-30 (Consulta de auditoría):** El `ADMIN` puede consultar y filtrar eventos de auditoría por rango de fechas, usuario, paciente, módulo y tipo de acción.

---

## 4. Requerimientos No Funcionales (RNF)

- **RNF-01 (Seguridad de credenciales y secretos):** Contraseñas hasheadas con Argon2id. Secretos, claves JWT y credenciales de BD cargados exclusivamente desde variables de entorno; prohibido subir secretos al repositorio.
- **RNF-02 (Cumplimiento OWASP Top 10 / ASVS):** Validación estricta de entrada (`ValidationPipe` con `whitelist` y `forbidNonWhitelisted`), consultas parametrizadas vía Prisma, protección contra CSRF/XSS/headers inseguros (Helmet), CORS restrictivo y escaneo periódico con ZAP en CI.
- **RNF-03 (Integridad y concurrencia):** Garantizar anti-solapamiento de citas a nivel de base de datos PostgreSQL (restricción de exclusión `EXCLUDE USING gist` sobre rangos de tiempo o bloqueo transaccional) y append-only para versiones clínicas y auditoría.
- **RNF-04 (Aislamiento modular):** Comunicación entre módulos exclusivamente mediante sus `Services` públicos. Ningún módulo accede directamente al `Repository` o tablas de otro módulo. Grafo de dependencias acíclico.
- **RNF-05 (Documentación OpenAPI):** Todos los endpoints REST documentados con Swagger/OpenAPI (DTOs, códigos de respuesta y esquemas de seguridad Bearer).
- **RNF-06 (Pruebas y calidad):** Cobertura con Jest (unitarias, mocks e integración con PostgreSQL en Docker), MSW en frontend, Playwright para flujos E2E y k6 para carga (objetivo inicial: p95 < 300 ms en lecturas y < 500 ms en escrituras con 50 usuarios virtuales concurrentes, tasa de error < 1%). Todos los entornos de prueba usarán exclusivamente datos ficticios.
- **RNF-07 (Despliegue y respaldo):** Contenedores reproducibles con Docker y Docker Compose (Next.js, NestJS, PostgreSQL con volumen persistente y proxy Nginx/Caddy con HTTPS). Estrategia documentada de backups cifrados y pruebas de restauración.

---

## 5. Casos de Uso Principales y Criterios de Aceptación

### CU-01: Autenticación y restricción de acceso por rol
- **Actor:** Cualquier usuario (`ADMIN`, `ODONTOLOGO`, `MEDICO`, `RECEPCION`).
- **Criterios de aceptación:**
  - **Dado** un usuario activo con credenciales válidas, **cuando** envía `POST /api/v1/auth/login`, **entonces** recibe tokens válidos y se registra un evento `AUTH_LOGIN_SUCCESS` en auditoría.
  - **Dado** un usuario con rol `RECEPCION` autenticado, **cuando** solicita `GET /api/v1/historia-clinica/paciente/:id` o `GET /api/v1/odontologia/paciente/:id`, **entonces** el backend responde `403 Forbidden` y registra el intento en auditoría.
  - **Dado** un usuario con 5 intentos fallidos consecutivos, **cuando** intenta iniciar sesión nuevamente dentro de la ventana de bloqueo, **entonces** el backend responde `429 Too Many Requests`.

### CU-02: Registro de paciente y separación de datos clínicos
- **Actor:** `RECEPCION`, `ODONTOLOGO`, `MEDICO`.
- **Criterios de aceptación:**
  - **Dado** un usuario `RECEPCION`, **cuando** consulta `GET /api/v1/pacientes/:id`, **entonces** recibe únicamente datos personales y de contacto, sin campos de alergias ni antecedentes.
  - **Dado** un usuario `ODONTOLOGO` o `MEDICO`, **cuando** consulta `GET /api/v1/pacientes/:id`, **entonces** recibe también alergias y antecedentes médicos y se registra el acceso en auditoría.

### CU-03: Agendar cita sin solapamiento
- **Actor:** `RECEPCION`, `ODONTOLOGO`, `MEDICO`, `ADMIN`.
- **Criterios de aceptación:**
  - **Dado** que existe una cita activa para el Dr. A de `10:00` a `10:30` en el Sillón 1, **cuando** se intenta crear otra cita para el Dr. A de `10:15` a `10:45` en el Sillón 2, **entonces** el backend rechaza la solicitud con `409 Conflict` indicando conflicto de profesional.
  - **Dado** el mismo escenario, **cuando** se intenta crear una cita para la Dra. B de `10:15` a `10:45` en el Sillón 1, **entonces** el backend rechaza la solicitud con `409 Conflict` indicando conflicto de sillón/consultorio.
  - **Dado** que la cita original fue marcada como `CANCELADA`, **cuando** se agenda una nueva cita en ese mismo horario y sillón, **entonces** el sistema permite crearla con `201 Created`.
  - **Dado** dos peticiones simultáneas para el mismo profesional y franja horaria, **cuando** se ejecutan concurrentemente, **entonces** solo una responde `201 Created` y la otra `409 Conflict`.

### CU-04: Registro y corrección versionada de historia clínica
- **Actor:** `ODONTOLOGO`, `MEDICO`.
- **Criterios de aceptación:**
  - **Dado** una nota clínica existente (versión 1), **cuando** el profesional envía una corrección con motivo, **entonces** el sistema crea la versión 2 enlazada a la versión 1, marca la versión 2 como vigente y conserva intacta la versión 1 con su autor y fecha originales.
  - **Dado** cualquier rol (incluido `ADMIN`), **cuando** intenta eliminar una nota clínica, **entonces** no existe endpoint de borrado (`404`/`405`) y la base de datos mantiene todas las versiones.
  - **Dado** que un profesional consulta la historia clínica de un paciente, **cuando** el backend entrega los datos, **entonces** se crea un registro `CLINICAL_RECORD_READ` en el módulo `auditoria`.

### CU-05: Actualización de odontograma por pieza y cara + plan de tratamiento
- **Actor:** `ODONTOLOGO`.
- **Criterios de aceptación:**
  - **Dado** un paciente con odontograma inicial, **cuando** el odontólogo marca caries en la cara `oclusal` y `mesial` de la pieza `16` y corona en la pieza `21`, **entonces** el sistema guarda una nueva versión del odontograma con autor y fecha, manteniendo la versión previa consultable.
  - **Dado** un plan de tratamiento con procedimientos para la pieza `16`, **cuando** se solicita generar presupuesto, **entonces** el módulo `odontologia` invoca al servicio de `caja` y devuelve el presupuesto creado sin modificar tablas de `caja` directamente.

### CU-06: Formulario configurable por especialidad y registro de consulta
- **Actor:** `ADMIN` (plantilla), `MEDICO` / `ODONTOLOGO` (consulta).
- **Criterios de aceptación:**
  - **Dado** una plantilla activa de "Medicina General" con campo obligatorio `presionArterial`, **cuando** el médico intenta guardar una consulta sin ese campo, **entonces** el backend rechaza con `400 Bad Request` detallando el error de validación.
  - **Dado** que el `ADMIN` publica una versión 2 de la plantilla agregando nuevos campos, **cuando** se consultan atenciones antiguas creadas con la versión 1, **entonces** las atenciones antiguas conservan intactos sus datos y su referencia a la versión 1.

### CU-07: Presupuesto, pagos parciales y saldo en caja
- **Actor:** `RECEPCION`, `ADMIN`.
- **Criterios de aceptación:**
  - **Dado** un presupuesto aprobado por `1000 BOB`, **cuando** se registra un pago de `400 BOB` en `QR`, **entonces** el saldo pendiente queda en `600 BOB` y el estado pasa a `PARCIALMENTE_PAGADO`.
  - **Dado** un pago mayor al saldo pendiente, **cuando** se intenta registrar, **entonces** el backend rechaza con `400 Bad Request`.
  - **Dado** un cierre diario solicitado para una fecha, **cuando** el usuario consulta el resumen, **entonces** obtiene totales desglosados por método de pago excluyendo pagos anulados.

### CU-08: Consulta de auditoría
- **Actor:** `ADMIN`.
- **Criterios de aceptación:**
  - **Dado** un `ADMIN` autenticado, **cuando** filtra auditoría por `pacienteId` y rango de fechas, **entonces** visualiza en orden cronológico inverso quién leyó o modificó la historia clínica y qué acción realizó.
  - **Dado** un usuario `RECEPCION`, `ODONTOLOGO` o `MEDICO`, **cuando** solicita `GET /api/v1/auditoria`, **entonces** recibe `403 Forbidden`.
