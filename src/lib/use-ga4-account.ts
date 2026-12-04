"use client";

import { useEffect, useState } from "react";

const KEY = "ga4-selected-property-id";
const EVENT = "ga4accountchange";

export function useSelectedGA4Property() {
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setPropertyId(localStorage.getItem(KEY));
    setHydrated(true);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<string | null>).detail;
      setPropertyId(detail || null);
    };
    window.addEventListener(EVENT, onChange);
    return () => window.removeEventListener(EVENT, onChange);
  }, []);

  return { propertyId, hydrated };
}

export function selectGA4Property(id: string | null) {
  if (typeof window === "undefined") return;
  if (id) localStorage.setItem(KEY, id);
  else localStorage.removeItem(KEY);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: id }));
}

export type GA4PropertySummary = {
  id: string;
  name: string;
  account: string;
};
