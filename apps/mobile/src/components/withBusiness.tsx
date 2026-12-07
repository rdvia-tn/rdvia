import type { ComponentType } from "react";
import { useLoadedBusiness, type LoadedBusiness } from "../lib/business";
import { Loading } from "./ui";

/** A screen that needs the member's business: shows a spinner while it loads (or reloads after a switch). */
export function withBusiness(Screen: ComponentType<{ b: LoadedBusiness }>) {
  return function BusinessScreen() {
    const b = useLoadedBusiness();
    return b ? <Screen b={b} /> : <Loading />;
  };
}
