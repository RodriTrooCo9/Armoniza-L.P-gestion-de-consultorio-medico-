# Backend del consultorio

## Arranque local

Desde este directorio, exporta `DATABASE_URL` con la conexión PostgreSQL y
`JWT_ACCESS_SECRET` con un secreto aleatorio de al menos 32 bytes. Si usas
Docker Compose, configura el secreto en el archivo `.env` local.

```sh
npm ci
npm run prisma:generate
npx prisma migrate deploy
npm run build
npm run start:prod
```

Para inicializar una base sin administradores, exporta
`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME` y `BOOTSTRAP_ADMIN_PASSWORD`, y
ejecuta `npm run auth:provision-admin`. La contraseña debe tener al menos 15
caracteres. Retírala del entorno después de ejecutar el comando. El comando
falla si ya hay un administrador.

## API interna

Las rutas de agenda requieren `Authorization: Bearer <accessToken>`. Login y
renovación devuelven un JWT de acceso y un token de renovación. Cada renovación
invalida ambos tokens anteriores. Cerrar sesión revoca la sesión actual y
cambiar contraseña revoca todas las sesiones de esa cuenta.

| Método y ruta | Campos |
| --- | --- |
| `POST /api/v1/auth/login` | JSON con `email` y `password` |
| `POST /api/v1/auth/refresh` | JSON con `refreshToken` |
| `POST /api/v1/auth/logout` | Bearer activo |
| `PATCH /api/v1/auth/password` | JSON con `currentPassword` y `newPassword` |
| `GET /api/v1/agenda/citas/disponibilidad` | Consulta con `date` (AAAA-MM-DD), `professionalId`, `resourceId` y `duration` en minutos |
| `POST /api/v1/agenda/citas` | JSON con `patientId`, `professionalId`, `resourceId`, `startsAt`, `endsAt` |
| `PATCH /api/v1/agenda/citas/:id/cancelacion` | JSON con `reason` |
| `PATCH /api/v1/agenda/citas/:id/reprogramacion` | JSON con `professionalId`, `resourceId`, `startsAt`, `endsAt` |

La búsqueda ofrece horarios futuros en `America/La_Paz`. Requiere horarios
base activos en `professional_schedules` y devuelve los turnos posibles en
pasos de 15 minutos, anclados al inicio de cada jornada. Si no hay jornada
configurada para ese día, devuelve una lista vacía. El resultado representa
la disponibilidad en el momento de la consulta. Las escrituras vuelven a
comprobar los solapamientos y responden con HTTP 409 ante una reserva en
conflicto.

Agenda comprueba que el paciente esté activo al agendar o reprogramar y que
el profesional asignado sea un usuario activo con rol odontólogo o médico.
Se puede cancelar una cita aunque el paciente haya sido desactivado.
Las escrituras aceptan fechas ISO 8601 con zona y devuelven instantes UTC.
La interfaz puede presentarlos en `America/La_Paz`.

## Pruebas

Usa una base ficticia descartable y asigna su URL a `TEST_DATABASE_URL`.
Aplica la migración y ejecuta las pruebas desde este directorio.

```sh
DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy
npm run lint
npm test -- --runInBand
```

La suite de WhatsApp usa PostgreSQL real, mensajes firmados ficticios y un
sustituto local del envío a Meta. Se puede ejecutar por separado con
`npm test -- --runInBand whatsapp.integration`.

## Piloto de WhatsApp

Ejecuta una sola instancia del backend. Configura en su entorno
`WA_PHONE_NUMBER_ID`, `WA_APP_SECRET`, `WA_ACCESS_TOKEN`, `WA_VERIFY_TOKEN`
y `WA_GRAPH_VERSION` (versión con prefijo v habilitada en tu aplicación).
En Meta registra la URL HTTPS que termina en `/api/v1/whatsapp/webhook`
con el mismo token de verificación y suscribe el campo `messages`.
El POST verifica la firma del cuerpo original y el número de destino.

1. Recepción comprueba la identidad del paciente y la titularidad de su
   teléfono. Una cuenta RECEPCION o ADMIN con Bearer solicita
   `POST /api/v1/whatsapp/autorizaciones` con los UUID `patientId`,
   `professionalId`, `resourceId` y `duration` en minutos para las nuevas
   citas. El teléfono debe ser exclusivo y el paciente debe estar activo.
2. Entrega el código devuelto en persona o por un canal independiente ya
   verificado. El paciente escribe `VERIFICAR 12345678` sustituyendo el
   ejemplo por su código. Vence en cinco minutos o tras tres fallos.
3. Durante diez minutos puede escribir `HORARIOS 2040-01-12` y luego
   `AGENDAR 2040-01-12 09:00`. Para modificar una de sus próximas 20 citas
   usa `CITAS`, `HORARIOS 2040-01-12 1`, `REPROGRAMAR 1 2040-01-12 10:00`
   o `CANCELAR 1`. Al mover una cita se conservan profesional, recurso y
   duración. Los horarios se presentan en hora boliviana.
4. Cada operación requiere `CONFIRMAR` con la clave del resumen en dos
   minutos. `NO` descarta el cambio y `SALIR` cierra la sesión.

La agenda atribuye la creación al empleado que autorizó el acceso y la
auditoría registra el canal y el paciente. Los códigos, las sesiones,
las confirmaciones y el control de duplicados residen en memoria. Un
reinicio requiere emitir otro código. Para confirmar altas, cambios y cancelaciones, el webhook realiza hasta
tres envíos ante fallos de red, HTTP 408, 429 o errores del servidor. Espera
250 y 500 ms antes de reintentar. Tras agotar los intentos responde con HTTP
503. Una reentrega válida del mismo mensaje recupera únicamente el acuse
pendiente. Los duplicados posteriores a un envío exitoso se descartan.

El webhook acepta mensajes con una antigüedad máxima de cinco minutos.
La deduplicación dura diez minutos en la instancia activa. Si Meta acepta un
envío pero se pierde su respuesta, el paciente podría recibir el aviso dos
veces. Puede verificar su reserva mediante CITAS.
