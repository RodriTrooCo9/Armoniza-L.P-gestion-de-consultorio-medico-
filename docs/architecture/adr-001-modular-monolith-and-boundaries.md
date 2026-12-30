# ADR-001: Monolito Modular en Capas, Propiedad de Datos e Inmutabilidad Clínica

## Status
Accepted

## Context
Construimos una aplicación web para un consultorio dental y médico en Bolivia (sede única en v1) con 8 dominios de negocio (`auth-usuarios`, `pacientes`, `agenda`, `historia-clinica`, `odontologia`, `consultas`, `caja`, `auditoria`). Se manejan datos sensibles de salud que exigen privacidad estricta por rol, inmutabilidad histórica y cero solapamientos de agenda, manteniendo baja complejidad operativa.

## Decision
1. **Monolito modular en NestJS** separado del frontend Next.js, organizado por módulos de dominio con capas `Controller → Service → Repository → Prisma/PostgreSQL`.
2. **Propiedad exclusiva de tablas por módulo:** una sola base de datos PostgreSQL, pero cada tabla tiene un único módulo escritor; la comunicación entre módulos ocurre solo mediante `Services` públicos siguiendo un grafo acíclico.
3. **Versionado append-only para datos clínicos y auditoría:** separación entre entidad raíz estable (`clinical_notes`, `odontograms`, `consultations`) y tabla de versiones inmutables (`*_versions`) más `audit_logs` solo inserción.
4. **Anti-solapamiento garantizado en PostgreSQL:** restricciones `EXCLUDE USING gist` sobre `tstzrange(starts_at, ends_at, '[)')` con extensión `btree_gist` para profesional y sillón/consultorio cuando `status <> 'CANCELADA'`.
5. **Adjuntos en volumen local Docker (v1):** almacenamiento en volumen persistente servido únicamente a través de endpoints autenticados y auditados en `historia-clinica`, detrás de una interfaz `StorageAdapter` que permita migrar a S3/MinIO sin tocar lógica de negocio.

## Rationale
- Evita la sobrecarga operativa y de depuración de microservicios en un consultorio de sede única.
- Protege las invariantes críticas (solapamiento concurrente e inmutabilidad clínica) en la base de datos y no solo en memoria de aplicación.
- Mantiene limpio el camino de evolución si en el futuro se requiere extraer un módulo o migrar adjuntos a S3.

## Trade-offs
- Un solo esquema PostgreSQL exige disciplina (y pruebas de arquitectura/lint) para impedir consultas cruzadas entre módulos.
- Las restricciones `EXCLUDE USING gist` requieren una migración SQL personalizada en Prisma (Prisma schema no las expresa nativamente).

## Consequences
- **Positive:** Despliegue simple con Docker Compose, transacciones ACID locales, trazabilidad legal completa, concurrencia segura en agenda.
- **Negative:** Necesidad de mantener migraciones SQL explícitas para `btree_gist` y reglas estrictas de importación entre módulos.
- **Mitigation:** Reglas documentadas en `AGENTS.md` y `.agents/rules/business-and-architecture-rules.md`, más pruebas de integración en Jest sobre PostgreSQL real.
