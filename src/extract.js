'use strict';

// Understanding a civic complaint from a spoken sentence - with no API key and
// no internet. A language model is used only when the operator supplies a key;
// if it is missing, slow, or broken, this file alone is enough.

const T = require('./text');

const CATEGORIES = [
  {
    key: 'streetlight',
    label: 'Streetlight not working',
    department: 'Street lighting',
    words: ['streetlight', 'street light', 'street lamp', 'lamp post', 'lamppost', 'light',
      'batti', 'bati', 'bulb', 'tube light',
      '\u0938\u094D\u091F\u094D\u0930\u0940\u091F\u0932\u093E\u0907\u091F', '\u092C\u0924\u094D\u0924\u0940',
      '\u0932\u093E\u0907\u091F', '\u091F\u094D\u092F\u0942\u092C\u0932\u093E\u0907\u091F']
  },
  {
    key: 'garbage',
    label: 'Garbage not collected',
    department: 'Sanitation',
    words: ['garbage', 'kachra', 'kooda', 'kuda', 'waste', 'dustbin', 'trash', 'safai', 'sweeping',
      '\u0915\u091A\u0930\u093E', '\u0915\u0942\u0921\u093C\u093E', '\u0938\u092B\u093E\u0908',
      '\u0915\u0942\u0921\u093C\u0947\u0926\u093E\u0928']
  },
  {
    key: 'drainage',
    label: 'Drain or sewage problem',
    department: 'Public health',
    words: ['nali', 'naali', 'drain', 'drainage', 'sewer', 'sewage', 'gutter', 'overflow', 'overflowing',
      '\u0928\u093E\u0932\u0940', '\u0917\u091F\u0930', '\u0938\u0940\u0935\u0930', '\u0928\u093E\u0932\u093E']
  },
  {
    key: 'water',
    label: 'Water supply problem',
    department: 'Water works',
    words: ['water', 'paani', 'pani', 'jal', 'tap', 'nal', 'pipeline', 'pipe', 'leak', 'leakage',
      '\u092A\u093E\u0928\u0940', '\u0928\u0932', '\u092A\u093E\u0907\u092A', '\u091C\u0932']
  },
  {
    key: 'road',
    label: 'Road damage',
    department: 'Roads',
    words: ['road', 'sadak', 'pothole', 'potholes', 'gaddha', 'gadha', 'crater', 'footpath', 'pavement',
      '\u0938\u0921\u093C\u0915', '\u0917\u0921\u094D\u0922\u093E', '\u092B\u0941\u091F\u092A\u093E\u0925']
  },
  {
    key: 'mosquito',
    label: 'Mosquito or public health risk',
    department: 'Public health',
    words: ['mosquito', 'mosquitoes', 'machhar', 'machar', 'dengue', 'malaria', 'stagnant', 'breeding',
      '\u092E\u091A\u094D\u091B\u0930', '\u0921\u0947\u0902\u0917\u0942']
  },
  {
    key: 'stray_animals',
    label: 'Stray animal problem',
    department: 'Animal control',
    words: ['stray', 'dog', 'dogs', 'kutta', 'kutte', 'kutton', 'monkey', 'monkeys',
      '\u0915\u0941\u0924\u094D\u0924\u093E', '\u0915\u0941\u0924\u094D\u0924\u0947', '\u092C\u0902\u0926\u0930']
  },
  {
    key: 'toilet',
    label: 'Public toilet problem',
    department: 'Public health',
    words: ['toilet', 'shauchalay', 'washroom', 'urinal',
      '\u0936\u094C\u091A\u093E\u0932\u092F', '\u091F\u0949\u092F\u0932\u0947\u091F']
  },
  {
    key: 'park',
    label: 'Park or tree problem',
    department: 'Parks',
    words: ['park', 'tree', 'trees', 'ped', 'playground', 'garden', 'bench',
      '\u092C\u093E\u0917', '\u092A\u0947\u0921\u093C', '\u092A\u093E\u0930\u094D\u0915']
  },
  {
    key: 'encroachment',
    label: 'Encroachment on public space',
    department: 'Enforcement',
    words: ['encroachment', 'atikraman', 'illegal construction', '\u0905\u0924\u093F\u0915\u094D\u0930\u092E\u0923']
  },
  {
    key: 'electricity',
    label: 'Electricity or wiring problem',
    department: 'Electrical',
    words: ['electricity', 'bijli', 'wire', 'wires', 'transformer', 'pole', 'shock', 'live wire',
      '\u092C\u093F\u091C\u0932\u0940', '\u0924\u093E\u0930']
  }
];

