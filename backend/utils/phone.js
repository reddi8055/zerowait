const COUNTRY_PHONE_RULES = {
  '+91': { label: 'India (+91)', pattern: /^\+91[6-9]\d{9}$/, error: 'Enter a valid 10-digit Indian mobile number.' },
  '+1':  { label: 'US / Canada (+1)', pattern: /^\+1[2-9]\d{9}$/, error: 'Enter a valid 10-digit US/Canada phone number.' },
};

/**
 * Normalizes a phone number (with optional countryCode) to E.164 format (+<digits>)
 * and validates international length and structure.
 * Note: Format validation does NOT verify phone ownership (no OTP flow).
 */
export function normalizeAndValidatePhone(rawPhone, countryCode = '') {
  const input = String(rawPhone ?? '').trim();
  const codeInput = String(countryCode ?? '').trim();

  if (!input) {
    return { valid: false, normalized: '', error: 'Phone number is required.' };
  }

  // Reject characters outside digits, +, spaces, hyphens, parentheses, and dots
  if (/[^0-9+\s().-]/.test(input) || (codeInput && /[^0-9+\s-]/.test(codeInput))) {
    return { valid: false, normalized: '', error: 'Phone number contains invalid characters.' };
  }

  let cleaned = input.replace(/[\s().-]/g, '');
  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2);
  }

  let e164 = '';
  if (cleaned.startsWith('+')) {
    // '+' only allowed at index 0
    if (cleaned.slice(1).includes('+')) {
      return { valid: false, normalized: '', error: 'Invalid phone number format.' };
    }
    e164 = cleaned;
  } else if (codeInput) {
    const cleanCodeDigits = codeInput.replace(/\D/g, '');
    if (!cleanCodeDigits || !/^[1-9]\d{0,3}$/.test(cleanCodeDigits)) {
      return { valid: false, normalized: '', error: 'Invalid country code.' };
    }
    let nationalDigits = cleaned.replace(/\D/g, '');
    // Strip single trunk leading 0 when combining with international dialing code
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
  } else {
    const digits = cleaned.replace(/\D/g, '');
    if (/^[6-9]\d{9}$/.test(digits)) {
      // Backwards-compatible default for 10-digit Indian mobile numbers
      e164 = `+91${digits}`;
    } else if (/^91[6-9]\d{9}$/.test(digits)) {
      e164 = `+${digits}`;
    } else {
      return {
        valid: false,
        normalized: '',
        error: 'Include a valid country code (e.g. +919876543210 or +14155552671).',
      };
    }
  }

  // Standard E.164 bounds: '+' followed by 8 to 15 digits, first digit 1-9
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a valid international phone number with country code (8–15 digits).',
    };
  }

  // Enforce specific country rules where well-defined (+91, +1)
  for (const [prefix, rule] of Object.entries(COUNTRY_PHONE_RULES)) {
    if (e164.startsWith(prefix) && !rule.pattern.test(e164)) {
      return { valid: false, normalized: '', error: rule.error };
    }
  }

  return { valid: true, normalized: e164, error: '' };
}

/**
 * Masks a phone number for safe UI display (e.g. +919876543210 -> +91XXXXXX3210).
 */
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
