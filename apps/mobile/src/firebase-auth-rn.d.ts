// The React Native build of firebase/auth exports getReactNativePersistence, but the package's top-level "types"
// condition points TypeScript at the web typings, which omit it. Declare it here, as typed in
// @firebase/auth/dist/rn/index.rn.d.ts.
import type { Persistence, ReactNativeAsyncStorage } from "firebase/auth";

declare module "firebase/auth" {
  export function getReactNativePersistence(storage: ReactNativeAsyncStorage): Persistence;
}
