import { useSyncExternalStore } from "react";

// A native fragment link emits hashchange. Next also uses pushState for
// same-profile routes, which is observable via the Navigation API.
function subscribe(sync: () => void) {
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  const changed = () => queueMicrotask(sync);
  navigation?.addEventListener("currententrychange", changed);
  window.addEventListener("hashchange", sync);
  window.addEventListener("popstate", sync);
  return () => {
    navigation?.removeEventListener("currententrychange", changed);
    window.removeEventListener("hashchange", sync);
    window.removeEventListener("popstate", sync);
  };
}

export function useDetailHash(onlyRole = false) {
  return useSyncExternalStore(subscribe, () => {
    const hash = window.location.hash;
    if (!onlyRole) return hash;
    return hash.startsWith("#role/") ? hash.split("/", 2).join("/") : "";
  }, () => "");
}
