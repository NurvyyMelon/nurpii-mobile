/**
 * Nurpii Tools — Indonesian NLP parsers, math evaluator, and the tool engine.
 *
 * Pure ES module, zero dependencies, no `eval`/`new Function`. Safe to import in
 * Node.js for tests (all browser APIs are optional).
 */

import { APP_NAME } from './contracts.js';

/* ================================================================== */
/* Shared numeric helpers                                              */
/* ================================================================== */

/**
 * Parse a raw numeric token written in Indonesian/English style.
 * Dots are thousands separators when exactly 3 trailing digits are present
 * (`2.500` -> 2500), otherwise they act as a decimal point (`1.5` -> 1.5).
 * @param {string} raw
 * @returns {number | null}
 */
function parseNumericToken(raw) {
  if (typeof raw !== 'string') return null;
  let text = raw.replace(/[^\d.,]/g, '');
  if (!text) return null;

  const hasDot = text.includes('.');
  const hasComma = text.includes(',');

  if (hasDot && hasComma) {
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(/,/g, '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = text.split(',');
    if (parts.length > 2) {
      text = parts.join('');
    } else {
      const whole = parts[0] || '0';
      const decimals = parts[1] || '';
      text = decimals ? `${whole}.${decimals}` : whole;
    }
  } else if (hasDot) {
    const parts = text.split('.');
    if (parts.length > 2) {
      text = parts.join('');
    } else {
      const whole = parts[0] || '0';
      const decimals = parts[1] || '';
      if (!decimals) {
        text = whole;
      } else if (decimals.length === 3) {
        text = `${whole}${decimals}`;
      } else {
        text = `${whole}.${decimals}`;
      }
    }
  }

  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function amountUnitMultiplier(unit) {
  if (!unit) return 1;
  switch (unit.toLowerCase()) {
    case 'miliar':
    case 'milyar':
    case 'bn':
    case 'b':
      return 1e9;
    case 'juta':
    case 'jt':
    case 'j':
    case 'mio':
      return 1e6;
    case 'ribu':
    case 'rb':
    case 'k':
      return 1e3;
    default:
      return 1;
  }
}

/* ================================================================== */
/* Public parsers                                                      */
/* ================================================================== */

/**
 * Parse Indonesian money shorthand into a positive number.
 * Examples: `25rb`, `25k`, `25 ribu`, `1,5jt`, `1.5 juta`,
 * `Rp 35.000`, `150000`, `2.500`.
 * @param {string} text
 * @returns {number | null}
 */
export function parseIndonesianAmount(text) {
  if (typeof text === 'number') {
    return Number.isFinite(text) && text > 0 ? text : null;
  }
  if (typeof text !== 'string') return null;

  const source = text.replace(/\u00a0/g, ' ').trim();
  if (!source) return null;
  // Negative or accounting-style parentheses are not valid expense amounts here.
  if (/-\s*\d/.test(source) || /^\s*\(\s*\d/.test(source)) return null;

  const pattern = /(\d[\d.,]*)\s*(miliar|milyar|juta|jt|ribu|rb|mio|bn|k|j|b)?(?![A-Za-z])/gi;
  const candidates = [];
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const raw = match[1];
    const unit = match[2] || '';
    const parsed = parseNumericToken(raw);
    if (parsed == null) continue;
    const value = parsed * amountUnitMultiplier(unit);
    if (!Number.isFinite(value) || value <= 0) continue;
    const index = match.index ?? 0;
    const before = source.slice(Math.max(0, index - 8), index);
    candidates.push({
      value,
      hasUnit: !!unit,
      currencyNearby: /(?:rp|idr|rupiah)\.?\s*$/i.test(before),
      index
    });
  }

  if (!candidates.length) return null;

  const withUnit = candidates.find((entry) => entry.hasUnit);
  if (withUnit) return withUnit.value;

  const withCurrency = candidates.find((entry) => entry.currencyNearby);
  if (withCurrency) return withCurrency.value;

  // No unit/currency marker: prefer the largest number (likely the price).
  return candidates.reduce((best, entry) => (entry.value > best.value ? entry : best), candidates[0]).value;
}

const DURATION_UNITS = Object.freeze({
  ms: 1,
  msec: 1,
  msecs: 1,
  milidetik: 1,
  millisecond: 1,
  milliseconds: 1,
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  detik: 1000,
  m: 60000,
  min: 60000,
  mins: 60000,
  minute: 60000,
  minutes: 60000,
  menit: 60000,
  mnt: 60000,
  h: 3600000,
  hr: 3600000,
  hrs: 3600000,
  hour: 3600000,
  hours: 3600000,
  jam: 3600000,
  d: 86400000,
  day: 86400000,
  days: 86400000,
  hari: 86400000,
  w: 604800000,
  week: 604800000,
  weeks: 604800000,
  minggu: 604800000,
  month: 2592000000,
  months: 2592000000,
  bulan: 2592000000
});

const DURATION_PATTERN =
  /(\d+(?:[.,]\d+)?)\s*(milliseconds?|milidetik|msecs?|ms|seconds?|secs?|sec|detik|minutes?|mins?|min|menit|mnt|hours?|hrs?|hr|jam|days?|hari|weeks?|minggu|months?|bulan|s|m|h|d|w)(?![A-Za-z])/gi;

const DURATION_WORD_NUMBERS = Object.freeze({
  satu: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  sepuluh: 10,
  sebelas: 11
});

function normalizeDurationText(text) {
  let value = ` ${String(text).toLowerCase().replace(/\u00a0/g, ' ')} `;
  value = value.replace(/\bsetengah\s+(jam|menit|detik|hari|minggu)\b/g, '0.5 $1');
  value = value.replace(/\bseperempat\s+(jam|menit|detik|hari|minggu)\b/g, '0.25 $1');
  value = value.replace(/\bsejam\b/g, '1 jam');
  value = value.replace(/\bsemenit\b/g, '1 menit');
  value = value.replace(/\bsedetik\b/g, '1 detik');
  value = value.replace(/\bsehari\b/g, '1 hari');
  value = value.replace(/\bseminggu\b/g, '1 minggu');
  value = value.replace(/\bdua belas\b/g, '12');
  for (const [word, number] of Object.entries(DURATION_WORD_NUMBERS)) {
    value = value.replace(new RegExp(`\\b${word}\\b`, 'g'), String(number));
  }
  return value;
}

/**
 * Parse Indonesian/English duration text into milliseconds.
 * Supports compound values: `1 jam 30 menit`, `2m`, `45s`, `1.5 jam`.
 * @param {string} text
 * @returns {number | null}
 */
export function parseDurationMs(text) {
  if (typeof text === 'number') {
    return Number.isFinite(text) && text > 0 ? text : null;
  }
  if (typeof text !== 'string') return null;
  const raw = text.trim();
  if (!raw) return null;

  const normalized = normalizeDurationText(raw);
  const pattern = new RegExp(DURATION_PATTERN.source, 'gi');
  let total = 0;
  let matched = false;
  let match;

  while ((match = pattern.exec(normalized)) !== null) {
    const amount = Number(match[1].replace(',', '.'));
    const unit = match[2].toLowerCase();
    const multiplier = DURATION_UNITS[unit];
    if (!Number.isFinite(amount) || !multiplier) {
      if (pattern.lastIndex === match.index) pattern.lastIndex += 1;
      continue;
    }
    total += amount * multiplier;
    matched = true;
    if (pattern.lastIndex === match.index) pattern.lastIndex += 1;
  }

  if (!matched) {
    // Fallback: mm:ss (e.g. "05:30" -> 5 minutes 30 seconds).
    const clock = normalized.match(/\b(\d{1,2}):(\d{2})\b/);
    if (clock) {
      const minutes = Number(clock[1]);
      const seconds = Number(clock[2]);
      if (minutes <= 59 && seconds <= 59) {
        const ms = (minutes * 60 + seconds) * 1000;
        return ms > 0 ? ms : null;
      }
    }
    return null;
  }

  return Number.isFinite(total) && total > 0 ? total : null;
}

const WEEKDAY_MAP = Object.freeze({
  minggu: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  sabtu: 6
});

const MONTH_MAP = Object.freeze({
  januari: 0,
  februari: 1,
  maret: 2,
  april: 3,
  mei: 4,
  juni: 5,
  juli: 6,
  agustus: 7,
  september: 8,
  oktober: 9,
  november: 10,
  desember: 11
});

function applyDayPeriod(hour, period) {
  if (!period) return hour;
  switch (period) {
    case 'pagi':
    case 'subuh':
      return hour === 12 ? 0 : hour;
    case 'siang':
      if (hour === 0) return 12;
      return hour < 12 ? hour + 12 : hour;
    case 'sore':
    case 'petang':
      return hour < 12 ? hour + 12 : hour;
    case 'malam':
      if (hour === 12) return 0;
      return hour < 12 ? hour + 12 : hour;
    default:
      return hour;
  }
}

function extractClock(raw) {
  let match = raw.match(
    /(?:jam|pukul)\s*(\d{1,2})(?:\s*[:.]\s*(\d{1,2}))?\s*(pagi|subuh|siang|sore|petang|malam)?/
  );
  let hours;
  let minutes;
  let period = null;

  if (match) {
    hours = Number(match[1]);
    minutes = match[2] != null ? Number(match[2]) : 0;
    period = match[3] || null;
  } else {
    match = raw.match(/\b(\d{1,2})\s*[:.]\s*(\d{2})\b/);
    if (match) {
      hours = Number(match[1]);
      minutes = Number(match[2]);
    } else {
      match = raw.match(/\b(\d{1,2})\s*(pagi|subuh|siang|sore|petang|malam)\b/);
      if (match) {
        hours = Number(match[1]);
        minutes = 0;
        period = match[2];
      } else if (/\btengah malam\b/.test(raw)) {
        hours = 0;
        minutes = 0;
      } else if (/\btengah hari\b/.test(raw)) {
        hours = 12;
        minutes = 0;
      } else {
        return null;
      }
    }
  }

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours > 23 || minutes > 59) return null;
  return { hours: applyDayPeriod(hours, period), minutes };
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function defaultHourForPeriod(raw) {
  if (/\bpagi\b/.test(raw) || /\bsubuh\b/.test(raw)) return 8;
  if (/\bsiang\b/.test(raw)) return 12;
  if (/\bsore\b/.test(raw) || /\bpetang\b/.test(raw)) return 16;
  if (/\bmalam\b/.test(raw)) return 20;
  return 9;
}

/**
 * Parse an Indonesian reminder phrase relative to `now`.
 * Handles `dalam 5 menit`, `besok jam 7`, `senin 08:00`, `25 desember jam 10`,
 * `tanggal 1 jam 9`, `hari ini jam 15:30`, `nanti malam`, etc.
 * @param {string} text
 * @param {Date} [now]
 * @returns {Date | null}
 */
export function parseReminderTime(text, now = new Date()) {
  if (typeof text !== 'string') return null;
  const raw = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!raw) return null;

  const base = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (Number.isNaN(base.getTime())) return null;

  // Relative phrases ("dalam 5 menit", "2 jam 15 menit lagi", "3 hari lagi")
  // must win over clock detection, otherwise "2 jam 15 menit" looks like 15:00.
  const earlyMs = parseDurationMs(raw);
  const looksLikeCalendarDate = /\d{1,2}\/\d{1,2}/.test(raw);
  if (earlyMs && !looksLikeCalendarDate && (/\b(dalam|lagi|setelah)\b/.test(raw) || /^\s*\d/.test(raw))) {
    const result = new Date(base.getTime() + earlyMs);
    return Number.isNaN(result.getTime()) ? null : result;
  }

  const clock = extractClock(raw);
  let dayOffset = null;
  let explicitToday = false;
  let target = null;

  if (/\bhari ini\b/.test(raw)) {
    dayOffset = 0;
    explicitToday = true;
  }
  if (/\bbesok\b/.test(raw)) dayOffset = 1;
  if (/\blusa\b/.test(raw)) dayOffset = 2;
  if (/\bminggu depan\b/.test(raw)) dayOffset = 7;

  const monthDate = raw.match(
    /\b(\d{1,2})\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\b/
  );
  const tanggal = raw.match(/\btanggal\s+(\d{1,2})\b/);
  const numericDate = raw.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);

  if (monthDate) {
    const day = Number(monthDate[1]);
    const month = MONTH_MAP[monthDate[2]];
    let year = base.getFullYear();
    if (new Date(year, month, day, 23, 59, 59, 999).getTime() < startOfDay(base).getTime()) {
      year += 1;
    }
    target = { year, month, day };
  } else if (numericDate) {
    let year = numericDate[3] ? Number(numericDate[3]) : base.getFullYear();
    if (year < 100) year += 2000;
    target = {
      year,
      month: Number(numericDate[2]) - 1,
      day: Number(numericDate[1])
    };
  } else if (tanggal) {
    const day = Number(tanggal[1]);
    let year = base.getFullYear();
    let month = base.getMonth();
    if (day < base.getDate()) {
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
    target = { year, month, day };
  }

  if (target) {
    const probe = new Date(target.year, target.month, target.day, 12, 0, 0, 0);
    if (
      probe.getFullYear() !== target.year ||
      probe.getMonth() !== target.month ||
      probe.getDate() !== target.day
    ) {
      return null;
    }
  }

  if (!target && dayOffset === null) {
    const weekdayMatch = raw.match(/\b(?:hari\s+)?(senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu)\b/);
    if (weekdayMatch && !/\bminggu depan\b/.test(raw)) {
      const targetDay = WEEKDAY_MAP[weekdayMatch[1]];
      let diff = (targetDay - base.getDay() + 7) % 7;
      if (diff === 0) {
        const hours = clock ? clock.hours : 9;
        const minutes = clock ? clock.minutes : 0;
        const todayAtClock = new Date(
          base.getFullYear(),
          base.getMonth(),
          base.getDate(),
          hours,
          minutes,
          0,
          0
        );
        diff = todayAtClock.getTime() > base.getTime() ? 0 : 7;
      }
      dayOffset = diff;
    }
  }

  if (target) {
    const hours = clock ? clock.hours : 9;
    const minutes = clock ? clock.minutes : 0;
    const result = new Date(target.year, target.month, target.day, hours, minutes, 0, 0);
    return Number.isNaN(result.getTime()) ? null : result;
  }

  if (clock) {
    if (dayOffset !== null) {
      return new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate() + dayOffset,
        clock.hours,
        clock.minutes,
        0,
        0
      );
    }
    let result = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate(),
      clock.hours,
      clock.minutes,
      0,
      0
    );
    if (result.getTime() <= base.getTime() && !explicitToday) {
      result = new Date(result.getTime() + 24 * 60 * 60 * 1000);
    }
    return result;
  }

  if (dayOffset !== null) {
    const hours = defaultHourForPeriod(raw);
    return new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + dayOffset,
      hours,
      0,
      0,
      0
    );
  }

  // Period-only phrases such as "nanti malam" / "besok pagi" (no clock given).
  if (/\b(pagi|subuh|siang|sore|petang|malam)\b/.test(raw)) {
    const hours = defaultHourForPeriod(raw);
    let result = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, 0, 0, 0);
    if (result.getTime() <= base.getTime() && !explicitToday) {
      result = new Date(result.getTime() + 24 * 60 * 60 * 1000);
    }
    return result;
  }

  const relativeMs = parseDurationMs(raw);
  if (relativeMs && relativeMs > 0) {
    const result = new Date(base.getTime() + relativeMs);
    return Number.isNaN(result.getTime()) ? null : result;
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Math evaluator (no eval / no new Function)                          */
/* ------------------------------------------------------------------ */

const MATH_WORDS = new Map([
  ['tambah', '+'],
  ['ditambah', '+'],
  ['plus', '+'],
  ['kurang', '-'],
  ['dikurang', '-'],
  ['dikurangi', '-'],
  ['minus', '-'],
  ['kali', '*'],
  ['dikali', '*'],
  ['bagi', '/'],
  ['dibagi', '/'],
  ['dari', '*'],
  ['of', '*'],
  ['persen', '%'],
  ['mod', '%'],
  ['modulo', '%']
]);

function tokenizeMath(source) {
  const tokens = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index];

    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    if (char >= '0' && char <= '9') {
      let end = index;
      while (end < source.length && /[0-9.,]/.test(source[end])) end += 1;
      let raw = source.slice(index, end);
      while (raw && /[.,]$/.test(raw)) raw = raw.slice(0, -1);
      const value = parseNumericToken(raw);
      if (value == null) throw new Error('angka tidak valid');
      tokens.push({ type: 'number', value });
      index = end;
      continue;
    }

    if (char === '(') {
      tokens.push({ type: 'lparen' });
      index += 1;
      continue;
    }
    if (char === ')') {
      tokens.push({ type: 'rparen' });
      index += 1;
      continue;
    }
    if (char === '%') {
      tokens.push({ type: 'percent' });
      index += 1;
      continue;
    }
    if ('+-*/:×÷xX'.includes(char)) {
      const mapped = char === '×' ? '*' : char === '÷' || char === ':' ? '/' : char === 'x' || char === 'X' ? '*' : char;
      tokens.push({ type: 'op', value: mapped });
      index += 1;
      continue;
    }

    if (/[A-Za-z]/.test(char)) {
      let end = index;
      while (end < source.length && /[A-Za-z]/.test(source[end])) end += 1;
      const word = source.slice(index, end).toLowerCase();
      index = end;
      if (word === 'rp' || word === 'idr' || word === 'rupiah') continue;
      const operator = MATH_WORDS.get(word);
      if (!operator) throw new Error(`kata tidak dikenal: ${word}`);
      if (operator === '%') tokens.push({ type: 'percent' });
      else tokens.push({ type: 'op', value: operator });
      continue;
    }

    throw new Error(`karakter tidak dikenal: ${char}`);
  }

  return tokens;
}

