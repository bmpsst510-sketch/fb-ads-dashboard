import type { MetadataRoute } from "next";
import { isShareMode } from "@/lib/share-gate";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  if (isShareMode()) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return { rules: { userAgent: "*", allow: "/" } };
}
