'use strict';

const { vouchers, appSettings } = require('../database/models');

const SETTING_KEY = 'voucherExpiryHoursAfterDeparture';
const DEFAULT_EXPIRY_HOURS = 24;
const CHECK_INTERVAL_MS = 60 * 1000;
const PAKISTAN_OFFSET_HOURS = 5;

function dateParts(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { year: Number(values.year), month: Number(values.month) - 1, day: Number(values.day) };
}

function departureDate(dateValue, timeValue) {
  const parts = dateParts(dateValue);
  if (!parts) return null;

  const time = String(timeValue || '00:00:00').split(':');
  const hour = Number(time[0]) || 0;
  const minute = Number(time[1]) || 0;
  const second = Number.parseInt(time[2], 10) || 0;
  // Flight dates/times are entered in Pakistan time. Build the instant explicitly
  // instead of using the server's local timezone.
  const result = new Date(Date.UTC(
    parts.year,
    parts.month,
    parts.day,
    hour - PAKISTAN_OFFSET_HOURS,
    minute,
    second,
    0
  ));
  return Number.isNaN(result.getTime()) ? null : result;
}

async function getExpiryHours() {
  const setting = await appSettings.findOne({ where: { key: SETTING_KEY } });
  const value = Number(setting?.value);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_EXPIRY_HOURS;
}

function getVoucherDeparture(voucher) {
  return departureDate(voucher.departureFlightDate, voucher.departureFlightTakeOffTime);
}

function isVoucherExpired(voucher, hours, now = new Date()) {
  const departure = getVoucherDeparture(voucher);
  if (!departure) return false;

  const expiresAt = new Date(departure.getTime() + (hours * 60 * 60 * 1000));
  return expiresAt <= now;
}

async function expireVouchers() {
  const hours = await getExpiryHours();
  const now = new Date();
  const activeVouchers = await vouchers.findAll({
    where: { status: 'active' },
    attributes: ['id', 'voucherNo', 'departureFlightDate', 'departureFlightTakeOffTime'],
  });

  for (const voucher of activeVouchers) {
    if (isVoucherExpired(voucher, hours, now)) {
      await voucher.update({ status: 'inactive' });
      console.log(`Voucher ${voucher.voucherNo || voucher.id} expired automatically after departure.`);
    }
  }
}

module.exports = {
  expireVouchers,
  CHECK_INTERVAL_MS,
  getExpiryHours,
  getVoucherDeparture,
  isVoucherExpired
};