// Urgency is about danger, not about who is nearby. "near the school" is not
// an emergency; a live wire or a snake in a house is.
const URGENT_WORDS = [
  'urgent', 'emergency', 'danger', 'dangerous', 'accident', 'fire', 'live wire', 'shock',
  'injured', 'collapse', 'flood', 'flooding', 'sick', 'very ill',
  'turant', 'jaldi', 'aag', 'khatra', 'bimari', 'saanp', 'snake',
  '\u0924\u0941\u0930\u0902\u0924', '\u0906\u0917', '\u0916\u0924\u0930\u093E',
  '\u092C\u093E\u0922\u093C', '\u092C\u0940\u092E\u093E\u0930', '\u092C\u0940\u092E\u093E\u0930\u0940',
  '\u092C\u0941\u0916\u093E\u0930', '\u0921\u0947\u0902\u0917\u0942', '\u0938\u093E\u0902\u092A'
];

// Words that describe a problem, never a place on their own.
const NOISE_PLACE = ['drain', 'drainage', 'water', 'garbage', 'toilet', 'streetlight',
  'light', 'road', 'park', 'nali', '\u0928\u093E\u0932\u0940', '\u092A\u093E\u0928\u0940',
  '\u0915\u091A\u0930\u093E', '\u0938\u0921\u093C\u0915', '\u092C\u0924\u094D\u0924\u0940', 'road side'];

const LOW_WORDS = ['minor', 'small issue', 'no hurry', 'not urgent', 'sometimes',
  '\u0915\u092D\u0940 \u0915\u092D\u0940', '\u091B\u094B\u091F\u0940'];

const PLACE_WORDS = [
  'road', 'street', 'colony', 'nagar', 'mohalla', 'gali', 'lane', 'chowk', 'market', 'park',
  'school', 'hospital', 'temple', 'mandir', 'masjid', 'station', 'ward',
  '\u0930\u094B\u0921', '\u0938\u0921\u093C\u0915', '\u0915\u0949\u0932\u094B\u0928\u0940',
  '\u0928\u0917\u0930', '\u092E\u094B\u0939\u0932\u094D\u0932\u093E', '\u0917\u0932\u0940',
  '\u092C\u093E\u091C\u093E\u0930', '\u092E\u0902\u0926\u093F\u0930', '\u0938\u094D\u0915\u0942\u0932',
  '\u0935\u093E\u0930\u094D\u0921'
];

// Where a place name sits depends on the language. English puts the marker
// first ("near Gandhi Park"); Hindi puts it after ("\u0917\u093E\u0902\u0927\u0940 \u092A\u093E\u0930\u094D\u0915 \u0915\u0947 \u092A\u093E\u0938").
const MARKER_AFTER = [['in', 'front', 'of'], ['next', 'to'], ['opposite'], ['nearby'],
  ['behind'], ['beside'], ['outside'], ['near']];

const MARKER_BEFORE = [['ke', 'paas'], ['ke', 'samne'], ['ke', 'peeche'], ['ke', 'bagal'],
  ['\u0915\u0947', '\u092A\u093E\u0938'], ['\u0915\u0947', '\u0938\u093E\u092E\u0928\u0947'],
  ['\u0915\u0947', '\u092A\u0940\u091B\u0947'], ['\u0915\u0947', '\u092C\u0917\u0932'],
  ['\u0938\u093E\u092E\u0928\u0947'], ['\u092A\u0940\u091B\u0947'], ['\u092C\u0917\u0932']];

