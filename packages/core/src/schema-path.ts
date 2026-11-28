import type { z } from "zod";

type Def = {
  type: string;
  innerType?: z.ZodType;
  element?: z.ZodType;
  shape?: Record<string, z.ZodType>;
  in?: z.ZodType;
  out?: z.ZodType;
};

function def(schema: z.ZodType): Def {
  return (schema as unknown as { _zod: { def: Def } })._zod.def;
}

/** Strips optional, nullable, default, readonly and pipe wrappers. */
export function unwrapSchema(schema: z.ZodType): z.ZodType {
  let current = schema;
  for (let i = 0; i < 20; i++) {
    const d = def(current);
    if (
      (d.type === "optional" ||
        d.type === "nullable" ||
        d.type === "default" ||
        d.type === "readonly" ||
        d.type === "catch") &&
      d.innerType
    ) {
      current = d.innerType;
    } else if (d.type === "pipe" && d.in) {
      current = d.in;
    } else break;
  }
  return current;
}

export function objectShape(schema: z.ZodType): Record<string, z.ZodType> | null {
  const inner = unwrapSchema(schema);
  const d = def(inner);
  if (d.type !== "object") return null;
  return (inner as unknown as { shape: Record<string, z.ZodType> }).shape;
}

export function arrayElement(schema: z.ZodType): z.ZodType | null {
  const inner = unwrapSchema(schema);
  const d = def(inner);
  return d.type === "array" && d.element ? d.element : null;
}

export function schemaType(schema: z.ZodType): string {
  return def(unwrapSchema(schema)).type;
}

/** Resolves a dotted path ("summary.total", "lines.amount") through objects and arrays. */
export function schemaAtPath(schema: z.ZodType, path: string): z.ZodType | null {
  let current: z.ZodType | null = schema;
  for (const segment of path.split(".")) {
    if (!current) return null;
    const element = arrayElement(current);
    if (element) current = element;
    const shape = objectShape(current);
    if (!shape || !(segment in shape)) return null;
    current = shape[segment] ?? null;
  }
  return current;
}

export function schemaHasPath(schema: z.ZodType, path: string): boolean {
  return schemaAtPath(schema, path) !== null;
}

/** Reads a dotted path from a value. */
export function getPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** Returns a copy of `value` with the dotted path set. */
export function setPath<T>(value: T, path: string, next: unknown): T {
  const copy = JSON.parse(JSON.stringify(value ?? {})) as Record<string, unknown>;
  const segments = path.split(".");
  let current: Record<string, unknown> = copy;
  for (const segment of segments.slice(0, -1)) {
    const child = current[segment];
    if (child === null || typeof child !== "object") current[segment] = {};
    current = current[segment] as Record<string, unknown>;
  }
  const last = segments.at(-1);
  if (last) current[last] = next;
  return copy as T;
}
