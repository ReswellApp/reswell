import { unstable_cache } from "next/cache"
import { getTopCitiesDirectory } from "@/lib/services/topCitiesDirectory"
import type { TopCitiesDirectory } from "@/lib/types/top-cities-directory"
import { getDb } from "@/lib/supabase/db"

/** Hourly cache for the public `/cities/top` directory. */
export const TOP_CITIES_DIRECTORY_CACHE_TAG = "top-cities-directory"
export const TOP_CITIES_DIRECTORY_REVALIDATE_SECONDS = 60 * 60

const getCachedTopCitiesDirectoryPayload = unstable_cache(
  async (): Promise<TopCitiesDirectory> => {
    const supabase = getDb({ consistency: "eventual", purpose: "analytics" })
    return getTopCitiesDirectory(supabase)
  },
  ["top-cities-directory-v1"],
  {
    revalidate: TOP_CITIES_DIRECTORY_REVALIDATE_SECONDS,
    tags: [TOP_CITIES_DIRECTORY_CACHE_TAG],
  },
)

const EMPTY_TOP_CITIES_DIRECTORY: TopCitiesDirectory = {
  cities: [],
  totalCities: 0,
  totalListings: 0,
}

/**
 * Never throws: when the database can't be reached (for example while `next build`
 * prerenders city pages) this returns an empty directory. The failure isn't cached
 * by `unstable_cache`, so the next revalidation tries the database again.
 */
export async function getCachedTopCitiesDirectory(): Promise<TopCitiesDirectory> {
  try {
    if (process.env.NODE_ENV === "development") {
      const supabase = getDb({ consistency: "eventual", purpose: "analytics" })
      return await getTopCitiesDirectory(supabase)
    }
    return await getCachedTopCitiesDirectoryPayload()
  } catch (error) {
    console.error("[getCachedTopCitiesDirectory] falling back to an empty directory", error)
    return EMPTY_TOP_CITIES_DIRECTORY
  }
}