// Words that end a place name. Without this, "near Gandhi Park in Ward 12 has
// been off" would hand back the whole trailing sentence as the location.
const STOP_WORDS = [
  'in', 'at', 'on', 'has', 'have', 'had', 'been', 'is', 'are', 'was', 'were', 'off', 'not',
  'no', 'for', 'since', 'from', 'the', 'a', 'an', 'and', 'but', 'which', 'that', 'it', 'its',
  'there', 'of', 'to', 'with', 'by', 'very', 'also', 'me', 'my', 'we', 'you', 'so', 'if',
  'then', 'when', 'days', 'day', 'din',
  'children', 'child', 'kids', 'people', 'sick', 'many', 'lot', 'near', 'around',
  'rupees', 'rupee', 'rupaye', 'rs', 'thousand', 'lakh', 'hundred', 'amount', 'rs.',
  '\u0930\u0941\u092A\u092F\u0947', '\u0930\u0941\u092A\u090F', '\u0930\u0941\u092A\u092F\u093E',
  '\u0939\u091C\u093C\u093E\u0930', '\u0939\u091C\u093E\u0930', '\u0932\u093E\u0916', '\u0938\u094C', '\u092A\u0948\u0938\u0947',
  '\u0928\u0939\u0940\u0902', '\u0928\u093E', '\u0928',
  'do', 'ek', '\u090F\u0915', '\u0926\u094B', '\u0924\u0940\u0928', '\u091A\u093E\u0930',
  '\u092A\u093E\u0902\u091A', '\u0938\u093E\u0924', '\u0906\u0920', '\u0928\u094C', '\u0926\u0938',
  '\u0915\u0947', '\u0915\u0940', '\u0915\u093E', '\u0915\u094B', '\u092E\u0947\u0902',
  '\u092A\u0930', '\u0938\u0947', '\u0939\u0948', '\u0939\u0948\u0902', '\u0925\u093E', '\u0925\u0940',
  '\u0917\u092F\u093E', '\u0917\u0908', '\u0930\u0939\u093E', '\u0930\u0939\u0940', '\u0939\u094B',
  '\u0914\u0930', '\u092C\u0939\u0941\u0924', '\u0926\u093F\u0928', '\u0935\u093E\u0932\u093E', '\u0935\u093E\u0932\u0940'
];

