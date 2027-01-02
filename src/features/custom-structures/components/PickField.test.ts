import { expect, test, vi } from 'vitest';
import { elements } from '@/components/ui/__tests__/elements';
import * as Combobox from '@/components/ui/combobox';
import { PickField } from './PickField';

type Handler = (...args: never[]) => unknown;

test('a press picks the item behind the pressed option even when names repeat, and only typing reaches the field', () => {
  const onValueChange = vi.fn();
  const onPick = vi.fn();
  const tree = [
    ...elements(
      PickField({
        value: 'Ama',
        onValueChange,
        onPick,
        options: [
          { key: '1021', label: 'Amamake Raitaru', meta: 'Amamake', item: { structureId: 1021 } },
          { key: '1022', label: 'Amamake Raitaru', meta: 'Amamake', item: { structureId: 1022 } },
        ],
      }),
    ),
  ];
  const root = tree.find((node) => node.type === Combobox.Root)!.props;
  const items = tree.filter((node) => node.type === Combobox.Item).map((node) => node.props);
  const change = (value: string, reason: string, inputType?: string) => {
    const event = Object.assign(new Event('input'), { inputType });
    (root.onValueChange as Handler)(...([value, { reason, event }] as never[]));
  };

  expect(root.items).toEqual(['1021', '1022']);
  expect(items.map((item) => [item.value, item.onClick])).toEqual([
    ['1021', undefined],
    ['1022', undefined],
  ]);

  // Base UI commits a press as one change carrying the pressed item's value.
  change('1022', 'item-press');
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ structureId: 1022 });
  expect(onValueChange).not.toHaveBeenCalled();

  change('Amam', 'input-change', 'insertText');
  expect(onValueChange).toHaveBeenCalledExactlyOnceWith('Amam', false);
  change('Amamake', 'input-change', 'insertFromPaste');
  expect(onValueChange).toHaveBeenLastCalledWith('Amamake', true);
  expect(onPick).toHaveBeenCalledOnce();
});
