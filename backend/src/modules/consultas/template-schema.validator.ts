import { BadRequestException } from '@nestjs/common';

export const TEMPLATE_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'multiselect',
  'boolean',
] as const;

export type TemplateFieldType = (typeof TEMPLATE_FIELD_TYPES)[number];

export interface TemplateFieldDefinition {
  key: string;
  label: string;
  type: TemplateFieldType;
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
}

export interface TemplateSectionDefinition {
  id: string;
  title: string;
  fields: TemplateFieldDefinition[];
}

export interface TemplateSchemaDefinition {
  sections: TemplateSectionDefinition[];
}

export interface SchemaValidationIssue {
  field: string;
  code: string;
  message: string;
}

const FIELD_KEY_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|([+-])(\d{2}):(\d{2}))$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function isValidIsoDateString(value: string): boolean {
  const dateOnlyMatch = ISO_DATE_ONLY_REGEX.exec(value);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    return isValidCalendarDate(year, month, day);
  }

  const dateTimeMatch = ISO_DATETIME_REGEX.exec(value);
  if (!dateTimeMatch) {
    return false;
  }

  const year = Number(dateTimeMatch[1]);
  const month = Number(dateTimeMatch[2]);
  const day = Number(dateTimeMatch[3]);
  const hour = Number(dateTimeMatch[4]);
  const minute = Number(dateTimeMatch[5]);
  const second = Number(dateTimeMatch[6]);

  if (!isValidCalendarDate(year, month, day)) {
    return false;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return false;
  }

  if (dateTimeMatch[7]) {
    const offsetHour = Number(dateTimeMatch[8]);
    const offsetMinute = Number(dateTimeMatch[9]);
    if (offsetHour > 23 || offsetMinute > 59) {
      return false;
    }
  }

  return !Number.isNaN(Date.parse(value));
}

