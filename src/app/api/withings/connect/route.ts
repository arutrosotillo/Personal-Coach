import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/server/auth/current-user";
import {
  buildAuthorizeUrl,
  getWithingsConfig,
  withingsRedirectUri,
} from "@/server/withings/client";
import { createOAuthState } from "@/server/withings/crypto";

/** Empieza la conexión: manda a Withings a pedir permiso. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { origin } = request.nextUrl;
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const config = getWithingsConfig();
  if (!config) {
    return NextResponse.redirect(new URL("/settings?withings=config", origin));
  }
  return NextResponse.redirect(
    buildAuthorizeUrl(
      config,
      withingsRedirectUri(origin),
      createOAuthState(user.userId, new Date()),
    ),
  );
}