function countHit(haystack, word) {
  const clean = T.normalise(word);
  if (/[\u0900-\u097F]/.test(clean)) return haystack.includes(clean) ? 1 : 0;
  const re = new RegExp('\\b' + clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
  return re.test(haystack) ? 1 : 0;
}

function pickCategory(haystack) {
  let best = null;
  for (const category of CATEGORIES) {
    let score = 0;
    for (const word of category.words) {
      if (countHit(haystack, word)) {
        // Longer words are more specific than short ones like "light" or "pole".
        score += Math.min(3, Math.max(1, word.length / 4));
      }
    }
    if (score > 0 && (!best || score > best.score + 0.001)) best = { category, score };
  }
  return best ? best.category : null;
}

function pickUrgency(haystack) {
  if (T.any(haystack, URGENT_WORDS)) return 'high';
  if (T.any(haystack, LOW_WORDS)) return 'low';
  return 'medium';
}

function isStop(word) {
  const value = String(word || '').toLowerCase().replace(/[.,!?;:]+$/, '');
  return STOP_WORDS.includes(value);
}

// Keep only the leading run of real place words.
function trimWords(words, max) {
  const kept = [];
  for (const word of words) {
    if (isStop(word)) {
      if (kept.length) break;
      continue;
    }
    kept.push(String(word).replace(/[.,!?;:]+$/, ''));
    if (kept.length >= (max || 4)) break;
  }
  // A place name never starts with the problem itself ("drain is").
  if (!kept.length || NOISE_PLACE.includes(kept[0].toLowerCase())) return null;
  const out = kept.join(' ').trim();
  if (!out || out.length < 2) return null;
  // "ward 3" is not a landmark, it is the ward we already captured.
  if (/^(ward|\u0935\u093E\u0930\u094D\u0921)\s*\d{1,3}$/i.test(out)) return null;
  if (NOISE_PLACE.includes(out.toLowerCase())) return null;
  return out;
}

// Hindi puts the place immediately BEFORE the postposition, so for those
// markers we read backwards from the marker.
function trimWordsBackwards(words, max) {
  const kept = [];
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const word = words[i];
    if (isStop(word)) {
      if (kept.length) break;
      continue;
    }
    kept.unshift(String(word).replace(/[.,!?;:]+$/, ''));
    if (kept.length >= (max || 3)) break;
  }
  if (!kept.length || NOISE_PLACE.includes(kept[0].toLowerCase())) return null;
  const out = kept.join(' ').trim();
  if (!out || out.length < 2) return null;
  if (/^(ward|\u0935\u093E\u0930\u094D\u0921)\s*\d{1,3}$/i.test(out)) return null;
  if (NOISE_PLACE.includes(out.toLowerCase())) return null;
  return out;
}

function findSequence(tokens, sequence) {
  for (let i = 0; i + sequence.length <= tokens.length; i += 1) {
    let hit = true;
    for (let j = 0; j < sequence.length; j += 1) {
      if (tokens[i + j] !== sequence[j]) { hit = false; break; }
    }
    if (hit) return i;
  }
  return -1;
}

function pickLocation(sentence) {
  const clean = T.normalise(sentence);
  const tokens = clean.split(/\s+/).filter(Boolean);
  const lowered = tokens.map((token) => token.toLowerCase().replace(/[.,!?;:]+$/, ''));

  let landmark = null;

  for (const marker of MARKER_BEFORE) {
    const at = findSequence(lowered, marker);
    if (at > 0) {
      landmark = trimWordsBackwards(tokens.slice(Math.max(0, at - 4), at), 3);
      if (landmark) break;
    }
  }

  if (!landmark) {
    for (const marker of MARKER_AFTER) {
      const at = findSequence(lowered, marker);
      if (at >= 0) {
        landmark = trimWords(tokens.slice(at + marker.length, at + marker.length + 5), 4);
        if (landmark) break;
      }
    }
  }

  const wardMatch = clean.match(/(?:ward|\u0935\u093E\u0930\u094D\u0921)\s*(?:no\.?|number|numbar|\u0928\u0902\u092C\u0930)?\s*(\d{1,3})/i);
  const ward = wardMatch ? Number(wardMatch[1]) : null;

  let placeClause = null;
  if (!landmark) {
    const clauses = clean.split(/[,.;]/).map((part) => part.trim()).filter(Boolean);
    for (const clause of clauses) {
      const lowerClause = clause.toLowerCase();
      if (T.any(lowerClause, PLACE_WORDS)) {
        placeClause = trimWords(clause.split(/\s+/), 5);
        if (placeClause) break;
      }
    }
  }

  const parts = [];
  if (ward) parts.push('Ward ' + ward);
  if (landmark) parts.push(landmark);
  else if (placeClause) parts.push(placeClause);

  return {
    location: parts.length ? parts.join(', ') : null,
    landmark,
    ward
  };
}

