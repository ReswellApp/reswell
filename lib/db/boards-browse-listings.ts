import type { SupabaseClient } from "@supabase/supabase-js"
import type { PostgrestClientOptions, PostgrestFilterBuilder } from "@supabase/postgrest-js"
import { applyListingsLocationTextFilter } from "@/lib/listing-location-or-filter"
import {
  hydrateCardListingImages,
  type ListingImageForCard,
} from "@/lib/listing-image-display"
import {
  boardTypeForDbFromBrowseParam,
  BOARDS_BROWSE_DEFAULT_SORT,
  BOARDS_BROWSE_TOP_PICKS_SORT,
  normalizedBoardsBrowseTypeFromParam,
  type BoardsBrowseSearchParams,
} from "@/lib/marketplace-slug-metadata"
import { sortRecordsByIdOrder } from "@/lib/utils/sort-by-id-order"
import { listBoardsBrowseTopPickListingIdsOrdered } from "@/lib/db/boards-browse-top-picks"
import {
  BOARDS_BROWSE_ROTATE_ID_SCAN_SORT,
  boardsBrowseDailyRotateSeed,
  compareRotateIdRowsForDailyRotate,
  listingCreatedAtMs,
  orderListingIdsForDailyRotate,
  prependPinnedListingIds,
  shouldFallbackBoardsBrowseRotate,
} from "@/lib/utils/boards-browse-daily-rotate"
import { isBoardsBrowseSuppressionSortAvailable } from "@/lib/db/boards-browse-suppressed-admin"
import {
  boardDimensionBrowseFieldsFromSearchParams,
  boardDimensionBrowseIlikeTokens,
  type BoardDimensionBrowseFields,
} from "@/lib/utils/board-dimension-browse-filter"
import { isUuidString } from "@/lib/utils/isUuid"
import { listActiveSurfboardIdsWithSearchTags } from "@/lib/db/listings"
import { listingSearchTagSlugsForStyles } from "@/lib/listing-search-tags"
import { categoryIdsForBrowseBoardTypes } from "@/lib/utils/board-type-from-category-id"
import {
  lengthBucketBySlug,
  volumeBucketBySlug,
  type BoardsBrowseFacetSelections,
} from "@/lib/boards-browse-facets"
import {
  executeNearbyBrowseFallback,
  type NearbyBrowseFallbackKind,
} from "@/lib/utils/boards-browse-fallback"

/**
 * Explicit chain type so `async function` return is not inferred as `PostgrestSingleResponse`
 * (PostgREST builders are `PromiseLike` their own HTTP result).
 */
export type SurfboardBrowseListingsQuery = PostgrestFilterBuilder<
  PostgrestClientOptions,
  // Generated `Database` type is not wired for this client; keep builder chain loose.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  Record<string, unknown>,
  Record<string, unknown>[],
  unknown,
  unknown,
  unknown
>

export type BoardBrowseListingRow = {
  id: string
  slug: string | null
  user_id: string
  title: string
  price: number | string
  compare_at_price?: number | string | null
  is_good_deal?: boolean | null
  status: string
  created_at?: string
  latitude?: number | null
  longitude?: number | null
  local_pickup?: boolean | null
  shipping_available?: boolean | null
  primary_image_url?: string | null
  primary_thumbnail_url?: string | null
  tile_gallery_images?: unknown
  listing_images?: ListingImageForCard[] | null
  categories?: { name?: string | null } | null | { name?: string | null }[] | null
  board_type?: string | null
  condition?: string | null
  suppressed_on_boards_browse?: boolean | null
}

/**
 * Smallest public surfboard tile projection. Filter-only columns stay in WHERE
 * clauses and private pricing, shipping-pack, and guest-token columns never
 * cross the PostgREST boundary.
 */
const SURFBOARD_BROWSE_LISTING_COLUMNS = `
  id,
  slug,
  user_id,
  title,
  price,
  compare_at_price,
  is_good_deal,
  status,
  created_at,
  latitude,
  longitude,
  local_pickup,
  shipping_available,
  primary_image_url,
  primary_thumbnail_url,
  tile_gallery_images,
  board_type,
  condition,
  suppressed_on_boards_browse
`

export const SURFBOARD_BROWSE_LISTING_SELECT = `
  ${SURFBOARD_BROWSE_LISTING_COLUMNS},
  categories (name)
`

// 30 fills full rows on 2/3-col and lg 4-col grids (xl 5-col leaves a short last row),
// trading a slightly shorter page for ~25% less HTML + image decode per browse page.
export const BOARDS_BROWSE_PAGE_SIZE = 30

export const LOCATION_FALLBACK_RADIUS_MI = 100
export const LOCATION_FALLBACK_WIDE_RADIUS_MI = 2200
/**
 * Max listings fetched for HTML radius/nearest post-processing (Postgres path).
 * Lower than the old 500-row cap so TTFB stays reasonable; ES geo_distance does not use this.
 */
