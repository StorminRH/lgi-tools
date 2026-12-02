import { expect, onTestFinished, test, vi } from 'vitest';
import { deferWork, setWorkDeferrer } from './deferred-work';

test('deferWork runs a task now without a deferrer or when it declines, and hands it over when it accepts', async () => {
  onTestFinished(() => {
    setWorkDeferrer(null);
  });

  const unhosted = vi.fn(async () => {});
  await deferWork(unhosted);
  expect(unhosted).toHaveBeenCalledOnce();

  const accepted = vi.fn(async () => {});
  const deferred: (() => Promise<void>)[] = [];
  setWorkDeferrer((next) => {
    deferred.push(next);
    return true;
  });
  await deferWork(accepted);
  expect(accepted).not.toHaveBeenCalled();
  expect(deferred).toEqual([accepted]);

  const declined = vi.fn(async () => {});
  setWorkDeferrer(() => false);
  await deferWork(declined);
  expect(declined).toHaveBeenCalledOnce();
});

test('deferWork reaches a separately loaded copy of the module, as Next loads one per layer', async () => {
  onTestFinished(() => {
    setWorkDeferrer(null);
  });
  const deferred: (() => Promise<void>)[] = [];
  setWorkDeferrer((next) => {
    deferred.push(next);
    return true;
  });
  vi.resetModules();
  const routeCopy = await import('./deferred-work');
  const task = vi.fn(async () => {});

  await routeCopy.deferWork(task);

  expect(task).not.toHaveBeenCalled();
  expect(deferred).toEqual([task]);
});