function isTemplateFieldType(value: unknown): value is TemplateFieldType {
  return (
    typeof value === 'string' &&
    (TEMPLATE_FIELD_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Valida y normaliza la definición estructural `schemaJson` de una plantilla de especialidad (RF-21).
 * Reglas:
 * - Debe contener `sections` no vacío.
 * - Cada sección requiere `id` único, `title` no vacío y `fields` no vacío.
 * - Cada campo requiere `key` único global en toda la plantilla, `label`, `type` válido y `required` booleano.
 * - `select` y `multiselect` requieren `options` no vacío con valores únicos.
 * - `min` y `max` solo aplican a campos `number` y deben cumplir `min <= max`.
 */
export function validateTemplateSchema(rawSchema: unknown): TemplateSchemaDefinition {
  const errors: SchemaValidationIssue[] = [];

  if (!isPlainObject(rawSchema)) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'El esquema de la plantilla (schemaJson) debe ser un objeto JSON válido',
      errors: [
        {
          field: 'schemaJson',
          code: 'INVALID_SCHEMA',
          message: 'schemaJson debe ser un objeto con la propiedad sections',
        },
      ],
    });
  }

  const rawSections = rawSchema.sections;
  if (!Array.isArray(rawSections) || rawSections.length === 0) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'El esquema de la plantilla debe contener al menos una sección',
      errors: [
        {
          field: 'sections',
          code: 'EMPTY_SECTIONS',
          message: 'sections debe ser un arreglo no vacío',
        },
      ],
    });
  }

  const seenSectionIds = new Set<string>();
  const seenFieldKeys = new Set<string>();
  const normalizedSections: TemplateSectionDefinition[] = [];

  rawSections.forEach((rawSection, sIdx) => {
    const sectionPath = `sections[${sIdx}]`;
    if (!isPlainObject(rawSection)) {
      errors.push({
        field: sectionPath,
        code: 'INVALID_SECTION',
        message: 'Cada sección debe ser un objeto válido',
      });
      return;
    }

    const rawId = typeof rawSection.id === 'string' ? rawSection.id.trim() : '';
    if (!rawId) {
      errors.push({
        field: `${sectionPath}.id`,
        code: 'REQUIRED',
        message: 'Cada sección debe tener un id no vacío',
      });
    } else if (seenSectionIds.has(rawId)) {
      errors.push({
        field: `${sectionPath}.id`,
        code: 'DUPLICATE_SECTION_ID',
        message: `El id de sección "${rawId}" está duplicado`,
      });
    } else {
      seenSectionIds.add(rawId);
    }

    const rawTitle = typeof rawSection.title === 'string' ? rawSection.title.trim() : '';
    if (!rawTitle) {
      errors.push({
        field: `${sectionPath}.title`,
        code: 'REQUIRED',
        message: 'Cada sección debe tener un título no vacío',
      });
    }

    const rawFields = rawSection.fields;
    if (!Array.isArray(rawFields) || rawFields.length === 0) {
      errors.push({
        field: `${sectionPath}.fields`,
        code: 'EMPTY_FIELDS',
        message: 'Cada sección debe definir al menos un campo',
      });
      return;
    }

    const normalizedFields: TemplateFieldDefinition[] = [];

    rawFields.forEach((rawField, fIdx) => {
      const fieldPath = `${sectionPath}.fields[${fIdx}]`;
      if (!isPlainObject(rawField)) {
        errors.push({
          field: fieldPath,
          code: 'INVALID_FIELD',
          message: 'Cada campo debe ser un objeto válido',
        });
        return;
      }

      const key = typeof rawField.key === 'string' ? rawField.key.trim() : '';
      if (!key) {
        errors.push({
          field: `${fieldPath}.key`,
          code: 'REQUIRED',
          message: 'El campo requiere una clave (key) no vacía',
        });
      } else if (!FIELD_KEY_REGEX.test(key)) {
        errors.push({
          field: `${fieldPath}.key`,
          code: 'INVALID_KEY_FORMAT',
          message: `La clave "${key}" debe iniciar con letra y contener solo letras, dígitos, guion o guion bajo`,
        });
      } else if (seenFieldKeys.has(key)) {
        errors.push({
          field: key,
          code: 'DUPLICATE_FIELD_KEY',
          message: `La clave de campo "${key}" está duplicada en la plantilla`,
        });
      } else {
        seenFieldKeys.add(key);
      }

      const label = typeof rawField.label === 'string' ? rawField.label.trim() : '';
      if (!label) {
        errors.push({
          field: key || `${fieldPath}.label`,
          code: 'REQUIRED',
          message: 'Cada campo debe tener una etiqueta (label) no vacía',
        });
      }

      if (!isTemplateFieldType(rawField.type)) {
        errors.push({
          field: key || `${fieldPath}.type`,
          code: 'INVALID_FIELD_TYPE',
          message: `Tipo de campo inválido. Tipos permitidos: ${TEMPLATE_FIELD_TYPES.join(', ')}`,
        });
        return;
      }

      if (typeof rawField.required !== 'boolean') {
        errors.push({
          field: key || `${fieldPath}.required`,
          code: 'INVALID_REQUIRED_FLAG',
          message: 'La propiedad required debe ser booleana (true o false)',
        });
      }

      const normalizedField: TemplateFieldDefinition = {
        key,
        label,
        type: rawField.type,
        required: rawField.required === true,
      };

      // Validación de options
      if (rawField.type === 'select' || rawField.type === 'multiselect') {
        if (!Array.isArray(rawField.options) || rawField.options.length === 0) {
          errors.push({
            field: key || `${fieldPath}.options`,
            code: 'OPTIONS_REQUIRED',
            message: `Los campos de tipo "${rawField.type}" requieren un arreglo options no vacío`,
          });
        } else {
          const seenOptions = new Set<string>();
          const normalizedOptions: string[] = [];
          rawField.options.forEach((opt, oIdx) => {
            const trimmed = typeof opt === 'string' ? opt.trim() : '';
            if (!trimmed) {
              errors.push({
                field: `${key || fieldPath}.options[${oIdx}]`,
                code: 'INVALID_OPTION',
                message: 'Cada opción debe ser una cadena no vacía',
              });
            } else if (seenOptions.has(trimmed)) {
              errors.push({
                field: `${key || fieldPath}.options[${oIdx}]`,
                code: 'DUPLICATE_OPTION',
                message: `La opción "${trimmed}" está duplicada en el campo "${key}"`,
              });
            } else {
              seenOptions.add(trimmed);
              normalizedOptions.push(trimmed);
            }
          });
          normalizedField.options = normalizedOptions;
        }
      } else if (rawField.options !== undefined) {
        errors.push({
          field: key || `${fieldPath}.options`,
          code: 'UNSUPPORTED_OPTIONS',
          message: `La propiedad options solo es válida para campos select o multiselect`,
        });
      }

      // Validación de min y max
      const hasMin = rawField.min !== undefined;
      const hasMax = rawField.max !== undefined;
      if (hasMin || hasMax) {
        if (rawField.type !== 'number') {
          errors.push({
            field: key || fieldPath,
            code: 'UNSUPPORTED_RANGE',
            message: 'Las restricciones min y max solo son válidas para campos de tipo number',
          });
        } else {
          if (hasMin) {
            if (typeof rawField.min !== 'number' || !Number.isFinite(rawField.min)) {
              errors.push({
                field: `${key || fieldPath}.min`,
                code: 'INVALID_MIN',
                message: 'min debe ser un número finito',
              });
            } else {
              normalizedField.min = rawField.min;
            }
          }
          if (hasMax) {
            if (typeof rawField.max !== 'number' || !Number.isFinite(rawField.max)) {
              errors.push({
                field: `${key || fieldPath}.max`,
                code: 'INVALID_MAX',
                message: 'max debe ser un número finito',
              });
            } else {
              normalizedField.max = rawField.max;
            }
          }
          if (
            normalizedField.min !== undefined &&
            normalizedField.max !== undefined &&
            normalizedField.min > normalizedField.max
          ) {
            errors.push({
              field: key || fieldPath,
              code: 'INVALID_RANGE',
              message: `El valor mínimo (${normalizedField.min}) no puede ser mayor que el máximo (${normalizedField.max})`,
            });
          }
        }
      }

      normalizedFields.push(normalizedField);
    });

    normalizedSections.push({
      id: rawId,
      title: rawTitle,
      fields: normalizedFields,
    });
  });

  if (errors.length > 0) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'El esquema de la plantilla contiene errores de validación',
      errors,
    });
  }

  return { sections: normalizedSections };
}