export const GEO_BROWSE_HTML_MAX_ROWS = 180

export function suppressedBrowseRank(row: BoardBrowseListingRow): number {
  return row.suppressed_on_boards_browse === true ? 1 : 0
}

/**
 * Capture the full PostgREST error (code/details/hint), not just `.message`.
 * A bare `.message` can be a truncated/non-JSON response body (e.g. a query that
 * timed out mid-stream), which hides the real cause in logs.
 */
function describeBrowseQueryError(
  error: { message?: string; code?: string; details?: string; hint?: string } | null,
): string {
  if (!error) return "unknown error"
  return JSON.stringify({
    code: error.code ?? null,
    message: error.message ?? null,
    details: error.details ?? null,
    hint: error.hint ?? null,
  })
}

export function compareBoardBrowseRows(
  a: BoardBrowseListingRow,
  b: BoardBrowseListingRow,
  sort: string,
): number {
  const supDiff = suppressedBrowseRank(a) - suppressedBrowseRank(b)
  if (supDiff !== 0) return supDiff

  const pa = Number(a.price ?? 0)
  const pb = Number(b.price ?? 0)
  const ta = new Date(a.created_at ?? 0).getTime()
  const tb = new Date(b.created_at ?? 0).getTime()
  if (sort === "price-low") return pa - pb
  if (sort === "price-high") return pb - pa
  if (sort === "price-newest") {
    const priceDiff = pb - pa
    if (priceDiff !== 0) return priceDiff
  }
  return tb - ta
}

/** Default unfiltered `/boards` sort: admin pins first, then 24h seeded shuffle (`sort=top-picks` kept for URL compat). */
export function isBoardsBrowseTopPicksSort(sort: string): boolean {
  return sort === BOARDS_BROWSE_TOP_PICKS_SORT
}

/** Seeded daily shuffle; new-this-window listings first; suppressed last. */
export function compareBoardBrowseRowsDailyRotate(
  a: BoardBrowseListingRow,
  b: BoardBrowseListingRow,
  seed: string,
): number {
  return compareRotateIdRowsForDailyRotate(
    {
      id: a.id,
      suppressed: a.suppressed_on_boards_browse === true,
      createdAtMs: listingCreatedAtMs(a.created_at),
    },
    {
      id: b.id,
      suppressed: b.suppressed_on_boards_browse === true,
      createdAtMs: listingCreatedAtMs(b.created_at),
    },
    seed,
  )
}

export type SurfboardBrowseFilterParams = {
  boardType: string
  condition: string
  query: string
  brand?: string
  model?: string
  brandId?: string
  brandModelId?: string
  dimensionFields?: BoardDimensionBrowseFields
  legacyDimensions?: string
  facets?: BoardsBrowseFacetSelections
  minPrice?: number
  maxPrice?: number
  geoBbox?: { lat: number; lng: number; radiusMiles: number }
  locationTextFilter?: string
  /** When true, only listings where the seller offers shipping. */
  shippingAvailable?: boolean
  /** When true, only listings that offer local pickup. */
  localPickupAvailable?: boolean
}

const ROTATE_ID_PAGE_SIZE = 1000
const ROTATE_ID_MAX = 20_000

async function listSurfboardBrowseRotateIdRows(
  supabase: SupabaseClient,
  params: { boardType: string; condition: string },
): Promise<{ id: string; suppressed: boolean }[]> {
  const includeSuppressed = await isBoardsBrowseSuppressionSortAvailable(supabase)
  const selectColumns = includeSuppressed
    ? "id, created_at, suppressed_on_boards_browse"
    : "id, created_at"
  const rows: { id: string; suppressed: boolean; createdAtMs: number }[] = []
  let from = 0
  while (from < ROTATE_ID_MAX) {
    const to = from + ROTATE_ID_PAGE_SIZE - 1
    const chain = (await buildSurfboardBrowseBaseQuery(supabase, {
      boardType: params.boardType,
      condition: params.condition,
      query: "",
      selectColumns,
      // Indexed newest-first — JS re-sorts by the daily seed after the scan.
      pagedSort: BOARDS_BROWSE_ROTATE_ID_SCAN_SORT,
      pagedRange: { from, to },
      withCount: false,
      useSuppressionSort: false,
    })) as unknown as SurfboardBrowseListingsQuery

    const { data, error } = await chain
    if (error) {
      console.error("listSurfboardBrowseRotateIdRows:", describeBrowseQueryError(error))
      break
    }

    const batch = (data ?? []) as Array<{
      id: string
      created_at?: string | null
      suppressed_on_boards_browse?: boolean | null
    }>
    for (const row of batch) {
      rows.push({
        id: row.id,
        suppressed: row.suppressed_on_boards_browse === true,
        createdAtMs: listingCreatedAtMs(row.created_at),
      })
    }
    if (batch.length < ROTATE_ID_PAGE_SIZE) break
    from += ROTATE_ID_PAGE_SIZE
  }
  return rows
}

