'use strict';

// Language plumbing: clean up what the microphone gives us, understand
// numbers spoken in English or Hindi, and turn spoken dates into real dates.

const DEVANAGARI_DIGITS = {
  '\u0966': '0', '\u0967': '1', '\u0968': '2', '\u0969': '3', '\u096A': '4',
  '\u096B': '5', '\u096C': '6', '\u096D': '7', '\u096E': '8', '\u096F': '9'
};

const MONTHS = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12
};

const MONTH_NAMES = ['', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const DAYS = {
  sunday: 0, sun: 0, itwar: 0, ravivar: 0,
  monday: 1, mon: 1, somvar: 1, somwar: 1,
  tuesday: 2, tue: 2, tues: 2, mangalvar: 2, mangalwar: 2,
  wednesday: 3, wed: 3, budhvar: 3, budhwar: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, guruvar: 4, guruwar: 4,
  friday: 5, fri: 5, shukravar: 5, shukrawar: 5,
  saturday: 6, sat: 6, shanivar: 6, shaniwar: 6
};

// Small numbers, English + Hindi (written the way people actually say them).
const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5,
  chah: 6, chhah: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16,
  satrah: 17, atharah: 18, unnis: 19, bees: 20, tees: 30, chalis: 40,
  pachas: 50, pachaas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
  // Devanagari numerals written as words - people say these, they do not type them
  '\u0936\u0942\u0928\u094D\u092F': 0, '\u090F\u0915': 1, '\u0926\u094B': 2, '\u0924\u0940\u0928': 3,
  '\u091A\u093E\u0930': 4, '\u092A\u093E\u0902\u091A': 5, '\u092A\u093E\u0901\u091A': 5,
  '\u091B\u0939': 6, '\u091B\u0903': 6, '\u0938\u093E\u0924': 7, '\u0906\u0920': 8,
  '\u0928\u094C': 9, '\u0926\u0938': 10, '\u0917\u094D\u092F\u093E\u0930\u0939': 11,
  '\u092C\u093E\u0930\u0939': 12, '\u0924\u0947\u0930\u0939': 13, '\u091A\u094C\u0926\u0939': 14,
  '\u092A\u0902\u0926\u094D\u0930\u0939': 15, '\u0938\u094B\u0932\u0939': 16, '\u0938\u0924\u094D\u0930\u0939': 17,
  '\u0905\u0920\u093E\u0930\u0939': 18, '\u0909\u0928\u094D\u0928\u0940\u0938': 19, '\u092C\u0940\u0938': 20,
  '\u0924\u0940\u0938': 30, '\u091A\u093E\u0932\u0940\u0938': 40, '\u092A\u091A\u093E\u0938': 50,
  '\u0938\u093E\u0920': 60, '\u0938\u0924\u094D\u0924\u0930': 70, '\u0905\u0938\u094D\u0938\u0940': 80,
  '\u0928\u092C\u094D\u092C\u0947': 90
};

const SCALES = {
  hundred: 100, hundreds: 100, sau: 100, '\u0938\u094C': 100,
  thousand: 1000, thousands: 1000, hazaar: 1000, hazar: 1000, hajar: 1000,
  '\u0939\u091C\u093C\u093E\u0930': 1000, '\u0939\u091C\u093E\u0930': 1000,
  lakh: 100000, lakhs: 100000, lac: 100000, lakhon: 100000,
  '\u0932\u093E\u0916': 100000
};