function evaluateMathTokens(tokens) {
  let position = 0;
  const peek = () => tokens[position] || null;
  const peekAt = (offset) => tokens[position + offset] || null;
  const consume = () => tokens[position++];

  function parseExpression() {
    let value = parseTerm();
    while (true) {
      const token = peek();
      if (token && token.type === 'op' && (token.value === '+' || token.value === '-')) {
        consume();
        const right = parseTerm();
        value = token.value === '+' ? value + right : value - right;
      } else {
        break;
      }
    }
    return value;
  }

  function parseTerm() {
    let value = parseUnary();
    while (true) {
      const token = peek();
      if (!token) break;

      if (token.type === 'percent') {
        const after = peekAt(1);
        const isPostfix =
          !after ||
          after.type === 'rparen' ||
          (after.type === 'op' && ['*', '/', '+', '-'].includes(after.value));
        consume();
        if (isPostfix) {
          value = value / 100;
        } else {
          const right = parseUnary();
          if (right === 0) throw new Error('modulo nol');
          value = value % right;
        }
        continue;
      }

      if (token.type === 'op' && (token.value === '*' || token.value === '/')) {
        consume();
        const right = parseUnary();
        if (token.value === '/' && right === 0) throw new Error('pembagian nol');
        value = token.value === '*' ? value * right : value / right;
        continue;
      }

      if (token.type === 'number' || token.type === 'lparen') {
        value *= parseUnary();
        continue;
      }

      break;
    }
    return value;
  }

  function parseUnary() {
    const token = peek();
    if (token && token.type === 'op' && (token.value === '+' || token.value === '-')) {
      consume();
      const value = parseUnary();
      return token.value === '-' ? -value : value;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const token = peek();
    if (!token) throw new Error('ekspresi tidak lengkap');
    if (token.type === 'number') {
      consume();
      return token.value;
    }
    if (token.type === 'lparen') {
      consume();
      const value = parseExpression();
      const close = peek();
      if (!close || close.type !== 'rparen') throw new Error('kurung tidak tertutup');
      consume();
      return value;
    }
    throw new Error('token tidak terduga');
  }

  if (!tokens.length) throw new Error('ekspresi kosong');
  const result = parseExpression();
  if (position !== tokens.length) throw new Error('sisa token');
  return result;
}

/**
 * Safely evaluate a math expression with `+ - * / ( ) %`, including Indonesian
 * phrases (`dibagi`, `dikali`, `tambah`, `kurang`, `15% dari 250000`).
 * Returns `null` for anything invalid or unsafe.
 * @param {string} expr
 * @returns {number | null}
 */
export function safeEvaluateMath(expr) {
  if (typeof expr !== 'string') return null;
  const source = expr.trim();
  if (!source || source.length > 500) return null;

  try {
    const tokens = tokenizeMath(source);
    const result = evaluateMathTokens(tokens);
    if (!Number.isFinite(result)) return null;
    if (result === 0) return 0;
    const rounded = Number(result.toPrecision(12));
    return Number.isFinite(rounded) ? rounded : result;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

/**
 * @param {number} amount
 * @returns {string}
 */
export function formatRupiah(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return 'Rp 0';
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const absolute = Math.abs(rounded);
  let grouped;
  try {
    grouped = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(absolute);
  } catch {
    grouped = String(absolute).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  return `${sign}Rp ${grouped}`;
}

/**
 * @param {number} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '0 detik';
  if (value < 1000) return `${Math.round(value)} milidetik`;

  let seconds = Math.round(value / 1000);
  const days = Math.floor(seconds / 86400);
  seconds -= days * 86400;
  const hours = Math.floor(seconds / 3600);
  seconds -= hours * 3600;
  const minutes = Math.floor(seconds / 60);
  seconds -= minutes * 60;

  const parts = [];
  if (days) parts.push(`${days} hari`);
  if (hours) parts.push(`${hours} jam`);
  if (minutes) parts.push(`${minutes} menit`);
  if (seconds && !days) parts.push(`${seconds} detik`);
  if (!parts.length) return '0 detik';
  return parts.slice(0, 3).join(' ');
}

function formatNumber(value, maxFraction = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  try {
    return new Intl.NumberFormat('id-ID', { maximumFractionDigits: maxFraction }).format(number);
  } catch {
    return String(number);
  }
}

function formatDateLong(date) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(date);
  } catch {
    return date.toDateString();
  }
}

function formatClock(date) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date);
  } catch {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
}

function formatDateTimeLong(date) {
  return `${formatDateLong(date)} pukul ${formatClock(date)}`;
}

function timezoneLabel() {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (zone === 'Asia/Jakarta' || zone === 'Asia/Pontianak') return 'WIB';
    if (zone === 'Asia/Makassar') return 'WITA';
    if (zone === 'Asia/Jayapura') return 'WIT';
    return zone || 'waktu lokal';
  } catch {
    return 'waktu lokal';
  }
}

function sameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function greetingFor(hour) {
  if (hour >= 4 && hour < 11) return 'Pagi';
  if (hour >= 11 && hour < 15) return 'Siang';
  if (hour >= 15 && hour < 18) return 'Sore';
  return 'Malam';
}

/* ================================================================== */
/* Tool engine                                                         */
/* ================================================================== */

function uid(prefix) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return `${prefix}_${globalThis.crypto.randomUUID()}`;
    }
  } catch {
    /* ignore */
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function ok(tool, summary, data) {
  const result = { ok: true, tool, summary };
  if (data !== undefined) result.data = data;
  return result;
}

function fail(tool, summary, data) {
  const result = { ok: false, tool, summary };
  if (data !== undefined) result.data = data;
  return result;
}

function readState(store) {
  if (store && typeof store.getState === 'function') {
    try {
      return store.getState() || {};
    } catch {
      return {};
    }
  }
  if (store && typeof store === 'object') return store;
  return {};
}

function ensureCollections(draft) {
  for (const key of ['expenses', 'reminders', 'notes', 'memories', 'messages', 'timers']) {
    if (!Array.isArray(draft[key])) draft[key] = [];
  }
  if (!draft.settings || typeof draft.settings !== 'object') draft.settings = {};
  return draft;
}

function mutateState(store, mutator) {
  if (store && typeof store.update === 'function') {
    return store.update(mutator);
  }
  const state = readState(store);
  mutator(state);
  return state;
}

function toAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = parseIndonesianAmount(value);
    if (parsed != null) return parsed;
    const fallback = Number(value.replace(/[^\d.-]/g, ''));
    return Number.isFinite(fallback) && fallback > 0 ? fallback : null;
  }
  return null;
}

function toDate(value, now) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // ISO-like timestamps must be parsed as absolute dates, never as clock phrases.
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const iso = new Date(trimmed);
    if (!Number.isNaN(iso.getTime())) return iso;
  }

  const looksLikeText = /[A-Za-z]/.test(trimmed);
  if (looksLikeText) {
    const relative = parseReminderTime(trimmed, now);
    if (relative) return relative;
  }
  const direct = new Date(trimmed);
  if (!Number.isNaN(direct.getTime())) return direct;
  return looksLikeText ? null : parseReminderTime(trimmed, now);
}