async function hydrateSurfboardBrowseRowsByIds(
  supabase: SupabaseClient,
  ids: string[],
): Promise<BoardBrowseListingRow[]> {
  if (ids.length === 0) return []

  const { data, error } = await supabase
    .from("listings")
    .select(SURFBOARD_BROWSE_LISTING_SELECT)
    .in("id", ids)
    .eq("status", "active")
    .eq("section", "surfboards")
    .eq("hidden_from_site", false)
    .is("archived_at", null)

  if (error) {
    console.error("hydrateSurfboardBrowseRowsByIds:", describeBrowseQueryError(error))
    return []
  }

  return hydrateCardListingImages(
    sortRecordsByIdOrder((data ?? []) as unknown as BoardBrowseListingRow[], ids),
  )
}

/** Paginated unfiltered browse: admin pins first, then 24h seeded random order. */
export async function fetchBoardsBrowseDailyRotatePage(
  supabase: SupabaseClient,
  params: {
    boardType: string
    condition: string
    page: number
    rotateSeed?: string
  },
): Promise<BoardsBrowseCategoryTypePage> {
  const limit = BOARDS_BROWSE_PAGE_SIZE
  const page = Number.isFinite(params.page) && params.page >= 1 ? params.page : 1
  const offset = (page - 1) * limit
  const seed = params.rotateSeed ?? boardsBrowseDailyRotateSeed()
  const [idRows, pinnedIds] = await Promise.all([
    listSurfboardBrowseRotateIdRows(supabase, {
      boardType: params.boardType,
      condition: params.condition,
    }),
    listBoardsBrowseTopPickListingIdsOrdered(supabase),
  ])
  const rotatedIds = orderListingIdsForDailyRotate(idRows, seed)
  const suppressedIds = new Set(idRows.filter((row) => row.suppressed).map((row) => row.id))
  const orderedIds = prependPinnedListingIds(rotatedIds, pinnedIds, { skipIds: suppressedIds })
  const totalPages =
    orderedIds.length === 0 ? 0 : Math.max(1, Math.ceil(orderedIds.length / limit))
  const pageIds = orderedIds.slice(offset, offset + limit)
  const boards = await hydrateSurfboardBrowseRowsByIds(supabase, pageIds)
  if (
    shouldFallbackBoardsBrowseRotate({
      idRowCount: idRows.length,
      pageIdCount: pageIds.length,
      hydratedCount: boards.length,
    })
  ) {
    console.error(
      "fetchBoardsBrowseDailyRotatePage: rotate scan empty or hydrate missed — falling back to indexed browse",
    )
    return fetchBoardsBrowseIndexedPage(supabase, {
      boardType: params.boardType,
      condition: params.condition,
      sort: BOARDS_BROWSE_ROTATE_ID_SCAN_SORT,
      page,
    })
  }
  return { boards, totalPages }
}

