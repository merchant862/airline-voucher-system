'use strict';

const jwt = require('jsonwebtoken');
const { WebSocketServer } = require('ws');
const { Op } = require('sequelize');
const { customers, vouchers } = require('../database/models');

function parseCookies(header) {
  return header.split(';').reduce((cookies, part) => {
    const separator = part.indexOf('=');
    if (separator === -1) return cookies;
    cookies[part.slice(0, separator).trim()] = decodeURIComponent(part.slice(separator + 1).trim());
    return cookies;
  }, {});
}

function rejectUpgrade(socket, status) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function normalizePassport(value) {
  return String(value || '').trim().toUpperCase();
}

function attachPassportCheckWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  server.on('upgrade', (request, socket, head) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    if (requestUrl.pathname !== '/ws/passport-check') return rejectUpgrade(socket, '404 Not Found');
    try {
      const token = parseCookies(request.headers.cookie || '').adminToken;
      if (!token) throw new Error('Missing admin token');
      request.admin = jwt.verify(token, process.env.SECRET);
    } catch (_) {
      return rejectUpgrade(socket, '401 Unauthorized');
    }
    wss.handleUpgrade(request, socket, head, (client) => wss.emit('connection', client, request));
  });

  wss.on('connection', (socket) => {
    socket.on('message', async (raw) => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch (_) { return; }
      if (message.type !== 'passport-check') return;

      const passport = normalizePassport(message.passport);
      const excludeVoucherId = Number.parseInt(message.excludeVoucherId, 10);
      if (passport.length < 2 || passport.length > 64) {
        return socket.send(JSON.stringify({ type: 'passport-result', passport, exists: false, active: false, message: '' }));
      }

      try {
        const matches = await customers.findAll({ attributes: ['voucherId'], where: { customerPassport: passport }, raw: true });
        const voucherIds = [...new Set(matches.map((match) => Number(match.voucherId)).filter((id) => Number.isInteger(id) && id > 0 && id !== excludeVoucherId))];
        const existingVouchers = voucherIds.length
          ? await vouchers.findAll({ attributes: ['id', 'voucherNo', 'status'], where: { id: { [Op.in]: voucherIds } }, raw: true })
          : [];
        const activeVouchers = existingVouchers.filter((voucher) => voucher.status === 'active');
        socket.send(JSON.stringify({
          type: 'passport-result', passport,
          exists: existingVouchers.length > 0,
          active: activeVouchers.length > 0,
          message: activeVouchers.length ? 'Voucher active' : existingVouchers.length ? 'Voucher inactive' : 'Customer does not exist.',
          vouchers: existingVouchers.map(({ voucherNo, status }) => ({ voucherNo, status }))
        }));
      } catch (error) {
        console.error('Passport WebSocket check failed:', error);
        socket.send(JSON.stringify({ type: 'passport-result', passport, exists: false, active: false, error: true, message: 'Passport check is temporarily unavailable' }));
      }
    });
  });

  return wss;
}

module.exports = { attachPassportCheckWebSocket };
