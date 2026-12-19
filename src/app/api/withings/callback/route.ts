import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser, requireProfileId } from "@/server/auth/current-user";
import {
  connectWithings,
  syncWithings,
} from "@/server/services/withings.service";
import { withingsRedirectUri } from "@/server/withings/client";
import { isValidOAuthState } from "@/server/withings/crypto";

/**
 * Vuelta de Withings. El perfil sale de la SESIÓN, no de la dirección; el
 * `state` solo demuestra que esta misma persona empezó la conexión.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { origin, searchParams } = request.nextUrl;
  const back = (result: string) =>
    NextResponse.redirect(new URL(`/settings?withings=${result}`, origin));

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  if (!isValidOAuthState(searchParams.get("state"), user.userId, new Date())) {
    return back("error");
  }
  const code = searchParams.get("code");
  // Sin código = se pulsó "Cancelar" en Withings.
  if (!code) return back("cancelled");

  try {
    const profileId = await requireProfileId();
    await connectWithings(profileId, code, withingsRedirectUri(origin));
    // Si esto falla la conexión ya está hecha: se reintenta al abrir la app.
    await syncWithings(profileId);
    return back("connected");
  } catch (error) {
    console.error("withings callback", error);
    return back("error");
  }
}
