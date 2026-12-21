import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DEFAULT_NOTICE, validateNotice, activeNotice, irelandDate, getNotice, saveNotice, emailNoticeMessage } = require('../services/storeNotice');
const SystemState = require('../models/SystemState');

afterEach(() => vi.restoreAllMocks());

describe('editable store notice', () => {
  it('migrates the current dispatch notice and preserves every language', () => {
    expect(activeNotice(DEFAULT_NOTICE, new Date('2027-01-10T23:59:59Z'))).toMatchObject({ enabled: true, messages: { en: expect.stringContaining('10 January 2027'), de: expect.any(String) } });
    expect(activeNotice(DEFAULT_NOTICE, new Date('2027-01-11T00:00:00Z'))).toBeNull();
  });
  it('includes only opted-in, currently active notices in customer emails', () => {
    const now = new Date('2027-01-01T12:00:00Z');
    expect(emailNoticeMessage(DEFAULT_NOTICE, now)).toContain('10 January 2027');
    expect(emailNoticeMessage({ ...DEFAULT_NOTICE, enabled: false }, now)).toBe('');
    expect(emailNoticeMessage({ ...DEFAULT_NOTICE, placements: { ...DEFAULT_NOTICE.placements, email: false } }, now)).toBe('');
    expect(emailNoticeMessage(DEFAULT_NOTICE, new Date('2027-01-11T00:00:00Z'))).toBe('');
    expect(validateNotice({ ...DEFAULT_NOTICE, placements: { allPages: true, product: true, checkout: true, cart: true } }).placements.email).toBe(true);
    expect(validateNotice({ ...DEFAULT_NOTICE, messages: { en: 'New collection' }, placements: { allPages: true, product: true, checkout: true, cart: true } }).placements.email).toBe(false);
  });
  it('uses Irish calendar dates even during summer time', () => {
    expect(irelandDate(new Date('2027-07-01T23:05:00Z'))).toBe('2027-07-02');
    const scheduled = { ...DEFAULT_NOTICE, startDate: '2027-07-02', endDate: '2027-07-02' };
    expect(activeNotice(scheduled, new Date('2027-07-01T22:59:00Z'))).toBeNull();
    expect(activeNotice(scheduled, new Date('2027-07-01T23:05:00Z'))).toEqual(scheduled);
    expect(activeNotice({ ...scheduled, enabled: false }, new Date('2027-07-02T12:00:00Z'))).toBeNull();
  });
  it('rejects invalid dates, blank enabled copy, reversed dates and empty placement', () => {
    expect(() => validateNotice({ ...DEFAULT_NOTICE, endDate: '2027-02-30' })).toThrow();
    expect(() => validateNotice({ ...DEFAULT_NOTICE, startDate: '2027-02-01' })).toThrow();
    expect(() => validateNotice({ ...DEFAULT_NOTICE, messages: { en: '' } })).toThrow();
    expect(() => validateNotice({ ...DEFAULT_NOTICE, placements: { allPages: false, product: false, checkout: false, cart: false } })).toThrow();
  });
  it('requires an admin session and CSRF header to edit, and hides disabled copy from public readers', async () => {
    const express = require('express');
    const cookieParser = require('cookie-parser');
    const jwt = require('jsonwebtoken');
    const { csrf } = require('../middleware/csrf');
    const app = express();
    app.use(express.json(), cookieParser(), csrf);
    app.use('/api/settings', require('../routes/settings'));
    let stored = { ...DEFAULT_NOTICE };
    vi.spyOn(SystemState, 'findOne').mockImplementation(() => ({ lean: async () => ({ value: stored }) }));
    vi.spyOn(SystemState, 'findOneAndUpdate').mockImplementation(async (_filter, patch) => { stored = patch.$set.value; return {}; });
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise(resolve => server.once('listening', resolve));
      const base = 'http://127.0.0.1:' + server.address().port + '/api/settings/store-notice';
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': '1' };
      const cookie = 'token=' + jwt.sign({ role: 'admin' }, process.env.JWT_SECRET);
      const body = { ...DEFAULT_NOTICE, enabled: false, messages: { en: 'Draft notice' } };
      expect((await fetch(base + '/admin')).status).toBe(401);
      expect((await fetch(base + '/admin', { method: 'PUT', headers, body: JSON.stringify(body) })).status).toBe(401);
      expect((await fetch(base + '/admin', { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status).toBe(403);
      expect((await fetch(base + '/admin', { method: 'PUT', headers: { ...headers, Cookie: cookie }, body: JSON.stringify(body) })).status).toBe(200);
      expect(await fetch(base).then(r => r.json())).toBeNull();
      expect(await fetch(base + '/admin', { headers: { Cookie: cookie } }).then(r => r.json())).toMatchObject({ enabled: false, messages: { en: 'Draft notice' } });
    } finally { await new Promise(resolve => server.close(resolve)); }
  });

  it('persists a disabled notice and never falls back to the holiday message', async () => {
    const disabled = { ...DEFAULT_NOTICE, enabled: false };
    const write = vi.spyOn(SystemState, 'findOneAndUpdate').mockResolvedValue({});
    await saveNotice(disabled);
    expect(write).toHaveBeenCalledWith({ key: 'storeNotice' }, { $set: { value: disabled } }, { upsert: true });
    vi.spyOn(SystemState, 'findOne').mockReturnValue({ lean: async () => ({ value: disabled }) });
    expect(await getNotice({ fresh: true })).toEqual(disabled);
    expect(activeNotice(await getNotice())).toBeNull();
  });
});
