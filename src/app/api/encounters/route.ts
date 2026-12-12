import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { parseJsonBody } from "@/lib/apiRoute";
import { createEncounter, listEncounters } from "@/lib/db";
import { blankEncounter } from "@/lib/encounter/encounterDefaults";
import { encounterCreateSchema } from "@/lib/schemas";

/**
 * Encounters are DM prep — they hold who the DM plans to send against the
 * party — so every handler here is DM-only, reads included. A player has no
 * Encounter Builder button at all, and enemy data is already withheld from
 * their `/api/creatures` for the same reason.
 */
export async function GET(req: Request) {
  const denied = await requireRole("dm");
  if (denied) return denied;

  const campaignId = new URL(req.url).searchParams.get("campaignId");
  if (!campaignId) {
    return NextResponse.json({ error: "campaignId query param is required." }, { status: 400 });
  }
  return NextResponse.json(listEncounters(campaignId));
}

export async function POST(req: Request) {
  const denied = await requireRole("dm");
  if (denied) return denied;

  const parsed = await parseJsonBody(req, encounterCreateSchema);
  if ("error" in parsed) return parsed.error;

  const encounter = createEncounter(blankEncounter(parsed.data.campaignId, parsed.data.name));
  return NextResponse.json(encounter, { status: 201 });
}
