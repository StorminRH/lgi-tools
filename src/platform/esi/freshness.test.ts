import { describe, expect, it } from 'vitest';
import { answerExpiry, heldValidator, isEventCached } from './freshness';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const WALLET = '/characters/91/wallet/';
/** What answerExpiry says of an answer with no life left. */
const EXPIRED = 'expired';
const http = (seconds: number) => new Date(NOW + seconds * 1000).toUTCString();

const expiresIn = (path: string, headers: Record<string, string>) => {
  const expiresAt = answerExpiry(path, new Headers(headers), NOW);
  if (expiresAt === 0) return EXPIRED;
  return expiresAt === null ? null : (expiresAt - NOW) / 1000;
};

describe('answerExpiry', () => {
  it.each([
    { name: 'max-age counts from the Date, so it matches the Expires CCP sends beside it', headers: { 'Cache-Control': 'public, max-age=30, must-revalidate, stale-if-error=5', Date: http(-2), Expires: http(28) }, seconds: 28 },
    { name: 'max-age outranks a different Expires', headers: { 'Cache-Control': 'private, max-age=60', Expires: http(900) }, seconds: 60 },
    { name: 'max-age counts from now without a Date', headers: { 'Cache-Control': 'max-age=60' }, seconds: 60 },
    { name: 'Age is time already spent', headers: { 'Cache-Control': 'max-age=60', Age: '45', Date: http(0) }, seconds: 15 },
    { name: 'the older of Date and Age decides', headers: { 'Cache-Control': 'max-age=60', Age: '10', Date: http(-20) }, seconds: 40 },
    { name: 'a Date ahead of this clock adds no freshness', headers: { 'Cache-Control': 'max-age=60', Date: http(300) }, seconds: 60 },
    { name: 'an unreadable Age or Date is ignored', headers: { 'Cache-Control': 'max-age=60', Age: 'old', Date: 'today' }, seconds: 60 },
    { name: 'directives read in any case, spacing or quoting', headers: { 'Cache-Control': 'Public , MAX-AGE = "60"' }, seconds: 60 },
    { name: 'the first of a repeated directive wins', headers: { 'Cache-Control': 'max-age=60, max-age=600' }, seconds: 60 },
    { name: 'max-age=0 is already expired', headers: { 'Cache-Control': 'max-age=0', Expires: http(900) }, seconds: EXPIRED },
    { name: 'no-cache is already expired', headers: { 'Cache-Control': 'no-cache, max-age=60', Expires: http(900) }, seconds: EXPIRED },
    { name: 'no-store is already expired', headers: { 'Cache-Control': 'private, no-store', Expires: http(900) }, seconds: EXPIRED },
    { name: 'no-cache about named fields leaves the lifetime alone', headers: { 'Cache-Control': 'no-cache="Set-Cookie, X-Pages", max-age=60' }, seconds: 60 },
    { name: 'a max-age that is not a number settles nothing', headers: { 'Cache-Control': 'max-age=soon', Expires: http(900) }, seconds: null },
    { name: 'a bare max-age settles nothing', headers: { 'Cache-Control': 'max-age', Expires: http(900) }, seconds: null },
    { name: 'an absurd max-age stays a date', headers: { 'Cache-Control': 'max-age=99999999999999999999' }, seconds: 2 ** 31 },
    { name: 'a lifetime its Age has used up is already expired', headers: { 'Cache-Control': 'max-age=60', Age: '60' }, seconds: EXPIRED },
    { name: 'an absurd Age stays a date', headers: { 'Cache-Control': 'max-age=60', Age: '99999999999999999999' }, seconds: EXPIRED },
    { name: 'an Age with trailing text is ignored', headers: { 'Cache-Control': 'max-age=60', Age: '12oops' }, seconds: 60 },
    { name: 'a signed Age is ignored', headers: { 'Cache-Control': 'max-age=60', Age: '-12' }, seconds: 60 },
    { name: 'a decimal Age is ignored', headers: { 'Cache-Control': 'max-age=60', Age: '1.5' }, seconds: 60 },
    { name: 'a Date that is not an HTTP date is ignored', headers: { 'Cache-Control': 'max-age=60', Date: '0' }, seconds: 60 },
    { name: 'a directive inside a quoted value, escapes and all, is not one', headers: { 'Cache-Control': 'foo="a\\", max-age=777, test", max-age=60' }, seconds: 60 },
    { name: 'a bare no-cache outranks one about named fields', headers: { 'Cache-Control': 'no-cache="Set-Cookie", max-age=60, no-cache' }, seconds: EXPIRED },
    { name: 'Expires loses the Age already spent', headers: { Date: http(0), Age: '50', Expires: http(60) }, seconds: 10 },
    { name: 'Expires keeps its own lifetime when the Date is ahead of this clock', headers: { Date: http(300), Expires: http(360) }, seconds: 60 },
    { name: 'Expires is absolute when the Date is behind', headers: { Date: http(-20), Expires: http(40) }, seconds: 40 },
    { name: 'an Expires that is not a date is already expired', headers: { Expires: '0' }, seconds: EXPIRED },
    { name: 'Expires stands where Cache-Control names no lifetime', headers: { 'Cache-Control': 'public', Expires: http(900) }, seconds: 900 },
    { name: 'no headers settle nothing', headers: {}, seconds: null },
  ])('$name', ({ headers, seconds }) => {
    expect(expiresIn(WALLET, headers as Record<string, string>)).toBe(seconds);
  });

  it('never lets a far or past Expires pace an event-cached read, only its Cache-Control', () => {
    for (const read of ['skills', 'skillqueue', 'location', 'online']) {
      const path = `/characters/91/${read}/`;
      expect(expiresIn(path, { 'Cache-Control': 'private', Expires: http(86_400) }), read).toBeNull();
      expect(expiresIn(path, { Expires: http(-5) }), read).toBeNull();
      expect(expiresIn(path, { 'Cache-Control': 'private, max-age=60', Expires: http(86_400) }), read).toBe(60);
    }
    expect(expiresIn('/characters/91/ship/', { Expires: http(5) })).toBe(5);
  });
});

it('knows an event-cached read by its whole path', () => {
  expect(isEventCached('/characters/91/skills')).toBe(true);
  expect(isEventCached('/characters/{character_id}/online/')).toBe(true);
  expect(isEventCached('/characters/91/ship/')).toBe(false);
  expect(isEventCached('/characters/91/skills/extra/')).toBe(false);
});

it('holds the ETag for the next ask unless the answer said no-store', () => {
  const held = (cacheControl: string) => heldValidator(new Headers({ ETag: '"a"', 'Cache-Control': cacheControl }));
  expect(held('private, max-age=60')).toBe('"a"');
  expect(held('no-cache')).toBe('"a"');
  expect(held('private, no-store')).toBeNull();
  expect(heldValidator(new Headers())).toBeNull();
});
