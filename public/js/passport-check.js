(function () {
  'use strict';

  const selectors = 'input[name="customerPassport[]"], input.customerPassportInput';
  let socket;
  let reconnectDelay = 1000;
  let reconnectTimer;
  const pending = new WeakMap();

  function setStatus(input, text, className) {
    const status = input.closest('.passport-check-field')?.querySelector('.passport-status');
    if (!status) return;
    status.textContent = text || '';
    status.className = `passport-status ${className || ''}`.trim();
  }

  function check(input) {
    const passport = input.value.trim().toUpperCase();
    clearTimeout(input._passportCheckTimer);
    if (passport.length < 2) {
      pending.delete(input);
      setStatus(input, '', '');
      return;
    }
    input._passportCheckTimer = setTimeout(() => {
      pending.set(input, { passport });
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        setStatus(input, 'Checking connection...', 'checking');
        return;
      }
      setStatus(input, 'Checking passport...', 'checking');
      socket.send(JSON.stringify({ type: 'passport-check', passport, excludeVoucherId: window.PASSPORT_CHECK_EXCLUDE_VOUCHER_ID || null }));
    }, 300);
  }

  function connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(`${protocol}//${window.location.host}/ws/passport-check`);
    socket.addEventListener('open', () => {
      reconnectDelay = 1000;
      document.querySelectorAll(selectors).forEach(check);
    });
    socket.addEventListener('message', (event) => {
      let result;
      try { result = JSON.parse(event.data); } catch (_) { return; }
      if (result.type !== 'passport-result') return;
      document.querySelectorAll(selectors).forEach((input) => {
        if (input.value.trim().toUpperCase() !== result.passport) return;
        const request = pending.get(input);
        if (!request || request.passport !== result.passport) return;
        if (result.error) setStatus(input, result.message, 'error');
        else if (result.active) setStatus(input, result.message, 'active');
        else if (result.exists) setStatus(input, result.message, 'inactive');
        else setStatus(input, result.message, 'available');
      });
    });
    socket.addEventListener('close', () => {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 10000);
    });
  }

  document.addEventListener('input', (event) => {
    if (event.target.matches(selectors)) check(event.target);
  });
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll(selectors).forEach(check);
    connect();
  });
}());