function normalizeTags(input) {
  let tags = input;
  if (typeof tags === 'string') tags = tags.split(/[,#]/);
  if (!Array.isArray(tags)) return [];
  const cleaned = [];
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const value = tag.trim().replace(/^#/, '').toLowerCase();
    if (value && !cleaned.includes(value)) cleaned.push(value);
  }
  return cleaned.slice(0, 8);
}

function truncate(text, max = 80) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/**
 * Execute one Nurpii tool against the store.
 * @param {string} toolName
 * @param {Record<string, any>} [params]
 * @param {any} store
 * @param {{ now?: Date }} [context]
 * @returns {Promise<{ ok: boolean, tool: string, summary: string, data?: any, actionUrl?: string }>}
 */
export async function executeTool(toolName, params = {}, store, context = {}) {
  const name = typeof toolName === 'string' ? toolName : '';
  const args = params && typeof params === 'object' ? params : {};
  const now =
    context && context.now instanceof Date && !Number.isNaN(context.now.getTime())
      ? context.now
      : new Date();

  try {
    switch (name) {
      /* ---------------------------- expenses --------------------------- */
      case 'add_expense': {
        const amount = toAmount(args.amount ?? args.nominal ?? args.total ?? args.text);
        if (amount == null || amount <= 0) {
          return fail(
            name,
            'Nominal pengeluaran tidak valid. Sebutkan angka, misalnya "25rb" atau "Rp 35.000".'
          );
        }
        const category =
          (typeof args.category === 'string' && args.category.trim()) ||
          (typeof args.kategori === 'string' && args.kategori.trim()) ||
          'lainnya';
        const note =
          (typeof args.note === 'string' && args.note.trim()) ||
          (typeof args.catatan === 'string' && args.catatan.trim()) ||
          '';
        const replacePrev = Boolean(args.replace || args.cancelPrevious || args.ralat);
        const expense = {
          id: uid('exp'),
          amount,
          category,
          note,
          createdAt: now.toISOString()
        };

        mutateState(store, (draft) => {
          ensureCollections(draft);
          if (replacePrev && draft.expenses.length) {
            draft.expenses.pop();
          }
          draft.expenses.push(expense);
        });

        const state = readState(store);
        const expenses = Array.isArray(state.expenses) ? state.expenses : [];
        let todayTotal = 0;
        let todayCount = 0;
        for (const item of expenses) {
          const date = new Date(item.createdAt);
          if (!Number.isNaN(date.getTime()) && sameDay(date, now)) {
            todayTotal += Number(item.amount) || 0;
            todayCount += 1;
          }
        }

        const summaryParts = [`Tercatat pengeluaran ${formatRupiah(amount)}`];
        if (note) summaryParts.push(`untuk "${note}"`);
        summaryParts.push(`(${category}).`);
        summaryParts.push(`Total hari ini ${formatRupiah(todayTotal)} dari ${todayCount} catatan.`);
        return ok(name, summaryParts.join(' '), { expense, todayTotal, todayCount });
      }

      case 'list_expenses': {
        const state = readState(store);
        const all = Array.isArray(state.expenses) ? state.expenses.slice() : [];
        const range = typeof args.range === 'string' ? args.range.toLowerCase() : 'all';
        const category = typeof args.category === 'string' ? args.category.toLowerCase().trim() : '';

        const filtered = all.filter((item) => {
          if (category && String(item.category || '').toLowerCase() !== category) return false;
          const date = new Date(item.createdAt);
          if (Number.isNaN(date.getTime())) return false;
          if (range === 'today') return sameDay(date, now);
          if (range === 'week') return now.getTime() - date.getTime() <= 7 * 86400000;
          if (range === 'month') {
            return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
          }
          return true;
        });

        filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        const limitValue = Number(args.limit);
        const limit = Number.isFinite(limitValue) && limitValue > 0 ? Math.floor(limitValue) : 10;
        const total = filtered.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

        if (!filtered.length) {
          return ok(name, 'Belum ada pengeluaran yang cocok dengan filter itu.', {
            items: [],
            total: 0,
            count: 0
          });
        }

        const shown = filtered.slice(0, limit);
        const lines = shown.map((item) => {
          const label = item.note || item.category || 'pengeluaran';
          const categorySuffix = item.note && item.category ? ` (${item.category})` : '';
          return `• ${formatRupiah(item.amount)} — ${label}${categorySuffix}`;
        });
        const more = filtered.length > shown.length ? `\n… dan ${filtered.length - shown.length} lainnya.` : '';
        const summary = `Ada ${filtered.length} pengeluaran, total ${formatRupiah(total)}:\n${lines.join('\n')}${more}`;
        return ok(name, summary, { items: shown, total, count: filtered.length });
      }

      case 'delete_expense': {
        const state = readState(store);
        const expenses = Array.isArray(state.expenses) ? state.expenses : [];
        if (args.all === true) {
          if (!expenses.length) return ok(name, 'Belum ada pengeluaran untuk dihapus.', { deletedCount: 0 });
          const count = expenses.length;
          mutateState(store, (draft) => {
            ensureCollections(draft);
            draft.expenses = [];
          });
          return ok(name, `Semua catatan pengeluaran dihapus (${count} item).`, { deletedCount: count });
        }

        const id = typeof args.id === 'string' ? args.id : '';
        const noteQuery = String(args.note ?? args.query ?? args.category ?? '').toLowerCase().trim();

        let target = id ? expenses.find((item) => item.id === id) || null : null;
        if (!target && noteQuery) {
          target =
            expenses
              .slice()
              .reverse()
              .find(
                (item) =>
                  String(item.note || '').toLowerCase().includes(noteQuery) ||
                  String(item.category || '').toLowerCase().includes(noteQuery)
              ) || null;
        }
        if (!target && (args.latest === true || (!id && !noteQuery)) && expenses.length) {
          target = expenses[expenses.length - 1];
        }
        if (!target) {
          return fail(name, 'Pengeluaran tidak ditemukan. Cek daftar pengeluaran dulu, ya.');
        }

        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.expenses = draft.expenses.filter((item) => item.id !== target.id);
        });

        const label = target.note ? ` ("${target.note}")` : '';
        return ok(name, `Pengeluaran ${formatRupiah(target.amount)}${label} dihapus.`, { deleted: target });
      }

      /* ---------------------------- reminders -------------------------- */
      case 'add_reminder': {
        const title = String(args.title ?? args.text ?? args.reminder ?? args.note ?? '').trim();
        if (!title) return fail(name, 'Judul pengingat belum diisi.');

        let due = null;
        const dueInput =
          args.dueText ??
          args.due_text ??
          args.dueAt ??
          args.due_at ??
          args.when ??
          args.at ??
          args.due ??
          args.date;
        if (dueInput != null && String(dueInput).trim()) due = toDate(dueInput, now);

        if (!due && args.durationText != null) {
          const ms = parseDurationMs(String(args.durationText));
          if (ms) due = new Date(now.getTime() + ms);
        }
        if (!due && (args.inSeconds != null || args.inMinutes != null || args.inHours != null)) {
          const sec = Number(args.inSeconds || 0);
          const min = Number(args.inMinutes || 0);
          const hrs = Number(args.inHours || 0);
          const totalMs = sec * 1000 + min * 60000 + hrs * 3600000;
          if (Number.isFinite(totalMs) && totalMs > 0) due = new Date(now.getTime() + totalMs);
        }
        if (!due && typeof args.time === 'string') due = parseReminderTime(args.time, now);

        const replacePrev = Boolean(args.replace || args.cancelPrevious || args.ralat);
        const reminder = {
          id: uid('rem'),
          title,
          dueAt: due ? due.toISOString() : null,
          done: false,
          createdAt: now.toISOString()
        };

        mutateState(store, (draft) => {
          ensureCollections(draft);
          if (replacePrev && draft.reminders.length) draft.reminders.pop();
          draft.reminders.push(reminder);
        });

        const summary = due
          ? `Pengingat "${title}" dipasang untuk ${formatDateTimeLong(due)}.`
          : `Pengingat "${title}" disimpan tanpa waktu.`;
        return ok(name, summary, { reminder });
      }

      case 'list_reminders': {
        const state = readState(store);
        const reminders = Array.isArray(state.reminders) ? state.reminders.slice() : [];
        const includeDone = args.includeDone === true || args.include_done === true;
        const items = reminders.filter((item) => includeDone || !item.done);
        items.sort((a, b) => {
          const aTime = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
          const bTime = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
          return aTime - bTime;
        });

        if (!items.length) {
          return ok(name, 'Tidak ada pengingat aktif.', { items: [], count: 0 });
        }

        const lines = items.slice(0, 15).map((item) => {
          let status = 'tanpa waktu';
          if (item.done) {
            status = 'selesai';
          } else if (item.dueAt) {
            const due = new Date(item.dueAt);
            if (!Number.isNaN(due.getTime())) {
              status = due.getTime() < now.getTime() ? `terlambat (${formatDateTimeLong(due)})` : formatDateTimeLong(due);
            }
          }
          return `• ${item.title} — ${status}`;
        });
        const more = items.length > 15 ? `\n… dan ${items.length - 15} lainnya.` : '';
        return ok(name, `Ada ${items.length} pengingat:\n${lines.join('\n')}${more}`, {
          items,
          count: items.length
        });
      }

      case 'toggle_reminder': {
        const state = readState(store);
        const reminders = Array.isArray(state.reminders) ? state.reminders : [];
        const id = typeof args.id === 'string' ? args.id : '';
        const titleQuery = String(args.title ?? args.query ?? '').toLowerCase().trim();
        let target =
          (id ? reminders.find((item) => item.id === id) : null) ||
          (titleQuery
            ? reminders.slice().reverse().find((item) => String(item.title || '').toLowerCase().includes(titleQuery))
            : null);
        if (!target && (args.latest === true || (!id && !titleQuery)) && reminders.length) {
          target = reminders[reminders.length - 1];
        }

        if (!target) return fail(name, 'Pengingat tidak ditemukan.');

        const nextDone = typeof args.done === 'boolean' ? args.done : !target.done;
        mutateState(store, (draft) => {
          ensureCollections(draft);
          const item = draft.reminders.find((entry) => entry.id === target.id);
          if (item) item.done = nextDone;
        });

        return ok(
          name,
          `${nextDone ? 'Ditandai selesai' : 'Diaktifkan kembali'}: "${target.title}".`,
          { reminder: { ...target, done: nextDone } }
        );
      }

      case 'delete_reminder': {
        const state = readState(store);
        const reminders = Array.isArray(state.reminders) ? state.reminders : [];
        if (args.all === true) {
          if (!reminders.length) return ok(name, 'Tidak ada pengingat untuk dihapus.', { deletedCount: 0 });
          const count = reminders.length;
          mutateState(store, (draft) => {
            ensureCollections(draft);
            draft.reminders = [];
          });
          return ok(name, `Semua pengingat dihapus (${count} item).`, { deletedCount: count });
        }
        const id = typeof args.id === 'string' ? args.id : '';
        const titleQuery = String(args.title ?? args.query ?? '').toLowerCase().trim();
        let target =
          (id ? reminders.find((item) => item.id === id) : null) ||
          (titleQuery
            ? reminders.slice().reverse().find((item) => String(item.title || '').toLowerCase().includes(titleQuery))
            : null);
        if (!target && (args.latest === true || (!id && !titleQuery)) && reminders.length) {
          target = reminders[reminders.length - 1];
        }

        if (!target) return fail(name, 'Pengingat tidak ditemukan.');

        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.reminders = draft.reminders.filter((item) => item.id !== target.id);
        });

        return ok(name, `Pengingat "${target.title}" dihapus.`, { deleted: target });
      }

      /* ----------------------------- timers ---------------------------- */
      case 'start_timer': {
        let durationMs = null;
        if (args.durationMs != null) {
          durationMs = Number(args.durationMs);
        } else if (args.hours != null || args.minutes != null || args.seconds != null) {
          const h = Number(args.hours || 0);
          const m = Number(args.minutes || 0);
          const s = Number(args.seconds || 0);
          if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
            durationMs = h * 3600000 + m * 60000 + s * 1000;
          }
        } else if (args.durationText != null) {
          durationMs = parseDurationMs(String(args.durationText));
        } else if (args.duration != null) {
          if (typeof args.duration === 'number' && Number.isFinite(args.duration)) {
            const unitRaw = String(args.unit ?? args.units ?? '').trim().toLowerCase();
            if (unitRaw && DURATION_UNITS[unitRaw]) {
              durationMs = args.duration * DURATION_UNITS[unitRaw];
            } else if (/^(detik|sec|second|seconds|s)$/.test(unitRaw)) {
              durationMs = args.duration * 1000;
            } else if (/^(menit|mnt|min|minute|minutes|m)$/.test(unitRaw)) {
              durationMs = args.duration * 60000;
            } else if (/^(jam|hr|hrs|hour|hours|h)$/.test(unitRaw)) {
              durationMs = args.duration * 3600000;
            } else {
              // Bare numeric `duration` without unit: >= 1000 treated as ms, otherwise seconds (standard LLM convention).
              durationMs = args.duration >= 1000 ? args.duration : args.duration * 1000;
            }
          } else {
            durationMs = parseDurationMs(String(args.duration));
          }
        } else if (typeof args.text === 'string') {
          durationMs = parseDurationMs(args.text);
        }

        if (!Number.isFinite(durationMs) || durationMs <= 0) {
          return fail(name, 'Durasi timer tidak valid. Contoh: "5 menit" atau "30 detik".');
        }

        const label = String(args.label ?? args.name ?? 'Timer').trim() || 'Timer';
        const replacePrev = Boolean(args.replace || args.cancelPrevious || args.ralat);
        const timer = {
          id: uid('tmr'),
          label,
          durationMs,
          endsAt: now.getTime() + durationMs
        };

        mutateState(store, (draft) => {
          ensureCollections(draft);
          if (replacePrev) draft.timers = [];
          draft.timers.push(timer);
        });

        const endClock = formatClock(new Date(timer.endsAt));
        return ok(
          name,
          `Timer "${label}" berjalan selama ${formatDuration(durationMs)}. Berakhir pukul ${endClock}.`,
          { timer, replaced: replacePrev }
        );
      }

      case 'cancel_timer': {
        const state = readState(store);
        const timers = Array.isArray(state.timers) ? state.timers : [];
        const id = typeof args.id === 'string' ? args.id : '';

        if (id) {
          const target = timers.find((item) => item.id === id);
          if (!target) return fail(name, 'Timer tidak ditemukan.');
          mutateState(store, (draft) => {
            ensureCollections(draft);
            draft.timers = draft.timers.filter((item) => item.id !== id);
          });
          return ok(name, `Timer "${target.label || 'Timer'}" dibatalkan.`, { canceled: target });
        }

        if (!timers.length) return ok(name, 'Tidak ada timer yang sedang berjalan.', { canceled: [] });
        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.timers = [];
        });
        return ok(name, `Semua timer dibatalkan (${timers.length} timer).`, { canceled: timers });
      }

      /* ------------------------------ notes ---------------------------- */
      case 'add_note': {
        const content = String(args.content ?? args.text ?? args.note ?? '').trim();
        if (!content) return fail(name, 'Isi catatan masih kosong.');

        const tags = normalizeTags(args.tags);
        const note = {
          id: uid('note'),
          content,
          tags,
          createdAt: now.toISOString()
        };

        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.notes.push(note);
        });

        const tagText = tags.length ? ` dengan tag ${tags.map((tag) => `#${tag}`).join(' ')}` : '';
        return ok(name, `Catatan disimpan${tagText}.`, { note });
      }

      case 'list_notes': {
        const state = readState(store);
        const notes = Array.isArray(state.notes) ? state.notes.slice() : [];
        const query = String(args.query ?? args.search ?? '').toLowerCase().trim();
        const items = query
          ? notes.filter(
              (item) =>
                String(item.content || '').toLowerCase().includes(query) ||
                (Array.isArray(item.tags) && item.tags.some((tag) => String(tag).toLowerCase().includes(query)))
            )
          : notes;

        if (!items.length) {
          return ok(name, query ? `Tidak ada catatan yang cocok dengan "${query}".` : 'Belum ada catatan.', {
            items: [],
            count: 0
          });
        }

        const shown = items.slice(-15).reverse();
        const lines = shown.map((item) => {
          const tags = Array.isArray(item.tags) && item.tags.length ? ` [${item.tags.map((tag) => `#${tag}`).join(' ')}]` : '';
          return `• ${truncate(item.content, 90)}${tags}`;
        });
        const summary = `Ada ${items.length} catatan:\n${lines.join('\n')}`;
        return ok(name, summary, { items: shown, count: items.length });
      }

      case 'delete_note': {
        const state = readState(store);
        const notes = Array.isArray(state.notes) ? state.notes : [];
        if (args.all === true) {
          if (!notes.length) return ok(name, 'Belum ada catatan untuk dihapus.', { deletedCount: 0 });
          const count = notes.length;
          mutateState(store, (draft) => {
            ensureCollections(draft);
            draft.notes = [];
          });
          return ok(name, `Semua catatan dihapus (${count} item).`, { deletedCount: count });
        }
        const id = typeof args.id === 'string' ? args.id : '';
        const query = String(args.query ?? args.content ?? '').toLowerCase().trim();
        let target =
          (id ? notes.find((item) => item.id === id) : null) ||
          (query
            ? notes
                .slice()
                .reverse()
                .find((item) => String(item.content || '').toLowerCase().includes(query))
            : null);
        if (!target && (args.latest === true || (!id && !query)) && notes.length) {
          target = notes[notes.length - 1];
        }

        if (!target) return fail(name, 'Catatan tidak ditemukan.');

        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.notes = draft.notes.filter((item) => item.id !== target.id);
        });

        return ok(name, `Catatan "${truncate(target.content, 60)}" dihapus.`, { deleted: target });
      }

      /* ----------------------------- memories -------------------------- */
      case 'save_memory': {
        const fact = String(args.fact ?? args.text ?? args.memory ?? '').trim();
        if (!fact) return fail(name, 'Fakta yang mau diingat masih kosong.');

        const state = readState(store);
        const memories = Array.isArray(state.memories) ? state.memories : [];
        const existing = memories.find(
          (item) => String(item.fact || '').toLowerCase() === fact.toLowerCase()
        );
        if (existing) {
          return ok(name, `Sudah tersimpan di memori: "${existing.fact}".`, {
            memory: existing,
            duplicate: true
          });
        }

        const memory = { id: uid('mem'), fact, createdAt: now.toISOString() };
        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.memories.push(memory);
          const MAX_MEMORIES = 300;
          if (draft.memories.length > MAX_MEMORIES) {
            draft.memories.splice(0, draft.memories.length - MAX_MEMORIES);
          }
        });

        return ok(name, `Aku ingat: "${fact}".`, { memory });
      }

      case 'list_memories': {
        const state = readState(store);
        const memories = Array.isArray(state.memories) ? state.memories : [];
        if (!memories.length) return ok(name, 'Belum ada memori tersimpan.', { items: [], count: 0 });

        const shown = memories.slice(-20).reverse();
        const lines = shown.map((item) => `• ${item.fact}`);
        return ok(name, `Ada ${memories.length} memori:\n${lines.join('\n')}`, {
          items: shown,
          count: memories.length
        });
      }

      case 'delete_memory': {
        const state = readState(store);
        const memories = Array.isArray(state.memories) ? state.memories : [];
        if (args.all === true) {
          if (!memories.length) return ok(name, 'Belum ada memori untuk dihapus.', { deletedCount: 0 });
          const count = memories.length;
          mutateState(store, (draft) => {
            ensureCollections(draft);
            draft.memories = [];
          });
          return ok(name, `Semua memori dihapus (${count} item).`, { deletedCount: count });
        }
        const id = typeof args.id === 'string' ? args.id : '';
        const query = String(args.fact ?? args.query ?? '').toLowerCase().trim();
        let target =
          (id ? memories.find((item) => item.id === id) : null) ||
          (query
            ? memories.slice().reverse().find((item) => String(item.fact || '').toLowerCase().includes(query))
            : null);
        if (!target && (args.latest === true || (!id && !query)) && memories.length) {
          target = memories[memories.length - 1];
        }

        if (!target) return fail(name, 'Memori tidak ditemukan.');

        mutateState(store, (draft) => {
          ensureCollections(draft);
          draft.memories = draft.memories.filter((item) => item.id !== target.id);
        });

        return ok(name, `Memori "${target.fact}" dihapus.`, { deleted: target });
      }

      /* ------------------------ app controls --------------------------- */
      case 'update_settings': {
        const ALLOWED_VOICES = new Set(['Charon', 'Orus', 'Fenrir', 'Alnilam', 'Puck']);
        const patch = {};
        const changes = [];

        if (typeof args.userName === 'string' && args.userName.trim()) {
          patch.userName = args.userName.trim().slice(0, 40);
          changes.push(`nama panggilan jadi "${patch.userName}"`);
        }
        if (typeof args.voiceEnabled === 'boolean') {
          patch.voiceEnabled = args.voiceEnabled;
          changes.push(args.voiceEnabled ? 'suara diaktifkan' : 'suara dimatikan');
        }
        if (typeof args.jarvisVoice === 'string' && args.jarvisVoice.trim()) {
          const matched = [...ALLOWED_VOICES].find(
            (v) => v.toLowerCase() === args.jarvisVoice.trim().toLowerCase()
          );
          if (matched) {
            patch.jarvisVoice = matched;
            patch.ttsEngine = 'gemini_jarvis';
            changes.push(`karakter suara jadi ${matched}`);
          }
        }
        if (args.ttsEngine === 'gemini_jarvis' || args.ttsEngine === 'native') {
          patch.ttsEngine = args.ttsEngine;
          changes.push(`mesin suara jadi ${args.ttsEngine === 'gemini_jarvis' ? 'Jarvis AI' : 'Android Offline'}`);
        }
        if (typeof args.language === 'string' && /^(id-ID|en-US)$/i.test(args.language.trim())) {
          patch.language = args.language.trim().toLowerCase().startsWith('en') ? 'en-US' : 'id-ID';
          changes.push(`bahasa jadi ${patch.language}`);
        }
        if (typeof args.morningBriefingEnabled === 'boolean') {
          patch.morningBriefingEnabled = args.morningBriefingEnabled;
          changes.push(args.morningBriefingEnabled ? 'morning briefing aktif' : 'morning briefing dimatikan');
        }
        if (typeof args.morningBriefingTime === 'string' && /^\d{1,2}:\d{2}$/.test(args.morningBriefingTime.trim())) {
          const [h, m] = args.morningBriefingTime.trim().split(':');
          patch.morningBriefingTime = `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
          patch.morningBriefingEnabled = true;
          changes.push(`jam morning briefing jadi ${patch.morningBriefingTime}`);
        }
        if (typeof args.hapticsEnabled === 'boolean') {
          patch.hapticsEnabled = args.hapticsEnabled;
          changes.push(args.hapticsEnabled ? 'getaran aktif' : 'getaran dimatikan');
        }
        if (typeof args.soundEffectsEnabled === 'boolean') {
          patch.soundEffectsEnabled = args.soundEffectsEnabled;
          changes.push(args.soundEffectsEnabled ? 'efek suara HUD aktif' : 'efek suara HUD dimatikan');
        }

        if (!changes.length) {
          return fail(name, 'Tidak ada pengaturan valid yang diubah.');
        }

        if (store && typeof store.updateSettings === 'function') {
          store.updateSettings(patch);
        } else {
          mutateState(store, (draft) => {
            draft.settings = { ...(draft.settings || {}), ...patch };
          });
        }
        return ok(name, `Pengaturan diperbarui: ${changes.join(', ')}.`, { patch });
      }

      case 'clear_chat': {
        if (store && typeof store.clearMessages === 'function') {
          store.clearMessages();
        } else {
          mutateState(store, (draft) => {
            draft.messages = [];
          });
        }
        return ok(name, 'Riwayat percakapan sudah dibersihkan.', { cleared: true });
      }

      case 'open_hub': {
        const rawTab = String(args.tab ?? args.section ?? 'expenses').toLowerCase().trim();
        const tabMap = {
          pengeluaran: 'expenses',
          expense: 'expenses',
          expenses: 'expenses',
          pengingat: 'reminders',
          reminder: 'reminders',
          reminders: 'reminders',
          catatan: 'notes',
          note: 'notes',
          notes: 'notes',
          memori: 'memories',
          memory: 'memories',
          memories: 'memories'
        };
        const tab = tabMap[rawTab] || 'expenses';
        const labelMap = {
          expenses: 'Pengeluaran',
          reminders: 'Pengingat',
          notes: 'Catatan',
          memories: 'Memori'
        };
        return ok(name, `Membuka panel ${labelMap[tab]}.`, { uiAction: 'open_hub', tab });
      }

      case 'open_camera': {
        return ok(name, 'Membuka kamera Nurpii Vision.', { uiAction: 'open_camera' });
      }

      /* ---------------------------- utilities -------------------------- */
      case 'calculate': {
        const expression = String(args.expression ?? args.expr ?? args.text ?? args.query ?? '').trim();
        if (!expression) return fail(name, 'Ekspresi hitung masih kosong.');
        const result = safeEvaluateMath(expression);
        if (result == null) {
          return fail(
            name,
            `Aku belum bisa menghitung "${expression}". Coba tulis seperti 250000 - 15% atau (12 + 8) * 3.`
          );
        }
        const money = /rp|rupiah|ribu|\brb\b|juta|\bjt\b|harga|bayar|beli/i.test(expression);
        const formatted = money ? formatRupiah(result) : formatNumber(result, 6);
        return ok(name, `Hasil: ${formatted}`, { expression, result });
      }

      case 'daily_briefing': {
        const state = readState(store);
        const settings = state.settings || {};
        const userName =
          typeof settings.userName === 'string' && settings.userName.trim() ? settings.userName.trim() : 'Bos';
        const greeting = greetingFor(now.getHours());

        const expenses = Array.isArray(state.expenses) ? state.expenses : [];
        const reminders = Array.isArray(state.reminders) ? state.reminders : [];
        const timers = Array.isArray(state.timers) ? state.timers : [];
        const notes = Array.isArray(state.notes) ? state.notes : [];
        const memories = Array.isArray(state.memories) ? state.memories : [];

        const todayExpenses = expenses.filter((item) => {
          const date = new Date(item.createdAt);
          return !Number.isNaN(date.getTime()) && sameDay(date, now);
        });
        const todayTotal = todayExpenses.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

        const activeReminders = reminders.filter((item) => !item.done);
        const dueToday = activeReminders.filter((item) => {
          if (!item.dueAt) return false;
          const date = new Date(item.dueAt);
          if (Number.isNaN(date.getTime())) return false;
          return sameDay(date, now) || date.getTime() < now.getTime();
        });

        const activeTimers = timers.filter((item) => Number(item.endsAt) > now.getTime());

        const lines = [];
        lines.push(`Selamat ${greeting.toLowerCase()}, ${userName}!`);
        lines.push(`Hari ini ${formatDateLong(now)}, pukul ${formatClock(now)} ${timezoneLabel()}.`);
        lines.push(
          `• Pengeluaran hari ini: ${formatRupiah(todayTotal)}${
            todayExpenses.length ? ` (${todayExpenses.length} catatan)` : ' (belum ada catatan)'
          }.`
        );
        lines.push(
          `• Pengingat aktif: ${activeReminders.length}${
            dueToday.length ? `, ${dueToday.length} jatuh tempo atau terlambat` : ''
          }.`
        );
        if (activeTimers.length) {
          const soonest = activeTimers
            .slice()
            .sort((a, b) => Number(a.endsAt) - Number(b.endsAt))[0];
          const remaining = Math.max(0, Number(soonest.endsAt) - now.getTime());
          lines.push(
            `• Timer berjalan: ${activeTimers.length} (${
              soonest.label || 'Timer'
            } ${formatDuration(remaining)} lagi).`
          );
        } else {
          lines.push('• Timer berjalan: tidak ada.');
        }
        lines.push(`• Tersimpan: ${notes.length} catatan, ${memories.length} memori.`);
        lines.push(`${APP_NAME} siap. Mau mulai apa?`);

        return ok(name, lines.join('\n'), {
          greeting,
          date: formatDateLong(now),
          time: formatClock(now),
          expenses: { total: todayTotal, count: todayExpenses.length },
          reminders: { active: activeReminders.length, dueToday: dueToday.length },
          timers: activeTimers.map((item) => ({
            id: item.id,
            label: item.label,
            endsAt: item.endsAt,
            remainingMs: Math.max(0, Number(item.endsAt) - now.getTime())
          })),
          notes: notes.length,
          memories: memories.length
        });
      }

      case 'get_time': {
        const iso = now.toISOString();
        const clock = formatClock(now);
        const dateText = formatDateLong(now);
        const zone = timezoneLabel();
        return ok(name, `Sekarang ${dateText} pukul ${clock} ${zone}.`, {
          iso,
          time: clock,
          date: dateText,
          timezone: zone
        });
      }

      case 'open_whatsapp': {
        let phone = String(args.phone ?? args.number ?? args.to ?? '').replace(/[^\d+]/g, '');
        if (phone.startsWith('+')) phone = phone.slice(1);
        if (phone.startsWith('0')) phone = `62${phone.slice(1)}`;
        const message = String(args.message ?? args.text ?? '').trim();
        const base = phone ? `https://wa.me/${phone}` : 'https://wa.me/';
        const url = message ? `${base}?text=${encodeURIComponent(message)}` : base;

        const summary = phone
          ? `Siap buka WhatsApp ke +${phone}${message ? ' dengan pesan yang sudah disiapkan' : ''}.`
          : 'Siap buka WhatsApp. Pilih kontak tujuannya, ya.';
        const result = ok(name, summary, { url, phone: phone || null, message });
        result.actionUrl = url;
        return result;
      }

      case 'web_search': {
        const query = String(args.query ?? args.q ?? args.text ?? '').trim();
        if (!query) return fail(name, 'Kata kunci pencarian masih kosong.');
        const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
        const result = ok(name, `Aku siapkan pencarian web untuk "${query}".`, { url, query });
        result.actionUrl = url;
        return result;
      }

      default:
        return fail(name, `Tool "${name || 'unknown'}" tidak dikenal.`);
    }
  } catch (error) {
    const detail = error && error.message ? error.message : 'kesalahan tidak diketahui';
    return fail(name, `Terjadi kesalahan saat menjalankan ${name || 'tool'}: ${detail}`);
  }
}
