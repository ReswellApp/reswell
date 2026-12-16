import { createServiceRoleClient } from "@/lib/supabase/server"
import { getAuthEmailForUserId } from "@/lib/klaviyo/auth-user-email"
import { fetchPrimaryListingImageUrlsForKlaviyo } from "@/lib/klaviyo/fetch-primary-listing-image-urls"
import { trackKlaviyoEarningsAvailable } from "@/lib/klaviyo/track-earnings-available"
import {
  trackKlaviyoSellerOrderConfirmed,
  type KlaviyoSellerOrderConfirmedPayload,
} from "@/lib/klaviyo/track-seller-order-confirmed"
import { maybeAwardSellerReswellCredit } from "@/lib/services/reswellCreditAwards"

const RELEASE_RPC_ERRORS: Record<string, string> = {
  order_not_found: "Order not found",
  order_not_active: "Order is not active (cancelled or refunded)",
  fulfillment_incomplete: "Order is not delivered or picked up yet",
  payout_not_found: "No payout record for this order",
  shipping_payout_not_cleared_for_wallet_release: "Payout is still on hold",
  invalid_earnings: "Order has no valid seller earnings",
  pending_balance_insufficient:
    "Seller's pending wallet balance is lower than this order's earnings — check wallet activity",
}

function describeReleaseRpcError(message: string | undefined): string {
  const code = Object.keys(RELEASE_RPC_ERRORS).find((k) => message?.includes(k))
  return code ? `Could not release seller earnings: ${RELEASE_RPC_ERRORS[code]}` : "Could not release seller earnings"
}

/**
 * After buyer confirms delivery or seller verifies pickup: credit seller wallet balance
 * (funds were already captured at checkout — card charges settle on the platform Stripe account;
 * wallet purchases debited the buyer at purchase time). Idempotent per order.
 */
export async function releaseOrderSellerEarningsAfterFulfillment(
  orderId: string,
): Promise<{ ok: true; released: boolean } | { ok: false; error: string }> {
  let supabase
  try {
    supabase = createServiceRoleClient()
  } catch (e) {
    console.error("[releaseOrderSellerEarnings] service client", e)
    return { ok: false, error: "Server configuration error" }
  }

  const { data: didRelease, error: rpcErr } = await supabase.rpc(
    "release_order_seller_earnings_to_wallet",
    { p_order_id: orderId },
  )

  if (rpcErr) {
    console.error("[releaseOrderSellerEarnings] rpc", rpcErr)
    return { ok: false, error: describeReleaseRpcError(rpcErr.message) }
  }

  const releasedNew = didRelease === true

  if (releasedNew) {
    const { data: order } = await supabase
      .from("orders")
      .select(
        "id, order_num, buyer_id, seller_id, listing_id, amount, platform_fee, seller_earnings, fulfillment_method, payment_method",
      )
      .eq("id", orderId)
      .maybeSingle()

    const listingId = order?.listing_id ? String(order.listing_id) : ""
    const [{ data: listing }, imageUrls] = listingId
      ? await Promise.all([
          supabase
            .from("listings")
            .select("id, title, section, slug")
            .eq("id", listingId)
            .maybeSingle(),
          fetchPrimaryListingImageUrlsForKlaviyo(supabase, [listingId]),
        ])
      : [{ data: null }, new Map<string, string>()]

    if (order?.seller_id && listing && order.buyer_id !== order.seller_id) {
      const sellerEmail = await getAuthEmailForUserId(order.seller_id)
      const amount = Number(order.amount)
      const platformFee = Number(order.platform_fee)
      const sellerEarnings = Number(order.seller_earnings)
      const klaviyoPayload: KlaviyoSellerOrderConfirmedPayload = {
        sellerUserId: String(order.seller_id),
        sellerEmail,
        orderId: String(order.id),
        orderNum: (order as { order_num?: string | null }).order_num ?? null,
        listingId: String(listing.id),
        listingTitle: typeof listing.title === "string" ? listing.title : "",
        listingSection: typeof listing.section === "string" ? listing.section : "",
        listingSlug: typeof listing.slug === "string" ? listing.slug : null,
        listingImageUrl: imageUrls.get(String(listing.id)) ?? null,
        orderAmount: Number.isFinite(amount) ? amount : 0,
        sellerEarnings: Number.isFinite(sellerEarnings) ? sellerEarnings : 0,
        platformFee: Number.isFinite(platformFee) ? platformFee : 0,
        fulfillmentMethod: order.fulfillment_method === "pickup" ? "pickup" : "shipping",
        paymentMethod:
          order.payment_method === "reswell_bucks"
            ? "reswell_bucks"
            : order.payment_method === "cash"
              ? "cash"
              : "stripe",
      }
      await Promise.all([
        trackKlaviyoSellerOrderConfirmed(klaviyoPayload),
        trackKlaviyoEarningsAvailable(klaviyoPayload),
      ])
    }

    if (order?.seller_id) {
      const sellerEarningsUsd = Number(order.seller_earnings)
      void maybeAwardSellerReswellCredit({
        supabase,
        sellerId: String(order.seller_id),
        orderId,
        sellerEarningsUsd: Number.isFinite(sellerEarningsUsd) ? sellerEarningsUsd : 0,
      })
    }
  }

  return { ok: true, released: releasedNew }
}
