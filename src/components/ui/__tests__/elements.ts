import { isValidElement, type ReactElement } from 'react';

export type ElementProps = Record<string, unknown> & { children?: unknown };

/** Visit the supplied JSX in tree order without rendering child components. */
export function* elements<P extends { children?: unknown } = ElementProps>(
  node: unknown,
): Generator<ReactElement<P>> {
  if (Array.isArray(node)) {
    for (const child of node) yield* elements<P>(child);
    return;
  }
  if (!isValidElement<P>(node)) return;
  yield node;
  yield* elements<P>(node.props.children);
}
