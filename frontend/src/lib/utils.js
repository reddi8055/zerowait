import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { API } from "./api";

export const DEFAULT_RESTAURANT_COVER = "/placeholders/restaurant-cover.svg";
export const DEFAULT_RESTAURANT_LOGO = "/placeholders/restaurant-logo.svg";

const FOOD_PLACEHOLDERS = {
  starter: "/placeholders/food-starter.svg",
  main: "/placeholders/food-main.svg",
  dessert: "/placeholders/food-dessert.svg",
  drink: "/placeholders/food-drink.svg",
};

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function getDefaultFoodImage(category) {
  return FOOD_PLACEHOLDERS[category] || FOOD_PLACEHOLDERS.main;
}

export function resolveImageUrl(url, fallback = "") {
  if (!url || typeof url !== "string") return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;

  // Normalize legacy hardcoded local upload URLs onto the configured API base
  if (trimmed.startsWith("http://localhost:5000/uploads/")) {
    return `${API}${trimmed.slice("http://localhost:5000".length)}`;
  }
  if (trimmed.startsWith("/uploads/")) {
    return `${API}${trimmed}`;
  }
  return trimmed;
}

export function getRestaurantCoverUrl(rest) {
  const raw = rest?.coverImage?.url || rest?.imageUrl || "";
  return resolveImageUrl(raw, DEFAULT_RESTAURANT_COVER);
}

export function getRestaurantLogoUrl(rest) {
  const raw = rest?.logo?.url || "";
  return resolveImageUrl(raw, "");
}

export function getMenuItemImageUrl(item) {
  const raw = item?.image?.url || item?.imageUrl || "";
  return resolveImageUrl(raw, getDefaultFoodImage(item?.category));
}

export function cleanImageUrl(url) {
  return resolveImageUrl(url, "");
}
