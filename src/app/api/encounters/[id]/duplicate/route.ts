import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { duplicateEncounter } from "@/lib/db";

/** Saves a copy of the encounter as another variant (DM-only, like every encounter route). */
export async function POST(_req: Request, ctx: RouteContext<"/api/encounters/[id]/duplicate">) {
  const denied = await requireRole("dm");
  if (denied) return denied;

  const { id } = await ctx.params;
  const copy = duplicateEncounter(id);
  if (!copy) {
    return NextResponse.json({ error: "Encounter not found." }, { status: 404 });
  }
  return NextResponse.json(copy, { status: 201 });
}
