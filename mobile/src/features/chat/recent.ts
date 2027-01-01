export function recent<Value>(limit: number, make: (key: string) => Value) {
  const kept = new Map<string, Value>()
  return (key: string): Value => {
    const known = kept.get(key)
    if (known !== undefined) {
      kept.delete(key)
      kept.set(key, known)
      return known
    }
    const value = make(key)
    kept.set(key, value)
    if (kept.size > limit) kept.delete(kept.keys().next().value as string)
    return value
  }
}
