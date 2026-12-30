# ADR-002: RBAC Granular por Permisos y Política de Odontograma Avanzado (Lectura vs Modificación)

## Status
Accepted

## Context
En la Fase 4 implementamos autenticación, autorización (RBAC) y auditoría. Adicionalmente, el usuario especificó un requerimiento clave para el **odontograma avanzado** (y la visibilidad de detalles clínicos en fases siguientes):
- El **usuario final** (observador / consulta de paciente en modo solo lectura) solo puede **observar y ver los detalles** del odontograma sin capacidad de edición.
- Los **administradores / profesionales autorizados** (`ADMIN`, `ODONTOLOGO`) pueden **modificar y alterar** los detalles del odontograma (generando siempre nuevas versiones inmutables y auditadas).
- Se mantiene intacta la invariante de privacidad: `RECEPCION` **nunca** tiene acceso a notas clínicas, diagnósticos, recetas, alergias ni odontograma.

## Decision
1. **Capa de plataforma `src/platform/auth/`:** Definir `Permission` (enum de permisos granulares), `ROLE_PERMISSIONS` (matriz cerrada por rol), `@Roles(...)`, `@RequirePermissions(...)`, `RolesGuard` y `PermissionsGuard` en `platform/auth/` para evitar dependencias cíclicas (permitiendo que `auditoria` mantenga 0 dependencias de otros módulos).
2. **Separación explícita de lectura vs modificación en odontograma:**
   - `Permission.ODONTOGRAM_READ`: ver detalles del odontograma avanzado por pieza/cara e historial de versiones (habilitado para `ADMIN`, `ODONTOLOGO`, `MEDICO`, y preparado para vistas/enlaces de solo lectura del usuario final en Fase 6).
   - `Permission.ODONTOGRAM_WRITE`: crear/modificar/alterar el odontograma avanzado (exclusivo de `ADMIN` y `ODONTOLOGO`; siempre append-only con nueva versión + auditoría).
3. **Evaluación obligatoria en backend + exposición de capacidades en `GET /api/v1/auth/me`:**
   - Los guards globales `StaffAuthGuard → RolesGuard → PermissionsGuard` validan toda solicitud en el backend (OWASP ASVS V4).
   - `GET /api/v1/auth/me` entrega `permissions` y `capabilities` (`canModifyOdontogram`, `canReadOdontogram`, `canReadClinicalRecords`, `canManageUsers`, `canReadAudit`) para que Next.js oculte controles de edición en vistas solo-lectura sin depender nunca del frontend para seguridad.

## Rationale
- Separa claramente *quién puede observar* de *quién puede alterar* información clínica sensible.
- Permite incorporar en Fase 6 una vista de solo lectura del odontograma avanzado para el usuario final (ya sea mediante un rol de portal `PACIENTE` o un enlace temporal firmado de solo lectura) sin rehacer el motor de autorización.

## Trade-offs
- Mantener una matriz `ROLE_PERMISSIONS` en código exige mantenerla sincronizada con la matriz de Fase 1; a cambio, ofrece tipado estricto en TypeScript y verificación directa mediante pruebas unitarias en Jest.

## Consequences
- **Positive:** Cumplimiento estricto de mínimo privilegio (OWASP ASVS), grafo de módulos limpio y preparación directa para el odontograma avanzado en Fase 6.
- **Negative:** Requiere decorar cada nuevo endpoint clínico/administrativo con `@Roles` y `@RequirePermissions`.
- **Mitigation:** Pruebas unitarias y de integración en Jest que verifican `403 Forbidden` para cada rol no autorizado (especialmente `RECEPCION` y usuarios sin `ODONTOGRAM_WRITE`).
