import { Invalid } from '../model.ts'

export function emailAddress(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Invalid('Check email')
  }
  const [local = '', domain, extra] = value.trim().split('@')
  if (!domain || extra !== undefined || local.length > 64 ||
      !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) {
    throw new Invalid('Check email')
  }
  return local + '@' + domain.toLowerCase()
}
