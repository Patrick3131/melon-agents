import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export function cn(...classes: ClassValue[]) {
  return twMerge(clsx(classes));
}

export function definitionHref(id: string) {
  return "/agents/" + encodeURIComponent(id);
}
