import { isDeepStrictEqual } from "node:util";

/**
 * Checks a value against a JSON Schema (2020-12) written in the keyword subset the
 * published replacement-validation schemas use, so tests can hold produced results
 * to the published contract without a validator dependency (AK7903). A keyword
 * outside the subset throws instead of being skipped: a schema that outgrows this
 * checker must fail its test, not pass it vacuously.
 */
const ANNOTATIONS = new Set(["$schema", "$id", "$defs", "title", "description", "default"]);
const ASSERTIONS = new Set([
  "$ref",
  "type",
  "const",
  "enum",
  "required",
  "properties",
  "additionalProperties",
  "items",
  "minLength",
  "minItems",
]);

function typeOf(value) {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "array" : typeof value;
}

function resolveRef(root, ref) {
  if (!ref.startsWith("#/")) {
    throw new Error(`json-schema-subset: only local $ref is supported, got ${ref}`);
  }
  return ref
    .slice(2)
    .split("/")
    .reduce((node, key) => {
      if (node?.[key] === undefined) {
        throw new Error(`json-schema-subset: unresolved $ref ${ref}`);
      }
      return node[key];
    }, root);
}

function assertSupportedNode(schema, where) {
  for (const keyword of Object.keys(schema)) {
    if (!ANNOTATIONS.has(keyword) && !ASSERTIONS.has(keyword)) {
      throw new Error(`json-schema-subset: unsupported keyword ${keyword} at ${where}`);
    }
  }
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
    throw new Error(`json-schema-subset: only additionalProperties false is supported at ${where}`);
  }
  if (schema.type !== undefined && typeof schema.type !== "string") {
    throw new Error(`json-schema-subset: only a single type name is supported at ${where}`);
  }
}

/** Throws unless every node of `schema`, including ones no value reaches, stays in the subset. */
export function assertSupportedSchema(schema, at = "") {
  assertSupportedNode(schema, at || "/");
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    assertSupportedSchema(child, `${at}/properties/${key}`);
  }
  for (const [key, child] of Object.entries(schema.$defs ?? {})) {
    assertSupportedSchema(child, `${at}/$defs/${key}`);
  }
  if (schema.items !== undefined) {
    assertSupportedSchema(schema.items, `${at}/items`);
  }
}

/** Every violation of `schema` by `value`, each prefixed with its JSON pointer; [] when valid. */
export function schemaErrors(schema, value, root = schema, at = "") {
  const where = at || "/";
  assertSupportedNode(schema, where);

  const errors = [];
  if (schema.$ref !== undefined) {
    errors.push(...schemaErrors(resolveRef(root, schema.$ref), value, root, at));
  }
  if (schema.const !== undefined && !isDeepStrictEqual(value, schema.const)) {
    errors.push(
      `${where}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`,
    );
  }
  if (
    schema.enum !== undefined &&
    !schema.enum.some((member) => isDeepStrictEqual(member, value))
  ) {
    errors.push(`${where}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  }
  if (schema.type !== undefined && typeOf(value) !== schema.type) {
    errors.push(`${where}: expected type ${schema.type}, got ${typeOf(value)}`);
    return errors;
  }
  if (
    typeof value === "string" &&
    schema.minLength !== undefined &&
    [...value].length < schema.minLength
  ) {
    errors.push(`${where}: shorter than minLength ${schema.minLength}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${where}: fewer than minItems ${schema.minItems}`);
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => {
        errors.push(...schemaErrors(schema.items, item, root, `${at}/${index}`));
      });
    }
  }
  if (typeOf(value) === "object") {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) {
        errors.push(`${where}: missing required property ${key}`);
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties ?? {}, key)) {
        const property = schema.properties[key];
        errors.push(...schemaErrors(property, child, root, `${at}/${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${where}: unexpected property ${key}`);
      }
    }
  }
  return errors;
}
