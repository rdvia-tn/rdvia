/** Same shape as the English messages, every leaf a string. Keeps `fr` and `ar` in step with `en`. */
export type Messages<T> = { readonly [K in keyof T]: T[K] extends string ? string : Messages<T[K]> };
