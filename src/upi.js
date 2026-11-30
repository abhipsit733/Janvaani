'use strict';

// Safety net around anything a resident says.
// Janvaani must NEVER ask for, listen for, repeat, display or store a PIN,
// OTP, password or card number. This module is the single checkpoint every
// spoken sentence passes through before it reaches memory, the disk, or a
// language model.

const SENSITIVE_LATIN = /\b(pin|otp|o\.t\.p|password|passcode|cvv|mpin|upi\s*pin|atm\s*pin|card\s*number|card\s*no|debit\s*card|credit\s*card|security\s*code)\b/i;
const SENSITIVE_DEVANAGARI = /(\u092A\u093F\u0928|\u0913\u091F\u0940\u092A\u0940|\u092A\u093E\u0938\u0935\u0930\u094D\u0921|\u0938\u0940\u0935\u0940\u0935\u0940)/;
const DIGIT_RUN = /\d{4,8}/;

const WARNING_SPOKEN =
  'I will not record that. Janvaani never sees your PIN or OTP. ' +
  'Please type it only inside your UPI app, never say it aloud.';

function scrub(raw) {
  const text = String(raw == null ? '' : raw);
  if (!text) return { safe: true, text: '', blocked: false };

  const looksSensitive = SENSITIVE_LATIN.test(text) || SENSITIVE_DEVANAGARI.test(text);
  if (!looksSensitive) return { safe: true, text, blocked: false };

  // Sensitive word present. If digits are attached to it, drop the whole thing.
  if (DIGIT_RUN.test(text)) {
    return {
      safe: false,
      blocked: true,
      text: '',
      reason: 'pin-or-otp',
      warning: WARNING_SPOKEN
    };
  }

  // Sensitive word without digits: keep the meaning, but never echo the word
  // back or store it.
  const cleaned = text
    .replace(new RegExp(SENSITIVE_LATIN.source, 'gi'), 'secret')
    .replace(new RegExp(SENSITIVE_DEVANAGARI.source, 'g'), 'secret');

  return {
    safe: false,
    blocked: false,
    text: cleaned,
    reason: 'secret-word',
    warning: 'Janvaani never asks for a PIN or OTP. Please keep it inside your UPI app.'
  };
}

// Never build a payment link that carries a PIN. Only the amount, the
// municipal account and a reference id go into the UPI intent.
function upiIntent({ payee = 'municipal@upi', payeeName = 'Municipal Corporation', amount, note, ref }) {
  const params = new URLSearchParams({
    pa: payee,
    pn: payeeName,
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: String(note || 'Municipal tax').slice(0, 50),
    tr: String(ref || '')
  });
  return 'upi://pay?' + params.toString();
}

// The mock payment screen shows a keypad that is deliberately inert: the PIN
// is typed in the resident's own UPI app. This makes that promise explicit.
const PAYMENT_SAFETY_COPY = {
  headline: 'Pay in your UPI app',
  warning: 'Never say your PIN aloud',
  body:
    'Janvaani is handing you to your UPI app. The PIN is typed there, on the ' +
    'secure screen. Janvaani never sees it, never hears it and never stores it.',
  noPinNotice: 'There is no PIN box in Janvaani, on purpose.'
};

module.exports = { scrub, upiIntent, PAYMENT_SAFETY_COPY, WARNING_SPOKEN };
