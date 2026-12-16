import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin } from "@/lib/brands/admin-server"
import { createServiceRoleClient } from "@/lib/supabase/server"
import { isReswellShopListing } from "@/lib/reswell-shop"
import { releaseOrderSellerEarningsAfterFulfillment } from "@/lib/services/releaseOrderSellerEarnings"
import { markShippingDeliveredAndReleaseSellerEarnings } from "@/lib/services/shippingDeliveredFinalize"

const orderIdSchema = z.string().uuid()

/**
 * POST /api/admin/orders/:id/release-seller-earnings
 *
 * Full admin override: move this order's seller earnings from pending to available
 * in the seller's wallet now, without waiting for the carrier-delivery hold.
 * - Shipping: marks the order delivered (must already be shipped), clears the payout hold
 *   (any hold reason), then credits the wallet.
 * - Local pickup: the pickup must already be verified (`picked_up`).
 * Idempotent: a second call does not credit the wallet twice.
 */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin()
  if (!gate.ok) {
    return gate.response
  }
  if (gate.ctx.isAdmin !== true) {
    return NextResponse.json({ error: "Only a full admin can release seller earnings" }, { status: 403 })
  }

  const parsed = orderIdSchema.safeParse((await context.params).id)
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid order id" }, { status: 400 })
  }
  const orderId = parsed.data

  const svc = createServiceRoleClient()
  const { data: order, error } = await svc
    .from("orders")
    .select("id, status, fulfillment_method, delivery_status, listing_id")
    .eq("id", orderId)
    .maybeSingle()
  if (error || !order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 })
  }
  const o = order as {
    status: string
    fulfillment_method: string | null
    delivery_status: string | null
    listing_id: string | null
  }

  const { data: listing } = o.listing_id
    ? await svc.from("listings").select("section").eq("id", o.listing_id).maybeSingle()
    : { data: null }
  if (isReswellShopListing((listing as { section?: string | null } | null)?.section)) {
    return NextResponse.json({ error: "Reswell shop orders have no seller wallet payout" }, { status: 400 })
  }
  if (o.status !== "confirmed") {
    return NextResponse.json({ error: "Order is not active (cancelled or refunded)" }, { status: 400 })
  }

  if (o.fulfillment_method === "shipping") {
    const result = await markShippingDeliveredAndReleaseSellerEarnings(orderId)
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }
    return NextResponse.json({ data: { released: result.walletReleasedNew } })
  }

  if (o.delivery_status !== "picked_up") {
    return NextResponse.json(
      { error: "Pickup hasn't been verified yet — the seller must enter the buyer's pickup code first" },
      { status: 400 },
    )
  }
  const result = await releaseOrderSellerEarningsAfterFulfillment(orderId)
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  return NextResponse.json({ data: { released: result.released } })
}
