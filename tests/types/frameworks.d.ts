/**
 * Just enough of each framework to typecheck the examples' use of
 * `@mapshq/sdk`. The frameworks themselves are not dependencies of MapsHQ.
 */

interface ExampleInputEvent { target: HTMLInputElement, currentTarget: HTMLInputElement }

declare namespace JSX {
  type Element = unknown
  interface IntrinsicElements {
    input: { onChange?: (event: ExampleInputEvent) => void, onInput?: (event: ExampleInputEvent) => void, [prop: string]: unknown }
    [tag: string]: Record<string, unknown>
  }
}

declare module 'react' {
  export function useMemo<T>(make: () => T, deps: unknown[]): T
  export function useRef<T>(value: T): { current: T }
  export function useState<T>(value: T): [T, (value: T) => void]
}

declare module 'react-native' {
  export const FlatList: (props: Record<string, unknown>) => unknown
  export const Pressable: (props: Record<string, unknown>) => unknown
  export const Text: (props: Record<string, unknown>) => unknown
  export const TextInput: (props: Record<string, unknown>) => unknown
  export const View: (props: Record<string, unknown>) => unknown
}

declare module 'solid-js' {
  export function createSignal<T>(value: T): [() => T, (value: T) => void]
  export const For: (props: Record<string, unknown>) => unknown
  export const Show: (props: Record<string, unknown>) => unknown
}

declare module 'vue' {
  export function ref<T>(value: T): { value: T }
}

declare function defineProps<T>(): T
declare function defineEmits<T extends { select: [place: unknown] }>(): (event: 'select', ...payload: T['select']) => void
declare function useRuntimeConfig(): { public: { mapshqKey: unknown } }
declare function ref<T>(value: T): { value: T }
declare function state<T>(value: T): { (): T, set: (value: T) => void }