function pickDaysOpen(haystack) {
  const digits = haystack.match(/(\d{1,3})\s*(?:days?|din|\u0926\u093F\u0928)/i);
  if (digits) {
    const value = Number(digits[1]);
    if (value > 0 && value <= 365) return value;
  }
  const words = haystack.match(/([a-z\u0900-\u097F\s]{3,40}?)\s*(?:days?|din|\u0926\u093F\u0928)/i);
  if (words) {
    const value = T.wordsToNumber(words[1]);
    if (value && value > 0 && value <= 365) return value;
  }
  const weeks = haystack.match(/(?:for|since|last|pichle|se)\s*(\d{1,2})\s*(?:weeks?|hafte|\u0939\u095E\u094D\u0924\u0947)/i);
  if (weeks) return Number(weeks[1]) * 7;
  return null;
}

function ruleBased(sentence, language) {
  const clean = T.normalise(sentence);
  const haystack = clean.toLowerCase();
  const category = pickCategory(haystack);
  const urgency = pickUrgency(haystack);
  const { location, landmark, ward } = pickLocation(clean);
  const daysOpen = pickDaysOpen(haystack);

  let confidence = 0.35;
  if (category) confidence += 0.28;
  if (location) confidence += 0.22;
  if (daysOpen) confidence += 0.1;
  if (clean.split(/\s+/).length >= 5) confidence += 0.05;
  confidence = Math.min(0.95, Number(confidence.toFixed(2)));

  const missing = [];
  if (!category) missing.push('issue');
  if (!location) missing.push('location');

  return {
    kind: 'complaint',
    category: category ? category.key : null,
    categoryLabel: category ? category.label : null,
    department: category ? category.department : null,
    urgency,
    location,
    landmark,
    ward,
    daysOpen,
    language,
    confidence,
    missing,
    clean,
    source: 'rules'
  };
}

// Optional: only runs when OPENAI_API_KEY is set. It may fill gaps or correct a
// label, but it can never invent a location the resident did not mention.
async function refineWithModel(sentence, base) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;

  const endpoint = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    const response = await fetch(endpoint + '/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You extract fields from a municipal complaint spoken by an Indian resident. ' +
              'Reply with JSON only: {"category": one of ' + CATEGORIES.map((c) => c.key).join('|') +
              ', "urgency": "low"|"medium"|"high", "location": string|null}. ' +
              'Never invent a location. If no place is mentioned, use null. ' +
              'Never output more than 4 digits in a row.'
          },
          { role: 'user', content: sentence }
        ]
      })
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message
      ? payload.choices[0].message.content
      : null;
    if (!content) return null;
    const parsed = JSON.parse(content);

    const allowed = CATEGORIES.find((c) => c.key === parsed.category);
    const out = {};
    if (allowed && !base.category) out.category = allowed;
    if (['low', 'medium', 'high'].includes(parsed.urgency) && base.urgency === 'medium') {
      out.urgency = parsed.urgency;
    }
    if (!base.location && typeof parsed.location === 'string' && parsed.location.trim().length > 2) {
      const cleaned = trimWords(parsed.location.split(/\s+/), 5);
      if (cleaned) out.location = cleaned.slice(0, 120);
    }
    return Object.keys(out).length ? out : null;
  } catch (err) {
    // Any problem with the optional model is invisible to the resident.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function parseComplaint(sentence) {
  const clean = T.normalise(sentence);
  const language = T.detectLanguage(clean);
  const result = ruleBased(clean, language);

  const refined = await refineWithModel(clean, result);
  if (refined) {
    if (refined.category) {
      result.category = refined.category.key;
      result.categoryLabel = refined.category.label;
      result.department = refined.category.department;
    }
    if (refined.urgency) result.urgency = refined.urgency;
    if (refined.location && !result.location) result.location = refined.location;
    result.missing = [];
    if (!result.category) result.missing.push('issue');
    if (!result.location) result.missing.push('location');
    result.confidence = Math.min(0.97, Number((result.confidence + 0.03).toFixed(2)));
    result.source = 'rules+model';
  }

  return result;
}

