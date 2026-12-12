"use client";

import { useCallback, useEffect, useState } from "react";
import { Encounter } from "@/lib/types";
import { apiFetch, parseJsonOrThrow } from "@/lib/apiClient";

/** What `updateEncounter` may change — the server owns `id`, `campaignId` and the timestamps. */
export type EncounterChanges = Partial<Omit<Encounter, "id" | "campaignId" | "createdAt" | "updatedAt">>;

/**
 * The campaign's saved encounters. Unlike `useCreatures`, there is no server-
 * provided initial list: encounters are DM prep that only the Encounter
 * Builder panel reads, so they are fetched when the panel mounts rather than
 * shipped with every dashboard page load. `encounters` is `null` until that
 * first fetch settles.
 *
 * Writes are not optimistic and not merged locally: the panel keeps its own
 * draft of the open encounter and persists it explicitly (Save), so each call
 * here just round-trips and then swaps in the server's copy.
 */
export function useEncounters(campaignId: string) {
  const [encounters, setEncounters] = useState<Encounter[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/api/encounters?campaignId=${encodeURIComponent(campaignId)}`)
      .then((res) => parseJsonOrThrow<Encounter[]>(res, "Failed to load encounters"))
      .then((list) => {
        if (!cancelled) setEncounters(list);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Failed to load encounters");
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  const addEncounter = useCallback(
    async (name?: string): Promise<Encounter> => {
      const res = await apiFetch("/api/encounters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, name }),
      });
      const created = await parseJsonOrThrow<Encounter>(res, "Failed to create encounter");
      setEncounters((prev) => [...(prev ?? []), created]);
      return created;
    },
    [campaignId]
  );

  const updateEncounter = useCallback(async (id: string, changes: EncounterChanges): Promise<Encounter> => {
    const res = await apiFetch(`/api/encounters/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    });
    const updated = await parseJsonOrThrow<Encounter>(res, "Failed to save encounter");
    setEncounters((prev) => (prev ?? []).map((e) => (e.id === id ? updated : e)));
    return updated;
  }, []);

  const duplicateEncounter = useCallback(async (id: string): Promise<Encounter> => {
    const res = await apiFetch(`/api/encounters/${id}/duplicate`, { method: "POST" });
    const copy = await parseJsonOrThrow<Encounter>(res, "Failed to duplicate encounter");
    setEncounters((prev) => [...(prev ?? []), copy]);
    return copy;
  }, []);

  const removeEncounter = useCallback(async (id: string): Promise<void> => {
    const res = await apiFetch(`/api/encounters/${id}`, { method: "DELETE" });
    await parseJsonOrThrow<{ ok: boolean }>(res, "Failed to remove encounter");
    setEncounters((prev) => (prev ?? []).filter((e) => e.id !== id));
  }, []);

  return { encounters, loadError, addEncounter, updateEncounter, duplicateEncounter, removeEncounter };
}
