export const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+33', label: 'France (+33)' },
  { code: '+81', label: 'Japan (+81)' },
  { code: '+86', label: 'China (+86)' },
];

const COUNTRY_PHONE_RULES = {
  '+91': { pattern: /^\+91[6-9]\d{9}$/, error: 'Enter a valid 10-digit Indian mobile number.' },
  '+1':  { pattern: /^\+1[2-9]\d{9}$/, error: 'Enter a valid 10-digit US/Canada phone number.' },
};

export function normalizeAndValidatePhone(rawPhone, countryCode = '+91') {
  const input = String(rawPhone ?? '').trim();
  const codeInput = String(countryCode ?? '').trim();

  if (!input) {
    return { valid: false, normalized: '', error: 'Phone number is required.' };
  }

  if (/[^0-9+\s().-]/.test(input)) {
    return { valid: false, normalized: '', error: 'Phone number contains invalid characters.' };
  }

  let cleaned = input.replace(/[\s().-]/g, '');
  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2);
  }

  let e164;
  if (cleaned.startsWith('+')) {
    if (cleaned.slice(1).includes('+')) {
      return { valid: false, normalized: '', error: 'Invalid phone number format.' };
    }
    e164 = cleaned;
  } else {
    const cleanCodeDigits = codeInput.replace(/\D/g, '') || '91';
    let nationalDigits = cleaned.replace(/\D/g, '');
    if (nationalDigits.startsWith('0') && nationalDigits.length > 6) {
      nationalDigits = nationalDigits.slice(1);
    }
    const candidateWithCode = `+${cleanCodeDigits}${nationalDigits}`;
    const countryRule = COUNTRY_PHONE_RULES[`+${cleanCodeDigits}`];
    if (countryRule) {
      if (countryRule.pattern.test(candidateWithCode)) {
        e164 = candidateWithCode;
      } else if (
        nationalDigits.startsWith(cleanCodeDigits) &&
        countryRule.pattern.test(`+${nationalDigits}`)
      ) {
        e164 = `+${nationalDigits}`;
      } else {
        e164 = candidateWithCode;
      }
    } else if (
      nationalDigits.startsWith(cleanCodeDigits) &&
      nationalDigits.length >= cleanCodeDigits.length + 8 &&
      nationalDigits.length >= 11 &&
      nationalDigits.length <= 15
    ) {
      e164 = `+${nationalDigits}`;
    } else {
      e164 = candidateWithCode;
    }
  }

  if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a valid international phone number (8–15 digits).',
    };
  }

  for (const [prefix, rule] of Object.entries(COUNTRY_PHONE_RULES)) {
    if (e164.startsWith(prefix) && !rule.pattern.test(e164)) {
      return { valid: false, normalized: '', error: rule.error };
    }
  }

  return { valid: true, normalized: e164, error: '' };
}

export function maskPhone(phone = '') {
  const str = String(phone || '').trim();
  if (!str) return '';
  const digits = str.replace(/\D/g, '');
  if (digits.length <= 4) return str;
  const last4 = digits.slice(-4);
  if (str.startsWith('+')) {
    const prefixLen = digits.startsWith('1') ? 2 : digits.length >= 12 ? 3 : 2;
    const prefix = str.slice(0, prefixLen);
    const hiddenCount = Math.max(4, str.length - prefixLen - 4);
    return `${prefix}${'X'.repeat(hiddenCount)}${last4}`;
  }
  return `${'X'.repeat(Math.max(4, digits.length - 4))}${last4}`;
}
