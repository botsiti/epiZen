export const PROPERTY_TYPES = [
  ['auto', 'Automatic'], ['text', 'Text'], ['number', 'Number'],
  ['date', 'Date'], ['checkbox', 'Checkbox'], ['list', 'List'], ['yaml', 'YAML'],
] as const;

export type PropertyType = typeof PROPERTY_TYPES[number][0];

export function propertyType(value: unknown): PropertyType | undefined {
  return PROPERTY_TYPES.find(([key]) => key === value)?.[0];
}

export function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function cellType(value: unknown, preference?: PropertyType): PropertyType {
  if (value !== null && typeof value === 'object' && !stringList(value)) return 'yaml';
  if (stringList(value)) return 'list';
  if (preference && preference !== 'auto' && (preference !== 'list' || value === null || typeof value === 'string')) return preference;
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date';
  return 'text';
}
