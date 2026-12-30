# Verificación del primer piloto de WhatsApp

El objetivo es decidir si el consultorio puede iniciar una prueba supervisada con un número de prueba de Meta. El alcance incluye autenticación del personal, identidad del paciente y gestión de citas. Este documento complementa los requisitos de la Fase 1.

## Preparación

- Usar una instancia del backend y una base PostgreSQL descartable. Seguir las [instrucciones de pruebas](../backend/README.md#pruebas).
- Crear dos pacientes ficticios A y B con teléfonos distintos, una cuenta de recepción, dos profesionales activos y dos sillones. Configurar horarios en America/La_Paz. Reservar una cita futura para B.
- Registrar fecha, entorno, caso, resultado esperado y observado, responsable y evidencia. Ocultar teléfonos, códigos, credenciales y tokens. Marcar cada caso como aprobado, fallido o pendiente.

## Verificación local

| Caso | Acción | Criterio de aceptación |
|---|---|---|
| 01 · Instalación | Compilar, comprobar tipos, aplicar migraciones a una base vacía y ejecutar Jest | Todos los comandos terminan correctamente y pasan los límites de arquitectura. |
| 02 · Personal | Solicitar códigos sin sesión, con una cuenta clínica, con recepción y con administración | Solo RECEPCION y ADMIN autorizados pueden emitirlos. Una sesión revocada pierde acceso. |
| 03 · Webhook | Enviar mensajes con firma incorrecta, número de destino distinto y fecha vencida | Ninguno revela información ni cambia la agenda. |
| 04 · Identidad | Probar el código de A desde B, tres errores consecutivos, código vencido, teléfono compartido y paciente inactivo | Se rechaza el acceso. El código válido funciona una vez desde el número registrado en cinco minutos. |
| 05 · Titularidad | Consultar CITAS desde A, intentar seleccionar la cita de B y enviar la confirmación de A desde B | Solo aparecen citas propias. La cita de B conserva titular, horario y estado. |
| 06 · Reserva | Consultar horarios, elegir uno libre, descartar y volver a solicitarlo | La hora corresponde a Bolivia. Solo la confirmación válida crea una cita para A. |
| 07 · Cambio | Reprogramar y cancelar una cita propia. Repetir con una cita modificada por recepción después del resumen | El cambio válido conserva el titular. La cancelación libera el horario. Una confirmación antigua no sobrescribe cambios. |
| 08 · Concurrencia | Hacer competir recepción y WhatsApp por el mismo profesional y luego por el mismo sillón | Solo una reserva se guarda por franja. Si el cambio falla, la cita original se conserva. |
| 09 · Reintentos | Repetir mensaje y confirmación, esperar dos minutos para confirmar, diez para usar la sesión y probar SALIR | Cada operación se ejecuta como máximo una vez. Las claves y sesiones vencidas se rechazan. |
| 10 · Recuperación | Reiniciar el backend con una confirmación pendiente y simular una respuesta rechazada por Meta tras guardar | Al reiniciar se exige otra verificación. CITAS permite comprobar lo guardado sin repetir la operación. |
| 11 · Auditoría y privacidad | Revisar mensajes, respuestas y eventos de autenticación y agenda | Se identifican el canal y la operación. Ningún mensaje de agenda expone datos clínicos, claves de acceso del personal ni información de terceros. |

## Prueba supervisada con Meta

Después de aprobar la verificación local y recibir autorización para la siguiente fase, configurar HTTPS y el número de prueba según la [guía del piloto](../backend/README.md#piloto-de-whatsapp). Usar dos remitentes de prueba autorizados y fichas ficticias. Recepción entrega los códigos por un canal independiente y contrasta cada operación con la agenda. Repetir los casos 04 a 09 y registrar por separado la recepción del mensaje, el cambio en PostgreSQL y la entrega de la respuesta al teléfono.

## Decisión de cierre

El responsable técnico adjunta los resultados y recepción valida los horarios y mensajes. Cualquier acceso ajeno, fuga clínica, doble reserva, cambio sin confirmación o pérdida de cita bloquea el avance. Si hay casos pendientes, registrar la causa y repetirlos antes de cerrar la etapa correspondiente. La autorización para usar el número de prueba y la aprobación para atender pacientes reales son decisiones separadas.

## Resultado de la verificación local ampliada

Compilación NestJS, comprobación de tipos y migración desde una base vacía correctas. PostgreSQL 17 descartable, datos ficticios y envío simulado. Jest aprobó 135 pruebas de 22 suites. La [suite de WhatsApp](../backend/test/whatsapp.integration.spec.ts) pasó de 5 a 16 casos. Para reproducirla, seguir la [preparación del backend](../backend/README.md#pruebas) y ejecutar `npm test -- --runInBand whatsapp.integration`.

| Casos | Evidencia local |
|---|---|
| 01 a 03 | Pasaron instalación del esquema, roles, revocación, firma, destino y antigüedad del mensaje. Se usaron las dependencias instaladas. |
| 04 a 06 | Se rechazaron códigos vencidos y reutilizados, teléfonos compartidos o modificados y acceso a citas ajenas. Descartar una reserva con NO impidió confirmarla después. |
| 07 y 08 | Al competir recepción y el webhook por profesional o sillón se guardó una sola reserva. Si recepción ocupó el destino, se conservó el horario original. Una cancelación antigua no sobrescribió un cambio posterior. |
| 09 | Se comprobaron mensajes duplicados, salida y vencimientos del código, de la confirmación y de la sesión mediante reloj simulado. |
| 10 | Al reconstruir la aplicación Nest con la misma base se perdió la confirmación y se conservó la cita. Tras simular un fallo de envío, repetir el mensaje no duplicó la reserva. CITAS permitió consultarla. |
| 11 | Se verificaron cinco eventos del canal y se buscaron marcadores ficticios de alergia y motivo administrativo, claves e identificadores ajenos en eventos y respuestas. Pasaron las comprobaciones. |

**Reintentos comprobados.** Se simuló una interrupción al enviar el acuse después de agendar, reprogramar y cancelar. Cada operación generó un único evento. Tras tres errores de envío, dos reentregas concurrentes del mismo mensaje produjeron un único reenvío del acuse pendiente y una sola reserva. El estado temporal se pierde al reiniciar la instancia.

**Dependencias.** Tras actualizar las dependencias y archivos de bloqueo, las auditorías completas de npm de backend y frontend informaron cero avisos. Siguen pendientes la revisión de los mensajes por recepción y la prueba autorizada con Meta en teléfonos de prueba.
