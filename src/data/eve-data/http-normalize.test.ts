import { expect, it } from 'vitest';
import { parseBlueprintActivities } from './activities';
import { normalizeSdeRow } from './http-normalize';
import type { SdeJsonlName } from './sde-tables';
import { activities, pairs } from './__fixtures__/http-rows';

it.each(Object.keys(pairs) as SdeJsonlName[])('maps HTTP %s to the ZIP reader contract', (name) => {
  const [key, id, fields, expected = fields] = pairs[name];
  expect(normalizeSdeRow(name, { [key]: id, ...fields })).toEqual({ _key: id, ...expected });
  expect(() => normalizeSdeRow(name, { [key]: id + 0.5, ...fields })).toThrow(name);
  expect(() => normalizeSdeRow(name, { [key]: id, _key: id, ...fields })).toThrow(name);
});

it('retains numeric precision, zero values and the blueprint projection across representations', () => {
  const type = normalizeSdeRow('types', JSON.parse('{"typeID":0,"groupID":0,"name":{"en":"#System"},"mass":1}'));
  expect(type).toEqual(JSON.parse('{"_key":0,"groupID":0,"name":{"en":"#System"},"mass":1.0}'));
  const blueprint = normalizeSdeRow('blueprints', {
    blueprintTypeID: 681, maxProductionLimit: 300, activities,
  });
  expect(parseBlueprintActivities(blueprint.activities)).toEqual(parseBlueprintActivities(activities));
});

it.each<[SdeJsonlName, unknown]>([
  ['types', null],
  ['types', { typeID: 0, groupID: 0, name: {} }],
  ['typeDogma', { typeID: 18, dogmaAttributes: [{ attributeID: 182, value: '3386' }], dogmaEffects: [] }],
  ['blueprints', { blueprintTypeID: 681, maxProductionLimit: 300, activities: { copying: {} } }],
  ['mapStargates', { stargateID: 50000001, solarSystemID: 30000777, destination: {} }],
  ['industryModifierSources', { typeID: 35836, reaction: { time: [{ attributeID: 2721 }] } }],
])('rejects malformed %s records instead of silently dropping fields', (name, row) => {
  expect(() => normalizeSdeRow(name, row)).toThrow(name);
});
