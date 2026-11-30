import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/*/admin", "/*/login", "/*/booking/", "/*/contact/thanks"] },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
