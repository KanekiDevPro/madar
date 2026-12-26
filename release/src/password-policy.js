export function isValidProvisionPassword(value) {
  return typeof value === 'string' && /^[A-Za-z0-9!@#$%^&*._-]{12,64}$/.test(value) && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}
