'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;

function formatHotelDate(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(value);
    const dateParts = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  }
  const date = String(value).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

function normalizeHotelDate(value) {
  const date = formatHotelDate(value);
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? date
    : null;
}

function calculateHotelNights(checkIn, checkOut) {
  const start = normalizeHotelDate(checkIn);
  const end = normalizeHotelDate(checkOut);
  if (!start || !end) return 0;
  const toDayNumber = (date) => {
    const [year, month, day] = date.split('-').map(Number);
    return Date.UTC(year, month - 1, day) / DAY_MS;
  };
  return Math.max(0, toDayNumber(end) - toDayNumber(start));
}

module.exports = { formatHotelDate, normalizeHotelDate, calculateHotelNights };
