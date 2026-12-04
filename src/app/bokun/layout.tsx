import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { SHARE_COOKIE, cookieIsValid, isShareMode } from "@/lib/share-gate";

/**
 * Second check behind src/proxy.ts. The page is a client component, so the
 * gate has to run in a server layout before any HTML is sent.
 */
export default async function BokunLayout({ children }: { children: React.ReactNode }) {
  if (isShareMode()) {
    const jar = await cookies();
    if (!cookieIsValid(jar.get(SHARE_COOKIE)?.value)) notFound();
  }
  return children;
}
