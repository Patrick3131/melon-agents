// TypeBox's published schemas are JSON objects. Serialize once at the model
// boundary so library-private symbols and TypeScript metadata stay out of Eve.
type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };
export function nativeSchema(schema: object): Record<string, JsonValue> {
  return JSON.parse(JSON.stringify(schema));
}