const TAX_TYPES = [
  {
    key: 'property',
    label: 'Property tax',
    words: ['property tax', 'house tax', 'ghar kar', 'sampatti kar', 'property',
      '\u0938\u0902\u092A\u0924\u094D\u0924\u093F \u0915\u0930', '\u0918\u0930 \u0915\u0930']
  },
  {
    key: 'water',
    label: 'Water tax',
    words: ['water tax', 'paani kar', 'jal kar', 'water bill', 'paani bill',
      '\u092A\u093E\u0928\u0940 \u0915\u0930', '\u091C\u0932 \u0915\u0930']
  },
  {
    key: 'professional',
    label: 'Professional tax',
    words: ['professional tax', 'vyavsay kar', '\u0935\u094D\u092F\u093E\u0935\u0938\u093E\u092F \u0915\u0930']
  }
];

const PAY_WORDS = ['pay now', 'pay', 'payment', 'bharna', 'bhar', 'jama', 'bhugtan', 'de dena',
  '\u092D\u0930\u0928\u093E', '\u092D\u0930', '\u091C\u092E\u093E', '\u092D\u0941\u0917\u0924\u093E\u0928'];

// A question wins over the verb: "kab tak bharna hai" means "when do I pay",
// not "pay it now".
const ASK_WORDS = ['remind', 'reminder', 'yaad', 'due', 'kab', 'kitna', 'status', 'batao', 'bata',
  'when', 'how much', 'last date',
  '\u092F\u093E\u0926', '\u0915\u092C', '\u0915\u093F\u0924\u0928\u093E', '\u092C\u0924\u093E\u0913'];

function parseTaxAmount(sentence) {
  const clean = T.normalise(sentence);
  const currency = clean.match(/(?:\u20B9|rs\.?|inr|rupees?|rupaye|\u0930\u0941\u092A\u092F\u0947|\u0930\u0941\u092A\u090F)\s*([\d,]{2,9})/i)
    || clean.match(/([\d,]{2,9})\s*(?:\u20B9|rs\.?|inr|rupees?|rupaye|\u0930\u0941\u092A\u092F\u0947|\u0930\u0941\u092A\u090F)/i);
  if (currency) {
    const value = Number(currency[1].replace(/,/g, ''));
    if (value > 0) return value;
  }
  // A bare amount only counts when it is clearly money, not a date.
  const big = clean.match(/(?:^|\s)(\d{3,6})(?=\s|$)/);
  if (big) return Number(big[1]);
  const spoken = clean.match(/([a-z\u0900-\u097F\s]{3,40}?)\s*(?:rupees?|rupaye|\u0930\u0941\u092A\u092F\u0947|\u0930\u0941\u092A\u090F)/i);
  if (spoken) {
    const value = T.wordsToNumber(spoken[1]);
    if (value && value > 0) return value;
  }
  return null;
}

function parseTax(sentence) {
  const clean = T.normalise(sentence);
  const haystack = clean.toLowerCase();
  const language = T.detectLanguage(clean);

  let intent = 'unknown';
  if (T.any(haystack, ASK_WORDS)) intent = 'reminder';
  else if (T.any(haystack, PAY_WORDS)) intent = 'pay';

  let taxType = null;
  for (const type of TAX_TYPES) {
    if (T.any(haystack, type.words)) { taxType = type; break; }
  }

  const date = T.parseDate(clean);
  const amount = parseTaxAmount(clean);

  let confidence = 0.4;
  if (intent !== 'unknown') confidence += 0.3;
  if (taxType) confidence += 0.15;
  if (date || amount) confidence += 0.1;
  confidence = Math.min(0.95, Number(confidence.toFixed(2)));

  return {
    kind: 'tax',
    intent,
    taxType: taxType ? taxType.key : null,
    taxLabel: taxType ? taxType.label : null,
    amount,
    date: date ? date.iso : null,
    dateLabel: date ? date.label : null,
    language,
    confidence,
    clean
  };
}

module.exports = { parseComplaint, parseTax, CATEGORIES, TAX_TYPES };