export function haversineMi(
  lat1: number,
  lon1: number,
  lat2: number | null | undefined,
  lon2: number | null | undefined,
): number {
  if (lat2 == null || lon2 == null) return Infinity
  const R = 3959
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

function escapePostgrestIlikeFragment(fragment: string): string {
  return fragment.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

function ilikeContainsPattern(fragment: string): string {
  return `"%${escapePostgrestIlikeFragment(fragment)}%"`
}

/** OR-group `and(col.gte.min,col.lt.max)` strings for selected numeric range buckets. */
function numericBucketOrGroups(
  column: string,
  buckets: { min: number | null; max: number | null }[],
): string | null {
  const groups: string[] = []
  for (const b of buckets) {
    const parts: string[] = []
    if (b.min != null) parts.push(`${column}.gte.${b.min}`)
    if (b.max != null) parts.push(`${column}.lt.${b.max}`)
    if (parts.length === 0) continue
    groups.push(parts.length === 1 ? parts[0] : `and(${parts.join(",")})`)
  }
  return groups.length ? groups.join(",") : null
}

/**
 * OR-group patterns matching an exact slug inside a comma-joined `fins_setup` value.
 * Values are wrapped in double quotes because they contain commas (the or() delimiter).
 * Boundary patterns avoid false positives between overlapping slugs (e.g. `twin` vs `twin_only`).
 */
function commaListMembershipOrGroups(column: string, slugs: string[]): string | null {
  const groups: string[] = []
  for (const slug of slugs) {
    if (!/^[a-z0-9_]+$/.test(slug)) continue
    groups.push(
      `${column}.eq.${slug}`,
      `${column}.ilike."${slug},%"`,
      `${column}.ilike."%,${slug}"`,
      `${column}.ilike."%,${slug},%"`,
    )
  }
  return groups.length ? groups.join(",") : null
}

/** Narrow listings to a lat/lng window (~miles) before other filters that use `.or()`. */
function geoBoundingBoxFiltersMiles(lat: number, lng: number, radiusMiles: number) {
  const pad = 1.08
  const mi = radiusMiles * pad
  const dLat = mi / 69
  const cosLat = Math.cos((lat * Math.PI) / 180)
  const dLng = mi / (69 * Math.max(Math.abs(cosLat), 0.15))
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng }
}

/** Match board style by `board_type`, surfboard `category_id`, or admin-tagged listing ids. */
function applyBoardStyleBrowseFilter(
  dbQuery: SurfboardBrowseListingsQuery,
  styleSlugs: string[],
  taggedListingIds: string[],
): SurfboardBrowseListingsQuery {
  const dbTypes = Array.from(
    new Set(
      styleSlugs
        .map((s) => boardTypeForDbFromBrowseParam(s))
        .filter((v): v is string => Boolean(v)),
    ),
  )
  const categoryIds = categoryIdsForBrowseBoardTypes(styleSlugs)
  const taggedIds = taggedListingIds.filter((id) => isUuidString(id))
  if (dbTypes.length === 0 && categoryIds.length === 0 && taggedIds.length === 0) return dbQuery

  const parts: string[] = []
  if (dbTypes.length === 1) parts.push(`board_type.eq.${dbTypes[0]}`)
  else if (dbTypes.length > 1) parts.push(`board_type.in.(${dbTypes.join(",")})`)

  if (categoryIds.length === 1) parts.push(`category_id.eq.${categoryIds[0]}`)
  else if (categoryIds.length > 1) parts.push(`category_id.in.(${categoryIds.join(",")})`)

  if (taggedIds.length === 1) parts.push(`id.eq.${taggedIds[0]}`)
  else if (taggedIds.length > 1) parts.push(`id.in.(${taggedIds.join(",")})`)

  if (parts.length === 0) return dbQuery
  if (parts.length === 1 && dbTypes.length === 1 && categoryIds.length === 0 && taggedIds.length === 0) {
    return dbQuery.eq("board_type", dbTypes[0]!)
  }
  if (parts.length === 1 && categoryIds.length === 1 && dbTypes.length === 0 && taggedIds.length === 0) {
    return dbQuery.eq("category_id", categoryIds[0]!)
  }
  return dbQuery.or(parts.join(","))
}

/** Shared keyword, type, condition, price, sort, location, and pagination filters for /boards. */
export async function buildSurfboardBrowseBaseQuery(
  supabase: SupabaseClient,
  params: {
    boardType: string
    condition: string
    query: string
    brand?: string
    model?: string
    brandId?: string
    brandModelId?: string
    dimensionFields?: BoardDimensionBrowseFields
    /** Legacy `dimensions=` query param (single substring). */
    legacyDimensions?: string
    /** Pro multi-select facets (board style, condition, fin setup/system, construction, length, volume). */
    facets?: BoardsBrowseFacetSelections
    minPrice?: number
    maxPrice?: number
    geoBbox?: { lat: number; lng: number; radiusMiles: number }
    rangeBeforeKeywordOr?: { from: number; to: number }
    pagedRange?: { from: number; to: number }
    prependCreatedAtOrder?: boolean
    pagedSort?: string
    locationTextFilter?: string
    /** When true, only listings where the seller offers shipping. */
    shippingAvailable?: boolean
    /** When true, only listings that offer local pickup. */
    localPickupAvailable?: boolean
    useSuppressionSort?: boolean
    excludeListingIds?: string[]
    restrictToListingIds?: string[]
    /** Omit the expensive exact `count` when the caller only needs rows. Defaults to true. */
    withCount?: boolean
    /** Count-only request (no rows). Pair with a minimal `selectColumns`. */
    headOnly?: boolean
    /** Override the heavy joined select (e.g. `"id"` for count-only queries). */
    selectColumns?: string
  },
): Promise<SurfboardBrowseListingsQuery> {
  const selectClause = params.selectColumns ?? SURFBOARD_BROWSE_LISTING_SELECT
  const selectOptions: { count?: "exact"; head?: boolean } = {}
  if (params.withCount !== false) selectOptions.count = "exact"
  if (params.headOnly) selectOptions.head = true

  let dbQuery = supabase
    .from("listings")
    .select(selectClause, selectOptions)
    .eq("status", "active")
    .eq("section", "surfboards")
    .eq("hidden_from_site", false)
    // Align with peer browse + listings_*_public_browse_created_idx predicates.
    .is("archived_at", null) as unknown as SurfboardBrowseListingsQuery

  const facets = params.facets
  const styleSlugs = facets?.styles?.length
    ? facets.styles
    : params.boardType !== "all"
      ? [params.boardType]
      : []

  if (styleSlugs.length > 0) {
    // Sidebar multi-select board style takes precedence over the single `type=` nav param.
    const taggedIds = await listActiveSurfboardIdsWithSearchTags(
      supabase,
      listingSearchTagSlugsForStyles(styleSlugs),
    )
    dbQuery = applyBoardStyleBrowseFilter(dbQuery, styleSlugs, taggedIds)
  }

  if (facets?.conditions && facets.conditions.length > 0) {
    dbQuery = dbQuery.in("condition", facets.conditions)
  } else if (params.condition !== "all") {
    dbQuery = dbQuery.eq("condition", params.condition)
  }

  if (facets?.finSystems && facets.finSystems.length > 0) {
    dbQuery = dbQuery.in("fin_system", facets.finSystems)
  }

  if (facets?.constructions && facets.constructions.length > 0) {
    dbQuery = dbQuery.in("construction", facets.constructions)
  }

  if (facets?.finSetups && facets.finSetups.length > 0) {
    const finOr = commaListMembershipOrGroups("fins_setup", facets.finSetups)
    if (finOr) dbQuery = dbQuery.or(finOr)
  }

  if (facets?.lengthBuckets && facets.lengthBuckets.length > 0) {
    const buckets = facets.lengthBuckets
      .map((slug) => lengthBucketBySlug(slug))
      .filter((b): b is NonNullable<typeof b> => Boolean(b))
    const lenOr = numericBucketOrGroups("length_total_inches", buckets)
    if (lenOr) dbQuery = dbQuery.or(lenOr)
  }

  if (facets?.volumeBuckets && facets.volumeBuckets.length > 0) {
    const buckets = facets.volumeBuckets
      .map((slug) => volumeBucketBySlug(slug))
      .filter((b): b is NonNullable<typeof b> => Boolean(b))
    const volOr = numericBucketOrGroups("volume_liters", buckets)
    if (volOr) dbQuery = dbQuery.or(volOr)
  }

  if (params.minPrice != null && !Number.isNaN(params.minPrice) && params.minPrice >= 0) {
    dbQuery = dbQuery.gte("price", params.minPrice)
  }
  if (params.maxPrice != null && !Number.isNaN(params.maxPrice) && params.maxPrice >= 0) {
    dbQuery = dbQuery.lte("price", params.maxPrice)
  }

  if (params.shippingAvailable) {
    dbQuery = dbQuery.eq("shipping_available", true)
  }

  if (params.localPickupAvailable) {
    dbQuery = dbQuery.or("local_pickup.eq.true,local_pickup.is.null")
  }

  if (params.prependCreatedAtOrder) {
    if (params.useSuppressionSort) {
      dbQuery = dbQuery.order("suppressed_on_boards_browse", { ascending: true })
    }
    dbQuery = dbQuery.order("created_at", { ascending: false })
  }

  if (params.geoBbox) {
    const { minLat, maxLat, minLng, maxLng } = geoBoundingBoxFiltersMiles(
      params.geoBbox.lat,
      params.geoBbox.lng,
      params.geoBbox.radiusMiles,
    )
    dbQuery = dbQuery
      .gte("latitude", minLat)
      .lte("latitude", maxLat)
      .gte("longitude", minLng)
      .lte("longitude", maxLng)
  }

  if (params.rangeBeforeKeywordOr) {
    dbQuery = dbQuery.range(params.rangeBeforeKeywordOr.from, params.rangeBeforeKeywordOr.to)
  }

  if (params.pagedSort) {
    if (params.useSuppressionSort) {
      dbQuery = dbQuery.order("suppressed_on_boards_browse", { ascending: true })
    }
    const s = params.pagedSort
    if (s === "price-low") {
      dbQuery = dbQuery.order("price", { ascending: true })
    } else if (s === "price-high") {
      dbQuery = dbQuery.order("price", { ascending: false, nullsFirst: false })
    } else if (s === "price-newest") {
      dbQuery = dbQuery
        .order("price", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
    } else if (s === "id") {
      dbQuery = dbQuery.order("id", { ascending: true })
    } else {
      dbQuery = dbQuery.order("created_at", { ascending: false })
    }
  }

  if (params.pagedRange) {
    dbQuery = dbQuery.range(params.pagedRange.from, params.pagedRange.to)
  }

  const restrictIds = params.restrictToListingIds?.filter(Boolean) ?? []
  if (restrictIds.length > 0) {
    dbQuery = dbQuery.in("id", restrictIds)
  }

  const excludeIds = params.excludeListingIds?.filter(Boolean) ?? []
  if (excludeIds.length > 0) {
    dbQuery = dbQuery.not("id", "in", `(${excludeIds.join(",")})`)
  }

  const loc = params.locationTextFilter?.trim()
  if (loc) {
    dbQuery = applyListingsLocationTextFilter(dbQuery, loc)
  }

  const brandModelIdFilter = params.brandModelId?.trim()
  const brandIdFilter = params.brandId?.trim()

  if (brandModelIdFilter && isUuidString(brandModelIdFilter)) {
    dbQuery = dbQuery.eq("brand_model_id", brandModelIdFilter)
  } else if (brandIdFilter && isUuidString(brandIdFilter)) {
    dbQuery = dbQuery.eq("brand_id", brandIdFilter)
  } else {
    const brandFilter = params.brand?.trim()
    if (brandFilter) {
      dbQuery = dbQuery.ilike("brand", `%${brandFilter}%`)
    }
    const modelFilter = params.model?.trim()
    if (modelFilter) {
      const pat = ilikeContainsPattern(modelFilter)
      dbQuery = dbQuery.or(`model.ilike.${pat},title.ilike.${pat}`)
    }
  }

  const dimensionTokens = boardDimensionBrowseIlikeTokens(
    params.dimensionFields ??
      boardDimensionBrowseFieldsFromSearchParams({
        legacyDimensions: params.legacyDimensions,
      }),
  )
  for (const token of dimensionTokens) {
    dbQuery = dbQuery.ilike("dimensions", `%${token}%`)
  }

  if (params.query) {
    const escaped = params.query.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    const pattern = `"%${escaped}%"`
    const { data: matchingCats } = await supabase
      .from("categories")
      .select("id")
      .eq("board", true)
      .or(`name.ilike.${pattern},slug.ilike.${pattern}`)
    const categoryIds = (matchingCats ?? []).map((c) => c.id)
    const orParts = [
      `title.ilike.${pattern}`,
      `description.ilike.${pattern}`,
      `brand.ilike.${pattern}`,
      `fins_setup.ilike.${pattern}`,
      `tail_shape.ilike.${pattern}`,
    ]
    if (categoryIds.length > 0) orParts.push(`category_id.in.(${categoryIds.join(",")})`)
    dbQuery = dbQuery.or(orParts.join(","))
  }

  return dbQuery
}

/**
 * Geodistance search: no city/state text filter — uses listing lat/lng only.
 * Results sorted nearest-first; capped at `radiusCapMi` miles from anchor.
 */
export async function fetchNearestSurfboardsWithinRadius(params: {
  supabase: SupabaseClient
  anchorLat: number
  anchorLng: number
  radiusCapMi: number
  boardType: string
  condition: string
  query: string
  brand?: string
  model?: string
  brandId?: string
  brandModelId?: string
  dimensionFields?: BoardDimensionBrowseFields
  legacyDimensions?: string
  facets?: BoardsBrowseFacetSelections
  minPrice?: number
  maxPrice?: number
  shippingAvailable?: boolean
  localPickupAvailable?: boolean
  offset: number
  limit: number
  maxFetch: number
  useSuppressionSort?: boolean
}) {
  let dbQuery = (await buildSurfboardBrowseBaseQuery(params.supabase, {
    boardType: params.boardType,
    condition: params.condition,
    query: params.query,
    brand: params.brand,
    model: params.model,
    brandId: params.brandId,
    brandModelId: params.brandModelId,
    dimensionFields: params.dimensionFields,
    legacyDimensions: params.legacyDimensions,
    facets: params.facets,
    minPrice: params.minPrice,
    maxPrice: params.maxPrice,
    shippingAvailable: params.shippingAvailable,
    localPickupAvailable: params.localPickupAvailable,
    useSuppressionSort: params.useSuppressionSort,
    geoBbox: {
      lat: params.anchorLat,
      lng: params.anchorLng,
      radiusMiles: params.radiusCapMi,
    },
    rangeBeforeKeywordOr: { from: 0, to: params.maxFetch - 1 },
    prependCreatedAtOrder: true,
  })) as unknown as SurfboardBrowseListingsQuery

  const { data: rawBoards } = await dbQuery

  type Row = BoardBrowseListingRow & { _distance: number }

  let rows: Row[] = hydrateCardListingImages((rawBoards || []) as BoardBrowseListingRow[]).map(
    (row) => ({
      ...row,
      _distance: haversineMi(params.anchorLat, params.anchorLng, row.latitude, row.longitude),
    }),
  )
  rows = rows.filter((b) => b._distance <= params.radiusCapMi)
  rows.sort((a, b) => a._distance - b._distance)
  const totalPages =
    rows.length === 0 ? 0 : Math.max(1, Math.ceil(rows.length / params.limit))
  const boards = rows.slice(params.offset, params.offset + params.limit)
  return { boards, totalPages }
}

type NearbySurfboardFallbackParams = {
  supabase: SupabaseClient
  anchorLat: number
  anchorLng: number
  boardType: string
  condition: string
  query: string
  brand?: string
  model?: string
  brandId?: string
  brandModelId?: string
  dimensionFields?: BoardDimensionBrowseFields
  legacyDimensions?: string
  facets?: BoardsBrowseFacetSelections
  minPrice?: number
  maxPrice?: number
  shippingAvailable?: boolean
  localPickupAvailable?: boolean
  offset: number
  limit: number
  useSuppressionSort?: boolean
}

type NearbyFallbackRpcRow = {
  id: string
  fallback_kind: NearbyBrowseFallbackKind
  total_count: number | string
}

function nearbyFallbackFilters(
  params: NearbySurfboardFallbackParams,
): Record<string, unknown> {
  const facets = params.facets
  const styleSlugs = facets?.styles?.length
    ? facets.styles
    : params.boardType !== "all"
      ? [params.boardType]
      : []
  const boardTypes = Array.from(
    new Set(
      styleSlugs
        .map((slug) => boardTypeForDbFromBrowseParam(slug))
        .filter((value): value is string => Boolean(value)),
    ),
  )
  const dimensionTokens = boardDimensionBrowseIlikeTokens(
    params.dimensionFields ??
      boardDimensionBrowseFieldsFromSearchParams({
        legacyDimensions: params.legacyDimensions,
      }),
  )
  return {
    boardTypes,
    categoryIds: categoryIdsForBrowseBoardTypes(styleSlugs),
    styleTags: listingSearchTagSlugsForStyles(styleSlugs),
    conditions:
      facets?.conditions?.length
        ? facets.conditions
        : params.condition !== "all"
          ? [params.condition]
          : [],
    finSystems: facets?.finSystems ?? [],
    constructions: facets?.constructions ?? [],
    finSetups: facets?.finSetups ?? [],
    lengthRanges: (facets?.lengthBuckets ?? [])
      .map((slug) => lengthBucketBySlug(slug))
      .filter((range): range is NonNullable<typeof range> => Boolean(range))
      .map((range) => ({ min_value: range.min, max_value: range.max })),
    volumeRanges: (facets?.volumeBuckets ?? [])
      .map((slug) => volumeBucketBySlug(slug))
      .filter((range): range is NonNullable<typeof range> => Boolean(range))
      .map((range) => ({ min_value: range.min, max_value: range.max })),
    dimensionTokens,
    brandId: params.brandModelId ? null : params.brandId ?? null,
    brandModelId: params.brandModelId ?? null,
    brand: params.brand ?? null,
    model: params.model ?? null,
    minPrice:
      params.minPrice != null && Number.isFinite(params.minPrice) && params.minPrice >= 0
        ? params.minPrice
        : null,
    maxPrice:
      params.maxPrice != null && Number.isFinite(params.maxPrice) && params.maxPrice >= 0
        ? params.maxPrice
        : null,
    shippingAvailable: params.shippingAvailable === true,
    localPickupAvailable: params.localPickupAvailable === true,
  }
}

/**
 * One RLS-invoker RPC applies browse filters and keyword/distance tiering in
 * Postgres, returning a bounded ID page. A second narrow query hydrates cards.
 */
export async function fetchNearbySurfboardFallback(
  params: NearbySurfboardFallbackParams,
): Promise<{
  boards: BoardBrowseListingRow[]
  totalPages: number
  kind: NearbyBrowseFallbackKind | null
}> {
  return executeNearbyBrowseFallback({
    selectIds: async () => {
      const { data, error } = await params.supabase.rpc("boards_browse_geo_fallback", {
        p_anchor_lat: params.anchorLat,
        p_anchor_lng: params.anchorLng,
        p_query: params.query,
        p_filters: nearbyFallbackFilters(params),
        p_offset: params.offset,
        p_limit: params.limit,
      })
      if (error) {
        console.error("fetchNearbySurfboardFallback:", describeBrowseQueryError(error))
        return { ids: [], totalPages: 0, kind: null }
      }
      const rows = (data ?? []) as NearbyFallbackRpcRow[]
      const totalCount = Number(rows[0]?.total_count ?? 0)
      return {
        ids: rows.map((row) => row.id),
        totalPages:
          totalCount > 0 && Number.isFinite(totalCount)
            ? Math.max(1, Math.ceil(totalCount / params.limit))
            : 0,
        kind: rows[0]?.fallback_kind ?? null,
      }
    },
    hydrate: (ids) => hydrateSurfboardBrowseRowsByIds(params.supabase, ids),
  })
}

function hasNonEmptyParam(value: string | undefined): boolean {
  return Boolean(value?.trim())
}

/**
 * Nav pill views: `/boards` and `/boards?type=…` with optional condition, sort, and `page`
 * — no search, brand, geo, dimension, or price filters.
 */
export function isBoardsBrowseCategoryTypeView(sp: BoardsBrowseSearchParams): boolean {
  if (hasNonEmptyParam(sp.q)) return false
  if (hasNonEmptyParam(sp.brand)) return false
  if (hasNonEmptyParam(sp.model)) return false
  if (hasNonEmptyParam(sp.brandId)) return false
  if (hasNonEmptyParam(sp.brandModelId)) return false
  if (hasNonEmptyParam(sp.location)) return false
  if (hasNonEmptyParam(sp.minPrice)) return false
  if (hasNonEmptyParam(sp.maxPrice)) return false
  if (hasNonEmptyParam(sp.shipping)) return false
  if (hasNonEmptyParam(sp.pickup)) return false
  if (hasNonEmptyParam(sp.radius)) return false
  if (hasNonEmptyParam(sp.lat)) return false
  if (hasNonEmptyParam(sp.lng)) return false
  if (hasNonEmptyParam(sp.dimensions)) return false
  if (hasNonEmptyParam(sp.dimLength)) return false
  if (hasNonEmptyParam(sp.dimWidth)) return false
  if (hasNonEmptyParam(sp.dimThickness)) return false
  if (hasNonEmptyParam(sp.dimVolume)) return false

  // Pro facet selections are never the cached nav-category view.
  if (hasNonEmptyParam(sp.style)) return false
  if (hasNonEmptyParam(sp.fin)) return false
  if (hasNonEmptyParam(sp.finSystem)) return false
  if (hasNonEmptyParam(sp.construction)) return false
  if (hasNonEmptyParam(sp.length)) return false
  if (hasNonEmptyParam(sp.volume)) return false
  // Multi-select condition (comma list) is a facet, not the single-condition cache view.
  if (sp.condition?.includes(",")) return false

  const page = parseInt(sp.page || "1", 10)
  if (!Number.isFinite(page) || page < 1) return false

  return true
}

export function boardsBrowseCategoryTypeCacheKey(sp: BoardsBrowseSearchParams): {
  boardType: string
  condition: string
  sort: string
  page: number
} {
  const normalizedType = normalizedBoardsBrowseTypeFromParam(sp.type)
  const boardType = normalizedType ?? "all"
  const condition = sp.condition?.trim() || "all"
  const sort = sp.sort || BOARDS_BROWSE_DEFAULT_SORT
  const page = parseInt(sp.page || "1", 10)
  return {
    boardType,
    condition,
    sort,
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  }
}

export type BoardsBrowseCategoryTypePage = {
  boards: BoardBrowseListingRow[]
  totalPages: number
}

/** Indexed `created_at` / price page — used by non-rotate sorts and as a rotate fallback. */
async function fetchBoardsBrowseIndexedPage(
  supabase: SupabaseClient,
  params: {
    boardType: string
    condition: string
    sort: string
    page: number
  },
): Promise<BoardsBrowseCategoryTypePage> {
  const limit = BOARDS_BROWSE_PAGE_SIZE
  const offset = (params.page - 1) * limit
  let useSuppressionSort = await isBoardsBrowseSuppressionSortAvailable(supabase)

  let listingsChain = (await buildSurfboardBrowseBaseQuery(supabase, {
    boardType: params.boardType,
    condition: params.condition,
    query: "",
    useSuppressionSort,
    pagedSort: params.sort,
    pagedRange: { from: offset, to: offset + limit - 1 },
  })) as unknown as SurfboardBrowseListingsQuery

  let { data: rawBoards, count, error } = await listingsChain

  if (error && useSuppressionSort) {
    console.error(
      "fetchBoardsBrowseIndexedPage (suppression sort):",
      describeBrowseQueryError(error),
    )
    useSuppressionSort = false
    listingsChain = (await buildSurfboardBrowseBaseQuery(supabase, {
      boardType: params.boardType,
      condition: params.condition,
      query: "",
      useSuppressionSort: false,
      pagedSort: params.sort,
      pagedRange: { from: offset, to: offset + limit - 1 },
    })) as unknown as SurfboardBrowseListingsQuery
    ;({ data: rawBoards, count, error } = await listingsChain)
  }

  if (error) {
    console.error("fetchBoardsBrowseIndexedPage:", describeBrowseQueryError(error))
  }

  return {
    boards: hydrateCardListingImages((rawBoards ?? []) as BoardBrowseListingRow[]),
    totalPages: Math.ceil((count || 0) / limit),
  }
}

/** Default sort, no text/geo/brand filters — used by nav category pills and hourly cache. */
export async function fetchBoardsBrowseCategoryTypePage(
  supabase: SupabaseClient,
  params: {
    boardType: string
    condition: string
    sort: string
    page: number
    rotateSeed?: string
  },
): Promise<BoardsBrowseCategoryTypePage> {
  if (isBoardsBrowseTopPicksSort(params.sort)) {
    return fetchBoardsBrowseDailyRotatePage(supabase, {
      boardType: params.boardType,
      condition: params.condition,
      page: params.page,
      rotateSeed: params.rotateSeed,
    })
  }

  return fetchBoardsBrowseIndexedPage(supabase, {
    boardType: params.boardType,
    condition: params.condition,
    sort: params.sort,
    page: params.page,
  })
}
