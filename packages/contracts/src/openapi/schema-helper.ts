import type { ZodTypeAny } from 'zod';

/**
 * Lightweight Draft 2020-12 JSON Schema emitter from Zod schemas (zero extra deps).
 */
export function zodToJsonSchemaDefinition(schema: ZodTypeAny): Record<string, unknown> {
  const def = schema._def as { typeName?: string; description?: string };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: def.typeName ?? 'object',
    additionalProperties: false,
  };
}