/**
 * Valida dinámicamente en el backend las respuestas (`answersJson`) de una consulta
 * contra el esquema exacto (`schemaJson`) de la versión de plantilla asociada (RF-22, CU-06).
 *
 * - Rechaza claves desconocidas que no pertenezcan a la plantilla.
 * - Verifica obligatoriedad (`required`).
 * - Valida estrictamente tipos (`text`, `textarea`, `number` con `min`/`max`, ISO `date`,
 *   `boolean`, `select`/`multiselect` contra `options`).
 */
export function validateAnswersAgainstSchema(
  schema: TemplateSchemaDefinition,
  rawAnswers: unknown,
): Record<string, unknown> {
  if (!isPlainObject(rawAnswers)) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Las respuestas de la consulta (answersJson) deben ser un objeto JSON',
      errors: [
        {
          field: 'answersJson',
          code: 'INVALID_ANSWERS',
          message: 'answersJson debe ser un objeto clave-valor',
        },
      ],
    });
  }

  const fieldMap = new Map<string, TemplateFieldDefinition>();
  for (const section of schema.sections) {
    for (const field of section.fields) {
      fieldMap.set(field.key, field);
    }
  }

  const errors: SchemaValidationIssue[] = [];
  const validatedAnswers: Record<string, unknown> = {};

  // 1. Rechazar claves desconocidas
  for (const key of Object.keys(rawAnswers)) {
    if (!fieldMap.has(key)) {
      errors.push({
        field: key,
        code: 'UNKNOWN_FIELD',
        message: `El campo "${key}" no está definido en la versión de plantilla utilizada`,
      });
    }
  }

  // 2. Validar cada campo definido en el esquema
  for (const field of fieldMap.values()) {
    const rawValue = rawAnswers[field.key];

    if (rawValue === undefined || rawValue === null) {
      if (field.required) {
        errors.push({
          field: field.key,
          code: 'REQUIRED',
          message: `El campo obligatorio "${field.label}" (${field.key}) es requerido`,
        });
      }
      continue;
    }

    switch (field.type) {
      case 'text':
      case 'textarea': {
        if (typeof rawValue !== 'string') {
          errors.push({
            field: field.key,
            code: 'INVALID_TYPE',
            message: `El campo "${field.label}" (${field.key}) debe ser texto`,
          });
          break;
        }
        const trimmed = rawValue.trim();
        if (field.required && trimmed.length === 0) {
          errors.push({
            field: field.key,
            code: 'REQUIRED',
            message: `El campo obligatorio "${field.label}" (${field.key}) no puede estar vacío`,
          });
          break;
        }
        validatedAnswers[field.key] = trimmed;
        break;
      }

      case 'number': {
        if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
          errors.push({
            field: field.key,
            code: 'INVALID_TYPE',
            message: `El campo "${field.label}" (${field.key}) debe ser un número válido`,
          });
          break;
        }
        if (field.min !== undefined && rawValue < field.min) {
          errors.push({
            field: field.key,
            code: 'MIN_VALUE',
            message: `El campo "${field.label}" (${field.key}) debe ser mayor o igual a ${field.min}`,
          });
          break;
        }
        if (field.max !== undefined && rawValue > field.max) {
          errors.push({
            field: field.key,
            code: 'MAX_VALUE',
            message: `El campo "${field.label}" (${field.key}) debe ser menor o igual a ${field.max}`,
          });
          break;
        }
        validatedAnswers[field.key] = rawValue;
        break;
      }

      case 'date': {
        if (typeof rawValue !== 'string' || !isValidIsoDateString(rawValue.trim())) {
          errors.push({
            field: field.key,
            code: 'INVALID_DATE',
            message: `El campo "${field.label}" (${field.key}) debe ser una fecha ISO válida (YYYY-MM-DD o ISO-8601)`,
          });
          break;
        }
        validatedAnswers[field.key] = rawValue.trim();
        break;
      }

      case 'boolean': {
        if (typeof rawValue !== 'boolean') {
          errors.push({
            field: field.key,
            code: 'INVALID_TYPE',
            message: `El campo "${field.label}" (${field.key}) debe ser booleano (true o false)`,
          });
          break;
        }
        validatedAnswers[field.key] = rawValue;
        break;
      }

      case 'select': {
        if (typeof rawValue !== 'string') {
          errors.push({
            field: field.key,
            code: 'INVALID_TYPE',
            message: `El campo "${field.label}" (${field.key}) debe ser una cadena de texto`,
          });
          break;
        }
        const trimmed = rawValue.trim();
        if (field.required && trimmed.length === 0) {
          errors.push({
            field: field.key,
            code: 'REQUIRED',
            message: `El campo obligatorio "${field.label}" (${field.key}) es requerido`,
          });
          break;
        }
        if (!field.options?.includes(trimmed)) {
          errors.push({
            field: field.key,
            code: 'INVALID_OPTION',
            message: `Valor "${trimmed}" inválido para "${field.label}" (${field.key}). Opciones permitidas: ${(field.options ?? []).join(', ')}`,
          });
          break;
        }
        validatedAnswers[field.key] = trimmed;
        break;
      }

      case 'multiselect': {
        if (!Array.isArray(rawValue)) {
          errors.push({
            field: field.key,
            code: 'INVALID_TYPE',
            message: `El campo "${field.label}" (${field.key}) debe ser una lista de opciones`,
          });
          break;
        }
        if (field.required && rawValue.length === 0) {
          errors.push({
            field: field.key,
            code: 'REQUIRED',
            message: `El campo obligatorio "${field.label}" (${field.key}) requiere al menos una opción`,
          });
          break;
        }
        const allowed = new Set(field.options ?? []);
        const invalidItems: string[] = [];
        const normalizedValues: string[] = [];
        const seenValues = new Set<string>();

        for (const item of rawValue) {
          if (typeof item !== 'string' || !allowed.has(item.trim())) {
            invalidItems.push(String(item));
          } else {
            const clean = item.trim();
            if (!seenValues.has(clean)) {
              seenValues.add(clean);
              normalizedValues.push(clean);
            }
          }
        }

        if (invalidItems.length > 0) {
          errors.push({
            field: field.key,
            code: 'INVALID_OPTION',
            message: `Opciones inválidas en "${field.label}" (${field.key}): ${invalidItems.join(', ')}`,
          });
          break;
        }
        validatedAnswers[field.key] = normalizedValues;
        break;
      }
    }
  }

  if (errors.length > 0) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Las respuestas de la consulta no cumplen con el esquema de la plantilla',
      errors,
    });
  }

  return validatedAnswers;
}
