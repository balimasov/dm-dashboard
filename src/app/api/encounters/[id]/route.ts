import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { parseJsonBody } from "@/lib/apiRoute";
import { getEncounter, removeEncounter, updateEncounter } from "@/lib/db";
import { encounterUpdateSchema } from "@/lib/schemas";

export async function PATCH(req: Request, ctx: RouteContext<"/api/encounters/[id]">) {
  const denied = await requireRole("dm");
  if (denied) return denied;

  const { id } = await ctx.params;
  const parsed = await parseJsonBody(req, encounterUpdateSchema);
  if ("error" in parsed) return parsed.error;

  const updated = updateEncounter(id, parsed.data);
  if (!updated) {
    return NextResponse.json({ error: "Encounter not found." }, { status: 404 });
  }
  return NextResponse.json(updated);
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/encounters/[id]">) {
  const denied = await requireRole("dm");
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!getEncounter(id)) {
    return NextResponse.json({ error: "Encounter not found." }, { status: 404 });
  }
  removeEncounter(id);
  return NextResponse.json({ ok: true });
}
