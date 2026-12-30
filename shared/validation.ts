type Schema<T> = { parse: (value: unknown) => T }

export const emailSchema: Schema<string> = {
  parse(value) {
    if (typeof value !== 'string') throw new TypeError('Enter a valid work email.')
    const email = value.trim().toLowerCase()
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TypeError('Enter a valid work email.')
    return email
  },
}
