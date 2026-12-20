import { NextRequest } from "next/server";
import { allowRequest, tooManyRequests } from "@/lib/rateLimit";
import { getAdminSession } from "@/lib/adminAuth";
import { ingestSubmission } from "@/lib/ingest";

export async function POST(req: NextRequest) {
  // Public, and every call does two catalogue lookups and sends two emails.
  // The limit is there to stop scripts, so the admin adding songs in bulk
  // is not held to it.
  const isAdmin = Boolean(await getAdminSession());
  if (!isAdmin) {
    const gate = await allowRequest("ingest", req);
    if (!gate.allowed) {
      return tooManyRequests(
        gate.retryAfterSeconds,
        "That's a lot of submissions at once. Give it an hour and try the rest."
      );
    }
  }

  const body = await req.json();
  return ingestSubmission(body, isAdmin);
}
