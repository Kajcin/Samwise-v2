// Helpers for component tests: a fake API behind fetch, and mounting with Pinia, the
// router and translations, the way the app runs.
import { flushPromises, mount, type ComponentMountingOptions } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { vi } from 'vitest';
import type { Component } from 'vue';
import { createMemoryHistory, createRouter, type RouteRecordRaw, type Router } from 'vue-router';
import { i18n, useLang, type Lang } from './i18n';

/** What a fake endpoint answers: a body (status 200; undefined is a 204), or `reply(status, body)`. */
export class Reply {
  constructor(
    readonly status: number,
    readonly body?: unknown,
  ) {}
}
export const reply = (status: number, body?: unknown) => new Reply(status, body);

export interface ApiCall {
  method: string;
  path: string;
  /** The URL's query, e.g. { status: 'open' }. */
  query: Record<string, string>;
  body: unknown;
}

type Handler = (call: ApiCall) => unknown;
/** A fake endpoint: a handler, or a fixed answer. */
export type Endpoint =
  | Handler
  | Reply
  | Record<string, unknown>
  | unknown[]
  | string
  | number
  | boolean
  | null
  | undefined;

/**
 * Replaces fetch with fake endpoints, keyed "METHOD /path" (the path without its query;
 * ":id"-style segments match anything). Records every call. An unknown endpoint fails the
 * test with a clear message.
 */
export function fakeApi(handlers: Record<string, Endpoint>) {
  const calls: ApiCall[] = [];
  const routes = Object.entries(handlers).map(([key, handler]) => {
    const [method, pattern] = key.split(' ') as [string, string];
    const regex = new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+')}$`);
    return { method, regex, handler };
  });

  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://localhost');
    const method = init.method ?? 'GET';
    let body: unknown = undefined;
    if (init.body instanceof Blob) body = init.body;
    else if (typeof init.body === 'string') body = JSON.parse(init.body);
    const call: ApiCall = {
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
    };
    calls.push(call);
    const route = routes.find((r) => r.method === method && r.regex.test(url.pathname));
    if (!route) throw new Error(`No fake API endpoint for ${method} ${url.pathname}`);
    const result =
      typeof route.handler === 'function' ? await (route.handler as Handler)(call) : route.handler;
    const answer = result instanceof Reply ? result : new Reply(200, result);
    const { status, body: responseBody } = answer;
    if (responseBody === undefined) {
      return new Response(null, { status: status === 200 ? 204 : status });
    }
    return new Response(JSON.stringify(responseBody), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  return {
    calls,
    /** The calls to one endpoint ("POST /api/beds"). */
    callsTo(key: string) {
      const [method, path] = key.split(' ');
      const regex = new RegExp(`^${path!.replace(/:[^/]+/g, '[^/]+')}$`);
      return calls.filter((c) => c.method === method && regex.test(c.path));
    },
  };
}

export interface MountOptions {
  /** Routes for the test router; the component is shown at `path`. */
  routes?: RouteRecordRaw[];
  path?: string;
  lang?: Lang;
  /** The signed-in user (the auth store is filled in). */
  user?: { id: string; email: string } | null;
  props?: Record<string, unknown>;
  attachTo?: HTMLElement;
}

/**
 * Mounts a page or component with a fresh Pinia, a memory router at `path`, and the
 * translations in `lang` (English by default), and waits for it to load.
 */
export async function mountPage(
  component: Component,
  options: MountOptions = {},
): Promise<{ wrapper: ReturnType<typeof mount>; router: Router; pinia: Pinia }> {
  const pinia = createPinia();
  setActivePinia(pinia);
  if (options.user !== undefined) {
    const { useAuthStore } = await import('./core/auth');
    const auth = useAuthStore();
    auth.signedOut(); // the session is known: nothing to ask the API
    auth.user = options.user;
  }
  useLang(options.lang ?? 'en');
  const router = createRouter({
    history: createMemoryHistory(),
    routes: options.routes ?? [{ path: '/:any(.*)*', component: { template: '<div />' } }],
  });
  await router.push(options.path ?? '/');
  await router.isReady();
  const mountOptions: ComponentMountingOptions<Component> = {
    global: { plugins: [pinia, router, i18n] },
    props: options.props,
    attachTo: options.attachTo,
  };
  const wrapper = mount(component, mountOptions);
  await settle();
  return { wrapper, router, pinia };
}

/** Lets pending fetches and re-renders finish. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await flushPromises();
}
