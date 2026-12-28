// Board and tool payloads are JSON data. Key insertion order must not imply
// a new result or a changed route. Array order still carries tactical meaning.
export function canonical(value) {
  return JSON.stringify(value, (_key,item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]])) : item);
}
