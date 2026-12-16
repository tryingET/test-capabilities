import assert from "node:assert/strict";

// Exercise the checked-in schema's specific closed objects, arrays, literals and vocabularies.
export function checkShape(schema, value, key) {
  return check(schema, value, key);
  function check(node, value, key) {
    if (node.$ref) return check(schema.$defs[node.$ref.split("/").at(-1)], value, key);
    if (node.const) return assert.equal(value, node.const, key);
    if (node.enum) return assert.ok(node.enum.includes(value), `${key}: ${value}`);
    const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    if (type === "number" && [node.type].flat().includes("integer"))
      assert.ok(Number.isInteger(value), key);
    else assert.ok([node.type].flat().includes(type), key);

    if (node.minLength) assert.ok(value.length >= node.minLength, key);
    if (type === "array")
      for (const [i, v] of value.entries()) check(node.items, v, `${key}[${i}]`);
    if (type !== "object") return;
    assert.equal(node.additionalProperties, false, key);
    for (const name of node.required ?? []) assert.ok(Object.hasOwn(value, name), `${key}.${name}`);
    for (const [name, nested] of Object.entries(value)) {
      assert.ok(Object.hasOwn(node.properties, name), `${key}.${name}`);
      check(node.properties[name], nested, `${key}.${name}`);
    }
  }
}
