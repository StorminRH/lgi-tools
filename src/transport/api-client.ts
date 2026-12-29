import { decodeEndpointResponse, networkFailure } from './decode';
import { COMPACT_RESPONSE_HEADER, endpointUrl } from './endpoint';
import type {
  EndpointContract,
  OutcomeOf,
  RequestInputOf,
  RequiresUrlInput,
  UrlInputOf,
} from './endpoint';

export type CallInit = Pick<RequestInit, 'signal' | 'cache' | 'keepalive'>;

export type BodyArg<TEndpoint extends EndpointContract> = TEndpoint['request'] extends null
  ? { body?: never }
  : { body: RequestInputOf<TEndpoint> };

export type EndpointCallInit<TEndpoint extends EndpointContract> = CallInit &
  UrlInputOf<TEndpoint> &
  BodyArg<TEndpoint>;

export type EndpointCallArgs<TEndpoint extends EndpointContract> =
  TEndpoint['request'] extends null
    ? RequiresUrlInput<TEndpoint> extends true
      ? [init: EndpointCallInit<TEndpoint>]
      : [init?: EndpointCallInit<TEndpoint>]
    : [init: EndpointCallInit<TEndpoint>];

/**
 * Calls a declared endpoint. Never rejects: transport and decode failures
 * resolve as `{ ok: false, kind: 'network' }`, so callers branch on `ok`
 * instead of wrapping the call in try/catch.
 */
export async function apiFetch<const TEndpoint extends EndpointContract>(
  endpoint: TEndpoint,
  ...args: EndpointCallArgs<TEndpoint>
): Promise<OutcomeOf<TEndpoint>> {
  const [init] = args;
  const url = init === undefined ? endpoint.path : endpointUrl(endpoint, init);

  let response: Response;
  try {
    const options = requestInit(endpoint, init);
    if (endpoint.compactResponse) {
      options.headers = { ...options.headers, [COMPACT_RESPONSE_HEADER]: '1' };
    }
    response = await fetch(url, { method: endpoint.method, ...options });
  } catch (cause) {
    return networkFailure(cause);
  }

  try {
    return await decodeEndpointResponse(endpoint, response);
  } catch (cause) {
    return networkFailure(cause);
  }
}

function requestInit(
  endpoint: EndpointContract,
  init: (CallInit & { body?: unknown; params?: unknown; query?: unknown }) | undefined,
): RequestInit {
  if (init === undefined) return {};
  const { body, params: _params, query: _query, ...rest } = init;
  return {
    ...(endpoint.request === null
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    ...rest,
  };
}
