export interface PinValidationResult {
  valid: boolean;
  error?: string;
  warnings: string[];
  strength: 'invalid' | 'weak' | 'moderate' | 'strong';
}

const COMMON_WEAK_PINS = new Set([
  '000000',
  '111111',
  '222222',
  '333333',
  '444444',
  '555555',
  '666666',
  '777777',
  '888888',
  '999999',
  '123456',
  '654321',
  '012345',
  '543210',
  '123123',
  '121212',
  '112233',
  '102030',
  '101010',
  '000001',
  '111222',
  '258025',
  '147258',
  '159753',
  '1234567',
  '12345678',
  '87654321',
  '00000000',
  '11111111',
  '12341234',
  '123456789',
  '987654321',
  '1234567890',
]);

function isAllSameDigit(pin: string): boolean {
  return /^(\d)\1+$/.test(pin);
}

function isSequentialDigits(pin: string): boolean {
  if (pin.length < 4) return false;
  let asc = true;
  let desc = true;
  for (let i = 1; i < pin.length; i++) {
    const prev = pin.charCodeAt(i - 1) - 48;
    const curr = pin.charCodeAt(i) - 48;
    if ((prev + 1) % 10 !== curr) asc = false;
    if ((prev + 9) % 10 !== curr) desc = false;
  }
  return asc || desc;
}

function isRepeatingPattern(pin: string): boolean {
  const len = pin.length;
  for (let block = 1; block <= Math.floor(len / 2); block++) {
    if (len % block !== 0) continue;
    const chunk = pin.slice(0, block);
    if (chunk.repeat(len / block) === pin) return true;
  }
  return false;
}

function isPairedRepeat(pin: string): boolean {
  if (pin.length % 2 !== 0) return false;
  for (let i = 0; i < pin.length; i += 2) {
    if (pin[i] !== pin[i + 1]) return false;
  }
  return true;
}

/**
 * Validates a numeric PIN of 6-12 digits, strictly preserving leading zeros.
 * Returns warnings for predictable sequences, repeated digits, or common PINs
 * without inspecting any personal user data.
 */
export function validatePinFormat(rawPin: unknown): PinValidationResult {
  if (typeof rawPin !== 'string') {
    return { valid: false, error: 'PIN must be a string of 6 to 12 digits.', warnings: [], strength: 'invalid' };
  }
  if (rawPin.length === 0) {
    return { valid: false, error: 'PIN cannot be empty.', warnings: [], strength: 'invalid' };
  }
  if (!/^\d+$/.test(rawPin)) {
    return {
      valid: false,
      error: 'PIN must contain only numeric digits (0–9).',
      warnings: [],
      strength: 'invalid',
    };
  }
  if (rawPin.length < 6) {
    return {
      valid: false,
      error: 'PIN must be at least 6 digits (longer PINs of 8–12 digits are recommended).',
      warnings: [],
      strength: 'invalid',
    };
  }
  if (rawPin.length > 12) {
    return {
      valid: false,
      error: 'PIN cannot exceed 12 digits.',
      warnings: [],
      strength: 'invalid',
    };
  }

  const warnings: string[] = [];
  if (isAllSameDigit(rawPin)) {
    warnings.push('Avoid using the same digit repeated across the entire PIN.');
  } else if (isSequentialDigits(rawPin)) {
    warnings.push('Avoid sequential digit patterns such as 123456 or 987654.');
  } else if (isRepeatingPattern(rawPin) || isPairedRepeat(rawPin)) {
    warnings.push('Avoid simple repeating patterns such as 121212, 123123, or 112233.');
  }

  if (COMMON_WEAK_PINS.has(rawPin)) {
    warnings.push('This is a commonly guessed PIN. Choose a less predictable combination.');
  }

  const uniqueDigits = new Set(rawPin.split('')).size;
  if (uniqueDigits <= 2 && warnings.length === 0) {
    warnings.push('Using only two distinct digits makes a PIN significantly easier to guess.');
  }

  if (rawPin.length === 6) {
    warnings.push('A 6-digit PIN has 1 million possibilities; 8–12 digits or an optional vault passphrase provides stronger offline resistance.');
  }

  let strength: PinValidationResult['strength'] = 'moderate';
  if (isAllSameDigit(rawPin) || isSequentialDigits(rawPin) || COMMON_WEAK_PINS.has(rawPin) || uniqueDigits <= 2) {
    strength = 'weak';
  } else if (rawPin.length >= 8 && uniqueDigits >= 5) {
    strength = 'strong';
  }

  return { valid: true, warnings, strength };
}

export function validatePinPair(pin: string, confirmPin: string): PinValidationResult {
  const base = validatePinFormat(pin);
  if (!base.valid) return base;
  if (pin !== confirmPin) {
    return {
      valid: false,
      error: 'PIN confirmation does not match.',
      warnings: base.warnings,
      strength: 'invalid',
    };
  }
  return base;
}

export function formatRecoveryKeyInput(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}
