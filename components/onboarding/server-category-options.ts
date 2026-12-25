import { SERVER_MODES } from "../../lib/server-modes";

export const SERVER_CATEGORY_OPTIONS = SERVER_MODES;

export type ServerCategoryValue = typeof SERVER_CATEGORY_OPTIONS[number]["value"];

export function getServerCategoryOption(value?: string | null) {
  return SERVER_CATEGORY_OPTIONS.find((option) => option.value === value) ?? null;
}

export function isServerCategoryValue(value: string): value is ServerCategoryValue {
  return SERVER_CATEGORY_OPTIONS.some((option) => option.value === value);
}
