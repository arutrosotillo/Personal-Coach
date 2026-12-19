"use server";

import { revalidatePath } from "next/cache";

import { requireProfileId } from "@/server/auth/current-user";
import {
  disconnectWithings,
  syncWithings,
  type WithingsSyncResult,
} from "@/server/services/withings.service";

/** Trae lo nuevo de la báscula. Se llama al abrir la app y con "Actualizar". */
export async function syncWithingsAction(
  manual: boolean,
): Promise<WithingsSyncResult> {
  try {
    const result = await syncWithings(await requireProfileId(), {
      manual: manual === true,
    });
    if (result.importedDates.length > 0 || result.status === "reauth") {
      revalidatePath("/");
      revalidatePath("/progress");
    }
    return result;
  } catch (error) {
    console.error("syncWithingsAction", error);
    return { status: "error", importedDates: [] };
  }
}

export async function disconnectWithingsAction(): Promise<{ ok: boolean }> {
  try {
    await disconnectWithings(await requireProfileId());
  } catch (error) {
    console.error("disconnectWithingsAction", error);
    return { ok: false };
  }
  revalidatePath("/");
  revalidatePath("/settings");
  return { ok: true };
}