function normalise(input) {
  return String(input == null ? '' : input)
    .normalize('NFC')
    .replace(/[\u0966-\u096F]/g, (d) => DEVANAGARI_DIGITS[d] || d)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function lower(input) {
  return normalise(input).toLowerCase();
}

function hasDevanagari(input) {
  return /[\u0900-\u097F]/.test(String(input || ''));
}

function detectLanguage(input) {
  return hasDevanagari(input) ? 'hi' : 'en';
}

function any(text, needles) {
  for (const needle of needles) {
    if (!needle) continue;
    if (/[\u0900-\u097F]/.test(needle)) {
      if (text.includes(needle)) return needle;
    } else {
      const re = new RegExp('\\b' + needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
      if (re.test(text)) return needle;
    }
  }
  return null;
}

function wordsToNumber(text) {
  const tokens = lower(text).replace(/[^a-z\u0900-\u097F\s]/g, ' ').split(/\s+/).filter(Boolean);
  let total = 0;
  let current = 0;
  let seen = false;
  for (const token of tokens) {
    if (NUMBER_WORDS[token] != null) {
      current += NUMBER_WORDS[token];
      seen = true;
    } else if (SCALES[token] != null) {
      const scale = SCALES[token];
      current = (current || 1) * scale;
      if (scale >= 1000) {
        total += current;
        current = 0;
      }
      seen = true;
    }
  }
  if (!seen) return null;
  return total + current;
}

// "2450", "rs 2450", "two thousand four hundred fifty", "do hazaar".
function parseAmount(text) {
  const cleaned = normalise(text);
  const digits = cleaned.match(/\d[\d,]{1,9}/);
  if (digits) {
    const value = Number(digits[0].replace(/,/g, ''));
    if (Number.isFinite(value) && value > 0) return value;
  }
  const words = wordsToNumber(cleaned);
  if (words && words > 0) return words;
  return null;
}

function parseCount(text) {
  const cleaned = normalise(text);
  const digits = cleaned.match(/\d{1,3}/);
  if (digits) return Number(digits[0]);
  return wordsToNumber(cleaned);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

// The demo is for Indian residents, so "today" means today in India.
function todayISO(now) {
  const date = now instanceof Date ? now : new Date();
  const shifted = new Date(date.getTime() + (330 + date.getTimezoneOffset()) * 60000);
  return shifted.toISOString().slice(0, 10);
}

function isoOf(date) {
  return date.toISOString().slice(0, 10);
}

function fromISO(iso) {
  return new Date(iso + 'T00:00:00Z');
}

function addDays(iso, days) {
  const date = fromISO(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return isoOf(date);
}

function daysBetween(fromIso, toIso) {
  return Math.round((fromISO(toIso) - fromISO(fromIso)) / 86400000);
}

function niceDate(iso) {
  if (!iso) return '';
  const date = fromISO(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.getUTCDate() + ' ' + MONTH_NAMES[date.getUTCMonth() + 1] + ' ' + date.getUTCFullYear();
}

// Turn "5 December", "tomorrow", "agle somvar", "15/12" into a real date.
// Returns { iso, label } or null when we genuinely cannot tell.
// Note: Hindi "kal" means both yesterday and tomorrow; we treat it as tomorrow
// and the app always reads the date back before using it.
function parseDate(text, baseIso) {
  const raw = normalise(text);
  const t = raw.toLowerCase();
  const base = baseIso || todayISO();

  const make = (iso) => ({ iso, label: niceDate(iso) });

  if (any(t, ['today', 'aaj', '\u0906\u091C', 'abhi', '\u0905\u092D\u0940'])) return make(base);
  if (any(t, ['day after tomorrow', 'parso', '\u092A\u0930\u0938\u094B\u0902'])) return make(addDays(base, 2));
  if (any(t, ['tomorrow', 'kal', '\u0915\u0932'])) return make(addDays(base, 1));
  if (any(t, ['next week', 'agle hafte', '\u0905\u0917\u0932\u0947 \u0939\u095E\u094D\u0924\u0947', 'ek hafte'])) return make(addDays(base, 7));
  if (any(t, ['next month', 'agle mahine', '\u0905\u0917\u0932\u0947 \u092E\u0939\u0940\u0928\u0947'])) return make(addDays(base, 30));

  const numeric = t.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : Number(base.slice(0, 4));
    if (year < 100) year += 2000;
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      let iso = year + '-' + pad2(month) + '-' + pad2(day);
      if (!numeric[3] && iso < base) iso = (year + 1) + '-' + pad2(month) + '-' + pad2(day);
      return make(iso);
    }
  }

  const monthNames = Object.keys(MONTHS).join('|');
  const dayFirst = t.match(new RegExp('\\b(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s*(' + monthNames + ')\\b'));
  const monthFirst = t.match(new RegExp('\\b(' + monthNames + ')\\s*(\\d{1,2})\\b'));

  if (dayFirst) {
    return make(buildMonthDate(Number(dayFirst[1]), MONTHS[dayFirst[2]], base));
  }
  if (monthFirst) {
    return make(buildMonthDate(Number(monthFirst[2]), MONTHS[monthFirst[1]], base));
  }

  const dayOnly = t.match(/\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:tarikh|tareekh|taareekh|ko|\u0924\u093E\u0930\u0940\u0916|\u0915\u094B)\b/);
  if (dayOnly) {
    const day = Number(dayOnly[1]);
    if (day >= 1 && day <= 31) {
      const now = fromISO(base);
      let month = now.getUTCMonth() + 1;
      let year = now.getUTCFullYear();
      if (day < now.getUTCDate()) {
        month += 1;
        if (month > 12) { month = 1; year += 1; }
      }
      return make(year + '-' + pad2(month) + '-' + pad2(day));
    }
  }

  const weekday = any(t, Object.keys(DAYS));
  if (weekday) {
    const target = DAYS[weekday];
    const start = fromISO(base);
    let diff = (target - start.getUTCDay() + 7) % 7;
    if (diff === 0) diff = 7;
    return make(addDays(base, diff));
  }

  return null;
}

function buildMonthDate(day, month, base) {
  const year = Number(base.slice(0, 4));
  let iso = year + '-' + pad2(month) + '-' + pad2(day);
  if (iso < base) iso = (year + 1) + '-' + pad2(month) + '-' + pad2(day);
  return iso;
}

function titleCase(text) {
  return String(text || '').replace(/\w\S*/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

module.exports = {
  normalise, lower, any, hasDevanagari, detectLanguage,
  wordsToNumber, parseAmount, parseCount,
  todayISO, addDays, daysBetween, niceDate, parseDate, titleCase,
  MONTH_NAMES, NUMBER_WORDS
};
