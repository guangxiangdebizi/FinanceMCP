type Schema = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const TYPE_CHECKS: Readonly<Record<string, (value: unknown) => boolean>> = {
  string: value => typeof value === 'string',
  number: value => typeof value === 'number' && Number.isFinite(value),
  integer: value => Number.isInteger(value),
  boolean: value => typeof value === 'boolean',
  array: Array.isArray,
  object: isRecord,
  null: value => value === null,
};

/** Blank strings and empty lists count as missing unless the schema opts into empty lists. */
export function isBlank(value: unknown): boolean {
  return value === undefined
    || value === null
    || (typeof value === 'string' && value.trim() === '')
    || (Array.isArray(value) && (value.length === 0 || value.every(isBlank)));
}

/**
 * Validates the JSON Schema subset that MCP tool inputs use. Undeclared
 * properties are rejected even when the schema stays silent about them,
 * because a misspelled filter would otherwise be ignored without a trace.
 * `pattern` is not evaluated: the schema comes from a remote server.
 */
export function validateAgainstSchema(value: unknown, schema: Schema, path = ''): string[] {
  const label = path || '参数';
  const types = [schema.type].flat().filter((type): type is string => typeof type === 'string');
  if (types.length > 0 && !types.some(type => TYPE_CHECKS[type]?.(value) ?? true)) {
    return [`${label} 类型应为 ${types.join(' 或 ')}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return [`${label} 取值应为 ${schema.enum.slice(0, 20).join('、')}`];
  }

  const errors: string[] = [];
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${label} 不能小于 ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${label} 不能大于 ${schema.maximum}`);
  }
  if (Array.isArray(value) && isRecord(schema.items)) {
    const items = schema.items;
    value.forEach((item, index) => errors.push(...validateAgainstSchema(item, items, `${label}[${index}]`)));
  }
  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : undefined;
    const prefix = path ? `${path}.` : '';
    const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
    for (const name of required) {
      const property = properties?.[name];
      const item = value[name];
      if (Object.hasOwn(value, name) && Array.isArray(item) && item.length === 0
        && isRecord(property) && property.type === 'array' && property.minItems === 0) continue;
      if (!Object.hasOwn(value, name) || isBlank(value[name])) errors.push(`缺少必填参数 ${prefix}${name}`);
    }
    for (const [name, item] of Object.entries(value)) {
      const property = properties && Object.hasOwn(properties, name) ? properties[name] : undefined;
      if (properties && property === undefined) {
        errors.push(`不存在参数 ${prefix}${name}，可用参数：${Object.keys(properties).join('、') || '无'}`);
      } else if (isRecord(property) && !(required.includes(name) && isBlank(item))) {
        errors.push(...validateAgainstSchema(item, property, `${prefix}${name}`));
      }
    }
  }
  return errors;
}
