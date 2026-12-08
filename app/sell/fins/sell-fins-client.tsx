"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { toast } from "sonner"
import { Loader2, X, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { LocationPicker } from "@/components/location-picker"
import { SellFormSection } from "@/components/features/sell/sell-form-section"
import { SellShippingCostModeRadios } from "@/components/features/sell/sell-shipping-cost-mode-radios"
import { normalizeSellShippingCostMode } from "@/lib/sell-shipping-cost-mode"
import { SellListingDescriptionField } from "@/components/features/sell/sell-listing-description-field"
import { SellFinsFacetFields } from "@/components/features/sell/sell-fins-facet-fields"
import type { FinCatalogSearchSelection } from "@/lib/types/fin-catalog-search"
import { SellPriceFields } from "@/components/features/sell/sell-price-fields"
import { ReswellPackageDimensionsCard } from "@/components/features/sell/reswell-package-dimensions-card"
import {
  SellSectionNav,
  SellSectionNavHorizontal,
  SELL_FINS_FORM_SECTION_NAV_ITEMS,
} from "@/components/features/sell/sell-section-nav"
import { SellFlowRouteSkeleton } from "@/components/features/sell/sell-flow-route-skeleton"
import { SellEditLoadError } from "@/components/features/sell/sell-edit-load-error"
import { SellListingPhotoGrid } from "@/components/features/sell/sell-listing-photo-grid"
import { SellPublishValidationBanner } from "@/components/features/sell/sell-publish-validation-banner"
import { useListingPhotoUpload } from "@/components/features/sell/hooks/use-listing-photo-upload"
import { useListingVideoUpload } from "@/components/features/sell/hooks/use-listing-video-upload"
import { createEmptyListingVideoSlot } from "@/lib/sell-flow/listing-video-slot"
import { useOwnedListingEditLoad } from "@/components/features/sell/hooks/use-owned-listing-edit-load"
import { useSellShipFromAddress } from "@/components/features/sell/hooks/use-sell-ship-from-address"
import { listingLocationFormPatch } from "@/lib/sell-flow/listing-locality-from-address"
import { useSellListingDraftPersistence } from "@/components/features/sell/hooks/use-sell-listing-draft-persistence"
import {
  sellFormSnapshotLooksFilled,
  useSellServerDraft,
} from "@/components/features/sell/hooks/use-sell-server-draft"
import { usePendingPublishResume } from "@/components/features/sell/hooks/use-pending-publish-resume"
import { fetchActingShopAccountId } from "@/lib/account-access/fetch-acting-shop-account"
import { listingOwnerIsOperableAccount } from "@/lib/account-access/operates-listing"
import { createClient } from "@/lib/supabase/client"
import type { OwnedListingForEditRow } from "@/lib/db/listingEdit"
import { useSignInGate } from "@/components/auth/use-sign-in-gate"
import {
  createFinListingSchema,
  FIN_LISTING_MAX_PHOTOS,
  FIN_LISTING_TITLE_MAX_LENGTH,
} from "@/lib/validations/fin-listing"
import { createFinListingAction } from "@/lib/actions/finListingActions"
import {
  peerImagesToOwnedUpdateOps,
  updateOwnedListingViaApi,
} from "@/lib/sell-flow/update-owned-listing-client"
import { buildFinListingPersistFields } from "@/lib/fin-listing-persist-fields"
import { computeFinSellSectionCompletion } from "@/lib/fin-sell-section-completion"
import {
  parseBrandNewListingQuantity,
  sellFormStockQuantityValue,
} from "@/lib/listing-stock-quantity"
import { sellFormConditionValue } from "@/lib/listing-labels"
import { listingDetailHref } from "@/lib/listing-href"
import { navigateAfterListingSave } from "@/lib/sell-flow/navigate-after-listing-save"
import { proxiedListingImageSrc } from "@/lib/listing-media-proxy-url"
import { singleFinSetupSlugForForm } from "@/lib/listing-fin-setup-tags"
import {
  clearImpersonation,
  clearImpersonationStorageIfCookieMissing,
  getImpersonation,
} from "@/lib/impersonation"
import { syncClientImpersonationForListingOwner } from "@/lib/utils/admin-impersonation-for-listing"
import { reswellPackageFormFromDbRow } from "@/lib/sell-listing-fulfillment-flags"
import { normalizeTapeStyleInchesInput } from "@/lib/board-measurements"
import { shippingPriceToFormValue } from "@/lib/sell-flow/shipping-price-to-form-value"
import type { ListingPhotoSlot } from "@/lib/sell-flow/listing-photo-slot"
import { scrollPublishValidationBannerIntoView } from "@/lib/sell-flow/scroll-section-into-view"
import { validateFinListingForm } from "@/lib/sell-flow/validate-fin-listing-form"
import { readLiveSellListingPrice } from "@/lib/utils/sell-listing-price"
import {
  applyFinReswellPackageDefaults,
  FIN_RESWELL_DEFAULT_PACKAGE_HEIGHT_IN,
  FIN_RESWELL_DEFAULT_PACKAGE_LENGTH_IN,
  FIN_RESWELL_DEFAULT_PACKAGE_WIDTH_IN,
} from "@/lib/fin-reswell-shipping-defaults"
import { logSellFunnelEvent } from "@/lib/sell-flow/log-sell-funnel-event"
import {
  SELL_SUBMIT_INTERRUPTED_MESSAGE,
  isSellSubmitAbortError,
  sellActionErrorMessage,
} from "@/lib/sell-flow/sell-submit-error"
import { useSellFunnelStepTracking } from "@/lib/sell-flow/use-sell-funnel-step-tracking"
import { resolveClientSessionForMutation } from "@/lib/auth/resolve-client-session-for-mutation"
import { persistListingDraftSnapshot } from "@/lib/sell-flow/persist-listing-draft-snapshot"
import {
  clearPendingPublish,
  isPendingPublish,
  sellFlowStepSessionKey,
  SELL_SUPPRESS_IDB_RESTORE_KEY,
} from "@/lib/sell-flow/session-keys"
import { beginGuestListingPublishAuth } from "@/lib/sell-flow/guest-publish-auth"
import {
  takeSellCatalogHandoff,
  peekSellCatalogHandoff,
  markSellCatalogSearchAgain,
  sellCatalogHandoffToFinSelection,
  sellCatalogHandoffToSelectionCard,
} from "@/lib/sell-flow/catalog-handoff"
import {
  SellCatalogSelectionCard,
  type SellCatalogSelectionCardData,
} from "@/components/features/sell/sell-catalog-selection-card"
import {
  clearSellListingDraft,
  type SellListingDraftFormSnapshot,
} from "@/lib/sell-listing-draft-idb"
import {
  clearSellServerDraftListingId,
  getSellServerDraftListingId,
  replaceSellDraftEditUrl,
  setSellServerDraftListingId,
} from "@/lib/sell-draft-local-meta"
import { cn } from "@/lib/utils"
import { AdminBulkListingBanner } from "@/components/features/sell/admin-bulk-listing-banner"
import { finalizePeerListingCreate } from "@/lib/utils/admin-peer-listing-create-navigation"
import { SELL_PAGE_GROUND_CLASS } from "@/components/features/sell/sell-form-surface"

function finShippingModeFromListing(listing: {
  shipping_available?: boolean | null
  shipping_price?: number | string | null
  board_shipping_cost_mode?: string | null
}): FinFormState["shippingMode"] {
  const stored = listing.board_shipping_cost_mode
  if (stored === "reswell" || stored === "free" || stored === "flat") return stored
  if (listing.shipping_available) {
    const n = Number.parseFloat(String(listing.shipping_price ?? 0).replace(/,/g, ""))
    if (Number.isFinite(n) && n > 0) return "flat"
    return "free"
  }
  return "reswell"
}

type FinFormState = {
  title: string
  description: string
  price: string
  sellerPurchasePrice: string
  sellerPurchasedFrom: string
  sellerPurchasedOn: string
  condition: string
  stockQuantity: string
  size: string
  finSetup: string
  finSystem: string
  brand: string
  brandId: string | null
  model: string
  brandModelId: string | null
  locationCity: string
  locationState: string
  locationLat: number | null
  locationLng: number | null
  locationDisplay: string
  shippingAvailable: boolean
  localPickup: boolean
  shippingMode: "reswell" | "free" | "flat"
  shippingPrice: string
  reswellPackageLengthIn: string
  reswellPackageWidthIn: string
  reswellPackageHeightIn: string
  reswellPackageWeightLb: string
  reswellPackageWeightOz: string
  buyerOffers: boolean
}

const INITIAL_STATE: FinFormState = {
  title: "",
  description: "",
  price: "",
  sellerPurchasePrice: "",
  sellerPurchasedFrom: "",
  sellerPurchasedOn: "",
  condition: "",
  stockQuantity: "1",
  size: "",
  finSetup: "",
  finSystem: "",
  brand: "",
  brandId: null,
  model: "",
  brandModelId: null,
  locationCity: "",
  locationState: "",
  locationLat: null,
  locationLng: null,
  locationDisplay: "",
  shippingAvailable: true,
  localPickup: false,
  shippingMode: "reswell",
  shippingPrice: "",
  reswellPackageLengthIn: FIN_RESWELL_DEFAULT_PACKAGE_LENGTH_IN,
  reswellPackageWidthIn: FIN_RESWELL_DEFAULT_PACKAGE_WIDTH_IN,
  reswellPackageHeightIn: FIN_RESWELL_DEFAULT_PACKAGE_HEIGHT_IN,
  reswellPackageWeightLb: "",
  reswellPackageWeightOz: "",
  buyerOffers: true,
}

const FIN_FLOW_STEP_KEY = sellFlowStepSessionKey("fins") ?? "reswell.sell.fins.flowStep"

function persistFinSellFlowStep(step: "form"): void {
  try {
    sessionStorage.setItem(FIN_FLOW_STEP_KEY, step)
  } catch {
    /* quota / private mode */
  }
}

function clearPersistedFinSellFlowStep(): void {
  try {
    sessionStorage.removeItem(FIN_FLOW_STEP_KEY)
  } catch {
    /* quota / private mode */
  }
}

export default function SellFinsFlow({
  editListingId = null,
  startFresh = false,
}: {
  editListingId?: string | null
  startFresh?: boolean
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const bulkSlotId = searchParams.get("bulk")?.trim() || null
  const wantsBlankListing = startFresh || searchParams.get("new") === "1"
  const signIn = useSignInGate()
  const fileInputId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const supabaseRef = useRef(createClient())
  const urlEditId = editListingId?.trim() || null
  /**
   * Soft draft opens update the address bar via replaceState without an App Router
   * navigation — keep the active edit id here until a real RSC prop sync arrives.
   */
  const [softEditId, setSoftEditId] = useState<string | null>(null)
  useEffect(() => {
    setSoftEditId(null)
  }, [urlEditId, startFresh])
  const editId = softEditId ?? urlEditId
  const draftPhotosPendingRef = useRef<ListingPhotoSlot[] | null>(null)
  const removedImageIdsRef = useRef<string[]>([])

  // Fins listing form only — dedicated catalog-search step removed; /sell handoff prefills the form.
  const [flowStep, setFlowStep] = useState<"form">("form")

  const onSoftOpenDraft = useCallback((draftId: string) => {
    if (!draftId) return
    setSoftEditId(draftId)
    setSellServerDraftListingId("fins", draftId)
    replaceSellDraftEditUrl("fins", draftId)
    setFlowStep("form")
    persistFinSellFlowStep("form")
  }, [])
  const [form, setForm] = useState<FinFormState>(INITIAL_STATE)
  const [submitting, setSubmitting] = useState(false)
  const [editListingOwnerId, setEditListingOwnerId] = useState<string | null>(null)
  const [actorIsAdmin, setActorIsAdmin] = useState<boolean | null>(null)
  const [editListingStatus, setEditListingStatus] = useState<string | null>(null)
  const [draftHydrated, setDraftHydrated] = useState(Boolean(editId))
  const [publishValidationBanner, setPublishValidationBanner] = useState<string | null>(null)
  const [startNewListingBusy, setStartNewListingBusy] = useState(false)

  const finSellReturnPath = useCallback(
    () =>
      typeof window === "undefined"
        ? "/sell/fins"
        : `${window.location.pathname}${window.location.search}`,
    [],
  )

  const photoUpload = useListingPhotoUpload({
    maxPhotos: FIN_LISTING_MAX_PHOTOS,
    signInReturnPath: finSellReturnPath,
    openSignIn: signIn,
    supabase: supabaseRef.current,
    funnelListingType: "fins",
    promptSignInOnUpload: false,
  })

  const {
    images,
    setImages,
    imagesRef,
    removedImageIds,
    photosFileDragActive,
    uploadingCount,
    imagesUploadReady,
    readyImages,
    handleImageInputChange,
    handlePhotosFileDragEnter,
    handlePhotosFileDragLeave,
    handlePhotosFileDragOver,
    handlePhotosFileDrop,
    photoDragSensors,
    handlePhotosDragEnd,
    handlePhotoTileRemove,
    handlePhotoTileRetry,
    handlePhotoTileRotate,
    idbRestoreOptimizeQueueRef,
    hydrateExistingImages,
  } = photoUpload

  const videoUpload = useListingVideoUpload({
    signInReturnPath: finSellReturnPath,
    openSignIn: signIn,
    supabase: supabaseRef.current,
    promptSignInOnUpload: false,
  })
  const {
    video,
    removedVideoIds,
    videoUploadReady,
    videoUploading,
    readyVideo,
    handleVideoInputChange,
    handleVideoRemove,
    handleVideoRetry,
    hydrateExistingVideo,
  } = videoUpload
  const videoFileInputId = useId()

  useEffect(() => {
    removedImageIdsRef.current = removedImageIds
  }, [removedImageIds])

  const restoreFormFromDraft = useCallback((snapshot: SellListingDraftFormSnapshot) => {
    setForm((prev) => {
      const next = {
        ...prev,
        ...(snapshot as Partial<FinFormState>),
        brandId:
          typeof snapshot.brandId === "string" ? snapshot.brandId : prev.brandId,
        brandModelId:
          typeof snapshot.brandModelId === "string" ? snapshot.brandModelId : prev.brandModelId,
        locationLat:
          typeof snapshot.locationLat === "number" ? snapshot.locationLat : prev.locationLat,
        locationLng:
          typeof snapshot.locationLng === "number" ? snapshot.locationLng : prev.locationLng,
      }
      return {
        ...next,
        ...applyFinReswellPackageDefaults({
          reswellPackageLengthIn: next.reswellPackageLengthIn,
          reswellPackageWidthIn: next.reswellPackageWidthIn,
          reswellPackageHeightIn: next.reswellPackageHeightIn,
          reswellPackageWeightLb: next.reswellPackageWeightLb,
          reswellPackageWeightOz: next.reswellPackageWeightOz,
        }),
      }
    })
    setFlowStep("form")
    persistFinSellFlowStep("form")
  }, [])

  useSellListingDraftPersistence({
    listingType: "fins",
    editId,
    startFresh,
    draftHydrated,
    setDraftHydrated,
    formSnapshot: { ...form, finFlowStep: flowStep } as SellListingDraftFormSnapshot,
    images,
    onRestoreForm: restoreFormFromDraft,
    idbRestoreOptimizeQueueRef,
    draftPhotosPendingRef,
  })

  useLayoutEffect(() => {
    if (typeof window === "undefined") return
    if (startFresh) {
      const fromCatalog =
        new URLSearchParams(window.location.search).get("from") === "catalog"
      if (fromCatalog) markSellCatalogSearchAgain()
      if (!isPendingPublish("fins")) {
        try {
          sessionStorage.setItem(SELL_SUPPRESS_IDB_RESTORE_KEY, "1")
        } catch {
          /* quota / private mode */
        }
      }
      clearSellServerDraftListingId("fins")
      router.replace("/sell/fins", { scroll: false })
    }
  }, [router, startFresh])

  const handleStartNewListing = useCallback(async () => {
    setStartNewListingBusy(true)
    try {
      for (const im of imagesRef.current) {
        if (im.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(im.previewUrl)
      }
      draftPhotosPendingRef.current = null
      clearPersistedFinSellFlowStep()
      setFlowStep("form")
      persistFinSellFlowStep("form")
      setForm(INITIAL_STATE)
      setImages([])
      setPublishValidationBanner(null)
      clearSellServerDraftListingId("fins")
      const {
        data: { user },
      } = await supabaseRef.current.auth.getUser()
      if (user) await clearSellListingDraft(user.id, "fins")
      toast.message("Starting a new listing — saved drafts stay in your dashboard.")
    } finally {
      setStartNewListingBusy(false)
    }
  }, [])

  const buildFinDraftPayload = useCallback(
    (listingId: string | null) => ({
      section: "fins" as const,
      listingId,
      title: form.title,
      description: form.description,
      price: readLiveSellListingPrice(form.price),
      sellerPurchasePrice: form.sellerPurchasePrice,
      sellerPurchasedFrom: form.sellerPurchasedFrom,
      sellerPurchasedOn: form.sellerPurchasedOn,
      condition: form.condition,
      stockQuantity: form.stockQuantity,
      size: form.size || null,
      finSetup: form.finSetup || null,
      finSystem: form.finSystem || null,
      brand: form.brand,
      brandId: form.brandId,
      model: form.model,
      brandModelId: form.brandModelId,
      locationLat: form.locationLat,
      locationLng: form.locationLng,
      locationCity: form.locationCity,
      locationState: form.locationState,
      shippingCostMode: normalizeSellShippingCostMode(form.shippingMode, actorIsAdmin === true),
      shippingPrice: form.shippingPrice,
      reswellPackageLengthIn: form.reswellPackageLengthIn,
      reswellPackageWidthIn: form.reswellPackageWidthIn,
      reswellPackageHeightIn: form.reswellPackageHeightIn,
      reswellPackageWeightLb: form.reswellPackageWeightLb,
      reswellPackageWeightOz: form.reswellPackageWeightOz,
      buyerOffers: form.buyerOffers,
    }),
    [form, actorIsAdmin],
  )

  const loadListingId = useMemo(
    () =>
      editId ??
      (wantsBlankListing ? null : getSellServerDraftListingId("fins")),
    [editId, wantsBlankListing],
  )

  const hydrateFinEdit = useCallback(
    async (listing: OwnedListingForEditRow) => {

      if ((listing as { status?: string }).status === "sold") {
        toast.message("This listing has sold — it can't be edited.")
        router.replace(
          listingDetailHref({
            id: String(listing.id),
            slug: (listing as { slug?: string | null }).slug ?? null,
          }),
        )
        return { status: "handled" as const }
      }

      if ((listing as { section?: string }).section !== "fins") {
        toast.error("Only fin listings can be edited here.")
        router.replace("/sell/fins", { scroll: false })
        return { status: "handled" as const }
      }

      setEditListingOwnerId(listing.user_id as string)
      const st = (listing as { status?: string }).status
      setEditListingStatus(typeof st === "string" ? st : null)
      if (st === "draft") {
        setSellServerDraftListingId("fins", String(listing.id))
        if (!editId) {
          replaceSellDraftEditUrl("fins", String(listing.id))
        }
      }
      await syncClientImpersonationForListingOwner(String(listing.user_id ?? ""))

      const loadedReswellPackage = reswellPackageFormFromDbRow(
        listing as {
          shipping_packed_length_in?: number | string | null
          shipping_packed_width_in?: number | string | null
          shipping_packed_height_in?: number | string | null
          shipping_packed_weight_oz?: number | string | null
        },
      )
      const shippingMode = finShippingModeFromListing(
        listing as {
          shipping_available?: boolean | null
          shipping_price?: number | string | null
          board_shipping_cost_mode?: string | null
        },
      )

      setForm({
        title: listing.title ?? "",
        description: (listing.description ?? "").trim() === "" ? "" : (listing.description ?? ""),
        price: String(listing.price ?? ""),
        sellerPurchasePrice: (() => {
          const v = (listing as { seller_purchase_price_usd?: number | string | null })
            .seller_purchase_price_usd
          if (v == null || v === "") return ""
          return String(v)
        })(),
        sellerPurchasedFrom:
          (listing as { seller_purchased_from?: string | null }).seller_purchased_from ?? "",
        sellerPurchasedOn:
          (listing as { seller_purchased_on?: string | null }).seller_purchased_on ?? "",
        condition: sellFormConditionValue(listing.condition),
        stockQuantity: sellFormStockQuantityValue((listing as { stock_quantity?: number | null }).stock_quantity),
        size: (listing as { fin_size?: string | null }).fin_size ?? "",
        finSetup: singleFinSetupSlugForForm((listing as { fins_setup?: string | null }).fins_setup),
        finSystem: (listing as { fin_system?: string | null }).fin_system ?? "",
        brand: (listing as { brand?: string | null }).brand?.trim() ?? "",
        brandId: (listing as { brand_id?: string | null }).brand_id?.trim() || null,
        model: (listing as { model?: string | null }).model?.trim() ?? "",
        brandModelId: (listing as { brand_model_id?: string | null }).brand_model_id?.trim() || null,
        locationCity: listing.city ?? "",
        locationState: listing.state ?? "",
        locationLat: listing.latitude != null ? Number(listing.latitude) : null,
        locationLng: listing.longitude != null ? Number(listing.longitude) : null,
        locationDisplay: [listing.city, listing.state].filter(Boolean).join(", "),
        shippingAvailable: true,
        localPickup: false,
        shippingMode,
        shippingPrice: shippingPriceToFormValue(listing.shipping_price),
        ...applyFinReswellPackageDefaults(loadedReswellPackage),
        buyerOffers:
          (listing as { buyer_offers_enabled?: boolean | null }).buyer_offers_enabled !== false,
      })

      const existingImages: ListingPhotoSlot[] = ((listing.listing_images as Array<{
        id: string
        url: string
        thumbnail_url: string | null
        is_primary: boolean | null
        sort_order: number | null
      }> | null) ?? [])
        .slice()
        .sort(
          (a, b) =>
            (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) ||
            (a.sort_order ?? 0) - (b.sort_order ?? 0),
        )
        .map((img) => {
          const url = img.url
          const thumb = img.thumbnail_url?.trim() || url
          return {
            clientId: img.id,
            id: img.id,
            previewUrl: proxiedListingImageSrc(thumb) ?? thumb,
            url,
            thumbnailUrl: thumb,
            optimizePhase: "done" as const,
            uploadPhase: "done" as const,
            progressFull: 100,
            progressThumb: 100,
            dropSourceFileAfterUpload: true,
          }
        })

      const existingVideos = (
        (listing.listing_videos as Array<{
          id: string
          url: string
          thumbnail_url?: string | null
          content_type?: string | null
          duration_seconds?: number | null
          byte_size?: number | null
          sort_order?: number | null
        }> | null) ?? []
      )
        .slice()
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      const firstVideo = existingVideos[0]
      if (firstVideo?.url?.trim()) {
        const thumb = firstVideo.thumbnail_url?.trim() || null
        hydrateExistingVideo(
          createEmptyListingVideoSlot({
            id: firstVideo.id,
            status: "ready",
            url: firstVideo.url,
            thumbnailUrl: thumb,
            previewUrl: thumb || firstVideo.url,
            contentType: firstVideo.content_type ?? null,
            durationSeconds: firstVideo.duration_seconds ?? null,
            byteSize: firstVideo.byte_size ?? null,
          }),
        )
      } else {
        hydrateExistingVideo(null)
      }

      setFlowStep("form")
      persistFinSellFlowStep("form")
      hydrateExistingImages(existingImages)
      return { status: "ready" as const }
    },
    [editId, hydrateExistingImages, hydrateExistingVideo, router],
  )

  const { editLoading, showEditSkeleton, editLoadError, retryEditLoad } = useOwnedListingEditLoad({
    editId: loadListingId,
    supabase: supabaseRef.current,
    signInReturnPath: loadListingId ? `/sell/fins?edit=${loadListingId}` : "/sell/fins",
    openSignIn: signIn,
    notFoundRedirectHref: "/sell/fins",
    router,
    onNotFound: () => {
      if (!editId) clearSellServerDraftListingId("fins")
    },
    onHydrate: hydrateFinEdit,
  })

  const editIdRef = useRef(editId)
  editIdRef.current = editId

  const shipFrom = useSellShipFromAddress({
    shippingSelected: form.shippingAvailable,
    ready: draftHydrated && !editLoading && !getImpersonation(),
    promptWhen: true,
    allowDismissToPickup: false,
    onLocalityReady: (loc, source) => {
      if (editIdRef.current && source === "load") return
      setForm((prev) => {
        if (source === "load" && prev.locationCity.trim()) return prev
        return { ...prev, ...listingLocationFormPatch(loc) }
      })
    },
  })

  usePendingPublishResume({
    listingKind: "fins",
    draftHydrated,
    formRef,
    imagesRef,
    editLoading,
  })

  const serverDraft = useSellServerDraft({
    section: "fins",
    supabase: supabaseRef.current,
    editId,
    editListingStatus,
    editLoading,
    draftHydrated,
    loading: submitting,
    formLooksFilled: () =>
      sellFormSnapshotLooksFilled("fins", {
        ...form,
        finFlowStep: flowStep,
      } as SellListingDraftFormSnapshot),
    buildDraftPayload: buildFinDraftPayload,
    imagesRef: imagesRef,
    removedImageIdsRef: removedImageIdsRef,
    setImages,
    onStartNewListing: handleStartNewListing,
    startNewListingBusy,
    optimizingAny: uploadingCount > 0,
    onOpenDraft: onSoftOpenDraft,
  })

  const {
    localServerDraftId,
    listingIsDraft,
    draftControls: finDraftControls,
    showDraftControls: showFinDraftControls,
  } = serverDraft

  const resumeDraftId = editId ?? (wantsBlankListing ? null : localServerDraftId)

  useEffect(() => {
    if (!draftHydrated || editId) return
    const pending = draftPhotosPendingRef.current
    if (!pending?.length) return
    draftPhotosPendingRef.current = null
  }, [draftHydrated, editId])

  const setField = useCallback(<K extends keyof FinFormState>(key: K, value: FinFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const supabase = supabaseRef.current
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        if (!cancelled) setActorIsAdmin(null)
        return
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", user.id)
        .maybeSingle()
      if (!cancelled) setActorIsAdmin(profile?.is_admin === true)
    })()
    return () => {
      cancelled = true
    }
  }, [])



  const enterFormStep = useCallback(() => {
    setFlowStep("form")
    persistFinSellFlowStep("form")
  }, [])

  const exitSellFlow = useCallback(() => {
    clearPersistedFinSellFlowStep()
  }, [])

  const applyCatalogSelection = useCallback((selection: FinCatalogSearchSelection) => {
    setForm((prev) => {
      const next: FinFormState = {
        ...prev,
        brand: selection.brandName,
        brandId: selection.brandId,
        title: prev.title.trim() ? prev.title : selection.suggestedTitle,
      }
      if (selection.kind === "model" || selection.kind === "variant") {
        next.model = selection.modelName
        next.brandModelId = selection.brandModelId
      } else {
        next.model = ""
        next.brandModelId = null
      }
      if (selection.kind === "variant") {
        next.finSetup = selection.finSetup || prev.finSetup
        next.finSystem = selection.finSystem || prev.finSystem
        next.size = selection.finSize || prev.size
      }
      return next
    })
    enterFormStep()
  }, [enterFormStep])

  // After draft hydration so `?new=1` URL strip/remount cannot consume the
  // session handoff before the form is ready — same order as surfboards.
  const catalogHandoffTakenRef = useRef(false)
  const [catalogSelectionCard, setCatalogSelectionCard] =
    useState<SellCatalogSelectionCardData | null>(null)
  useEffect(() => {
    if (!draftHydrated || catalogHandoffTakenRef.current || editId) return
    catalogHandoffTakenRef.current = true
    if (peekSellCatalogHandoff("fins")) markSellCatalogSearchAgain()
    const handoff = takeSellCatalogHandoff("fins")
    if (!handoff) return
    setCatalogSelectionCard(sellCatalogHandoffToSelectionCard(handoff))
    const selection = sellCatalogHandoffToFinSelection(handoff)
    if (selection) applyCatalogSelection(selection)
  }, [editId, draftHydrated, applyCatalogSelection])

  const sellSectionCompletion = useMemo(
    () =>
      computeFinSellSectionCompletion({
        title: form.title,
        readyPhotoCount: readyImages.length,
        condition: form.condition,
        description: form.description,
        locationCity: form.locationCity,
        locationState: form.locationState,
        shippingAvailable: form.shippingAvailable,
        localPickup: form.localPickup,
        shippingMode: form.shippingMode,
        shippingPrice: form.shippingPrice,
        reswellPackageLengthIn: form.reswellPackageLengthIn,
        reswellPackageWidthIn: form.reswellPackageWidthIn,
        reswellPackageHeightIn: form.reswellPackageHeightIn,
        reswellPackageWeightLb: form.reswellPackageWeightLb,
        reswellPackageWeightOz: form.reswellPackageWeightOz,
        price: form.price,
      }),
    [form, readyImages.length],
  )

  useSellFunnelStepTracking({
    listingType: "fins",
    sectionIds: SELL_FINS_FORM_SECTION_NAV_ITEMS.map((item) => item.id),
    sectionCompletion: sellSectionCompletion,
    enabled: flowStep === "form" && !editLoading,
  })

  const firstIncompleteSellSectionId = useMemo(() => {
    for (const item of SELL_FINS_FORM_SECTION_NAV_ITEMS) {
      if (sellSectionCompletion[item.id] !== true) return item.id
    }
    return null
  }, [sellSectionCompletion])

  const firstIncompleteSellSectionLabel = useMemo(() => {
    if (!firstIncompleteSellSectionId) return null
    return (
      SELL_FINS_FORM_SECTION_NAV_ITEMS.find((i) => i.id === firstIncompleteSellSectionId)?.label ??
      null
    )
  }, [firstIncompleteSellSectionId])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setPublishValidationBanner(null)

    const publishStartedAt = Date.now()
    logSellFunnelEvent({
      listingType: "fins",
      event: "publish_attempt",
      message: editId ? "edit" : "create",
    })

    const supabase = supabaseRef.current
    const session = await resolveClientSessionForMutation(supabase)
    const user = session?.user

    const persistDraftForSignIn = async () => {
      await beginGuestListingPublishAuth({
        kind: "fins",
        returnPath: finSellReturnPath(),
        openSignIn: signIn,
        persistDraft: () =>
          persistListingDraftSnapshot({
            listingType: "fins",
            formData: { ...form, finFlowStep: flowStep } as SellListingDraftFormSnapshot,
            images,
            userId: null,
            includeInFlightPhotos: true,
          }),
      })
    }

    if (!user || !session?.access_token) {
      await persistDraftForSignIn()
      return
    }

    if (form.shippingAvailable && !getImpersonation()) {
      const shipFromReady = await shipFrom.ensureShipFrom()
      if (!shipFromReady) {
        setPublishValidationBanner(
          "Add your ship-from address so we can print a shipping label after the sale.",
        )
        return
      }
    }

    const { data: actorProfile } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle()
    const submitActorIsAdmin = actorProfile?.is_admin === true
    setActorIsAdmin(submitActorIsAdmin)

    const livePrice = readLiveSellListingPrice(form.price)
    const pricedForm = livePrice === form.price ? form : { ...form, price: livePrice }
    if (livePrice !== form.price) setField("price", livePrice)

    const validationMessage = validateFinListingForm(pricedForm, {
      imageCount: images.length,
      imagesUploadReady,
      videoUploadReady,
    })
    if (validationMessage) {
      logSellFunnelEvent({
        listingType: "fins",
        event: "validation_failed",
        message: validationMessage,
      })
      setPublishValidationBanner(validationMessage)
      scrollPublishValidationBannerIntoView()
      return
    }
    if (videoUploading) {
      const message = "Hang tight — your video is still uploading."
      logSellFunnelEvent({
        listingType: "fins",
        event: "validation_failed",
        message,
      })
      setPublishValidationBanner(message)
      scrollPublishValidationBannerIntoView()
      return
    }

    const payload = {
      title: form.title,
      description: form.description,
      price: pricedForm.price,
      condition: form.condition,
      stockQuantity: parseBrandNewListingQuantity(form.stockQuantity) ?? 1,
      size: form.size || null,
      finSetup: form.finSetup || null,
      finSystem: form.finSystem || null,
      brand: form.brand,
      brandId: form.brandId,
      model: form.model,
      brandModelId: form.brandModelId,
      locationCity: form.locationCity,
      locationState: form.locationState,
      locationLat: form.locationLat ?? undefined,
      locationLng: form.locationLng ?? undefined,
      shippingAvailable: true,
      localPickup: false,
      shippingCostMode: normalizeSellShippingCostMode(form.shippingMode, submitActorIsAdmin),
      shippingPrice:
        normalizeSellShippingCostMode(form.shippingMode, submitActorIsAdmin) === "flat"
          ? Number(form.shippingPrice || 0)
          : null,
      reswellPackageLengthIn: form.reswellPackageLengthIn,
      reswellPackageWidthIn: form.reswellPackageWidthIn,
      reswellPackageHeightIn: form.reswellPackageHeightIn,
      reswellPackageWeightLb: form.reswellPackageWeightLb,
      reswellPackageWeightOz: form.reswellPackageWeightOz,
      buyerOffers: form.buyerOffers,
      sellerPurchasePrice: form.sellerPurchasePrice ? Number(form.sellerPurchasePrice) : null,
      sellerPurchasedFrom: form.sellerPurchasedFrom || null,
      sellerPurchasedOn: form.sellerPurchasedOn || null,
      images: readyImages.map((p, index) => ({
        id: p.id,
        url: p.url!,
        thumbnailUrl: p.thumbnailUrl ?? null,
        isPrimary: index === 0,
        sortOrder: index,
      })),
      videos: readyVideo ? [readyVideo] : [],
    }

    const parsedListing = createFinListingSchema.safeParse(payload)
    if (!parsedListing.success) {
      const message = parsedListing.error.issues[0]?.message ?? "Please check the form and try again."
      logSellFunnelEvent({
        listingType: "fins",
        event: "validation_failed",
        message,
      })
      setPublishValidationBanner(message)
      scrollPublishValidationBannerIntoView()
      return
    }
    const listingInput = parsedListing.data

    setSubmitting(true)
    try {
      clearImpersonationStorageIfCookieMissing()

      let storedImpersonation = getImpersonation()
      if (storedImpersonation && !submitActorIsAdmin) {
        clearImpersonation()
        storedImpersonation = null
      }

      const actingShopAccountId = await fetchActingShopAccountId()
      const editingOwnListing =
        Boolean(editId) &&
        Boolean(editListingOwnerId) &&
        listingOwnerIsOperableAccount(user.id, editListingOwnerId, actingShopAccountId)
      if (editingOwnListing && storedImpersonation) {
        clearImpersonation()
        storedImpersonation = null
      }

      const listingImpersonation =
        submitActorIsAdmin && storedImpersonation ? storedImpersonation : null

      const effectiveEditId = editId ?? localServerDraftId
      const isLocalOnlyServerDraftSubmit = Boolean(localServerDraftId && !editId)

      const adminImpersonatesListingOwner = Boolean(
        editId &&
          editListingOwnerId &&
          submitActorIsAdmin &&
          user.id !== editListingOwnerId,
      )

      if (effectiveEditId) {
        if (!isLocalOnlyServerDraftSubmit && editId && !editListingOwnerId) {
          toast.error("Listing is still loading. Try again in a moment.")
          setSubmitting(false)
          return
        }

        const ownerEditsOwnListing =
          isLocalOnlyServerDraftSubmit ||
          listingOwnerIsOperableAccount(user.id, editListingOwnerId, actingShopAccountId)

        if (adminImpersonatesListingOwner) {
          if (!editId) {
            toast.error("Listing is still loading. Try again in a moment.")
            setSubmitting(false)
            return
          }
          const updated = await updateOwnedListingViaApi({
            listingId: editId,
            listing: buildFinListingPersistFields(listingInput, { allowPrivilegedShippingModes: true }),
            removedImageIds,
            images: peerImagesToOwnedUpdateOps(listingInput.images),
            removedVideoIds,
            videos: listingInput.videos,
            publishFromDraft: listingIsDraft,
          })
          if (!updated.ok) {
            const message = sellActionErrorMessage(updated.error)
            logSellFunnelEvent({
              listingType: "fins",
              event: "publish_failed",
              message,
              durationMs: Date.now() - publishStartedAt,
            })
            toast.error(message)
            setSubmitting(false)
            return
          }
          logSellFunnelEvent({
            listingType: "fins",
            event: "publish_succeeded",
            listingId: editId ?? undefined,
            durationMs: Date.now() - publishStartedAt,
          })
          clearPersistedFinSellFlowStep()
          clearPendingPublish("fins")
          if (user.id) await clearSellListingDraft(user.id, "fins")
          toast.success(
            updated.published === true || listingIsDraft || isLocalOnlyServerDraftSubmit
              ? "Your fin is live!"
              : "Listing updated",
          )
          navigateAfterListingSave(`/l/${updated.slug ?? editId}`)
          return
        }

        if (!ownerEditsOwnListing) {
          toast.error(
            "This listing belongs to another account. From admin, open the seller and use impersonation for that shop, or sign in as the listing owner.",
          )
          setSubmitting(false)
          return
        }

        const updated = await updateOwnedListingViaApi({
          listingId: effectiveEditId,
          listing: buildFinListingPersistFields(listingInput),
          removedImageIds,
          images: peerImagesToOwnedUpdateOps(listingInput.images),
          removedVideoIds,
          videos: listingInput.videos,
          publishFromDraft: listingIsDraft || isLocalOnlyServerDraftSubmit,
        })
        if (!updated.ok) {
          const message = sellActionErrorMessage(updated.error)
          logSellFunnelEvent({
            listingType: "fins",
            event: "publish_failed",
            message,
            durationMs: Date.now() - publishStartedAt,
          })
          toast.error(message)
          setSubmitting(false)
          return
        }
        logSellFunnelEvent({
          listingType: "fins",
          event: "publish_succeeded",
          listingId: effectiveEditId,
          durationMs: Date.now() - publishStartedAt,
        })
        clearPersistedFinSellFlowStep()
        clearPendingPublish("fins")
        clearSellServerDraftListingId("fins")
        if (user.id) await clearSellListingDraft(user.id, "fins")
        toast.success(
          listingIsDraft || isLocalOnlyServerDraftSubmit ? "Your fin is live!" : "Listing updated",
        )
        navigateAfterListingSave(`/l/${updated.slug}`)
        return
      }

      clearPersistedFinSellFlowStep()
      await finalizePeerListingCreate({
        listingImpersonation,
        listingFields: buildFinListingPersistFields(
          listingInput,
          listingImpersonation ? { allowPrivilegedShippingModes: true } : undefined,
        ),
        images: listingInput.images.map((img: { url: string; thumbnailUrl?: string | null }) => ({
          url: img.url,
          thumbnailUrl: img.thumbnailUrl ?? null,
        })),
        videos: listingInput.videos,
        title: payload.title,
        section: "fins",
        bulkSlotId,
        router,
        successToast: "Your fin is live!",
        setSubmitting,
        publishStartedAt,
        directCreate: async () => {
          const result = await createFinListingAction(listingInput)
          if (!("error" in result)) {
            clearPendingPublish("fins")
            clearSellServerDraftListingId("fins")
            if (user.id) await clearSellListingDraft(user.id, "fins")
          }
          return result
        },
      })
    } catch (err) {
      const aborted = isSellSubmitAbortError(err)
      if (!aborted) {
        console.error("fin listing submit failed", err)
      }
      logSellFunnelEvent({
        listingType: "fins",
        event: "publish_failed",
        message: aborted
          ? "aborted"
          : err instanceof Error
            ? err.message
            : "Unexpected submit error",
        durationMs: Date.now() - publishStartedAt,
      })
      toast.error(
        aborted
          ? SELL_SUBMIT_INTERRUPTED_MESSAGE
          : editId
            ? "Something went wrong saving your listing."
            : "Something went wrong publishing your listing.",
      )
      setSubmitting(false)
    }
  }

  if (editLoadError) {
    return (
      <SellEditLoadError
        message={editLoadError}
        onRetry={retryEditLoad}
        backHref="/sell/fins"
        backLabel="Back to sell fins"
      />
    )
  }

  if (showEditSkeleton) {
    return <SellFlowRouteSkeleton />
  }

  return (
    <>
    <main
      aria-busy={editLoading || undefined}
      className={cn(
        "flex-1 w-full pt-8 pb-16 transition-opacity md:pb-20 lg:pb-24",
        SELL_PAGE_GROUND_CLASS,
        editLoading && "pointer-events-none opacity-60",
      )}
    >
      <AdminBulkListingBanner section="fins" bulkSlotId={bulkSlotId} />
      <div className="container relative mx-auto max-w-2xl min-h-[50vh] lg:max-w-6xl">
        <h1 className="sr-only">{editId ? "Edit fin listing" : "List your fins"}</h1>

        <div className="mb-6 border-t border-neutral-200 pt-4 pb-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <Breadcrumb>
              <BreadcrumbList className="gap-1.5 text-sm font-normal text-[#5c6b89] sm:gap-2">
                <BreadcrumbItem>
                  <BreadcrumbLink asChild className="text-[#5c6b89] hover:text-[#4a5768]">
                    <Link href="/">Home</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="text-[#5c6b89] [&>svg]:stroke-[1.25]" />
                <BreadcrumbItem>
                  <BreadcrumbLink asChild className="text-[#5c6b89] hover:text-[#4a5768]">
                    <Link href="/sell">Sell</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="text-[#5c6b89] [&>svg]:stroke-[1.25]" />
                <BreadcrumbItem>
                  <BreadcrumbPage className="font-normal text-[#5c6b89]">
                    {editId ? "Edit fin listing" : "List fins"}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3 shrink-0">
              {showFinDraftControls ||
              (!editLoading && (!editId || listingIsDraft) && !getImpersonation()) ? (
                <div className="flex items-center gap-3">
                  {finDraftControls}
                  <Button type="button" variant="ghost" size="icon" aria-label="Exit listing form" asChild>
                    <Link href="/sell" onClick={exitSellFlow}>
                      <X className="h-4 w-4" aria-hidden />
                    </Link>
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="ghost" size="icon" aria-label="Exit listing form" asChild>
                  <Link href="/sell" onClick={exitSellFlow}>
                    <X className="h-4 w-4" aria-hidden />
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </div>

        {!editLoading && publishValidationBanner ? (
          <SellPublishValidationBanner
            message={publishValidationBanner}
            firstIncompleteSectionId={firstIncompleteSellSectionId}
            firstIncompleteSectionLabel={firstIncompleteSellSectionLabel}
            onDismiss={() => setPublishValidationBanner(null)}
          />
        ) : null}

        <div className="flex w-full flex-col gap-8 lg:mx-auto lg:w-max lg:max-w-full lg:flex-row lg:items-start lg:gap-10 xl:gap-14">
          <div className="hidden shrink-0 lg:block lg:w-52 xl:w-56">
            <SellSectionNav
              items={SELL_FINS_FORM_SECTION_NAV_ITEMS}
              sectionCompletion={sellSectionCompletion}
            />
          </div>

          <div className="min-w-0 w-full max-w-2xl lg:w-auto lg:max-w-3xl lg:shrink-0">
            <SellSectionNavHorizontal
              items={SELL_FINS_FORM_SECTION_NAV_ITEMS}
              sectionCompletion={sellSectionCompletion}
              className="mb-8 hidden md:block lg:hidden"
            />

            <form
              ref={formRef}
              onSubmit={handleSubmit}
              className="space-y-10 lg:space-y-12"
              aria-busy={submitting}
            >
              <SellFormSection
                sectionId="sell-fins-section-photos-title"
                title="Photos & title"
                description="Start with clear photos of your fins, then add a short title. Buyers see these first."
                complete={sellSectionCompletion["sell-fins-section-photos-title"] === true}
              >
                <div className="space-y-8">
                  {catalogSelectionCard ? (
                    <SellCatalogSelectionCard
                      selection={catalogSelectionCard}
                      onRemove={() => {
                        setCatalogSelectionCard(null)
                        setForm((prev) => ({
                          ...prev,
                          brandId: null,
                          brandModelId: null,
                        }))
                      }}
                    />
                  ) : null}
                  <SellListingPhotoGrid
                    images={images}
                    maxPhotos={FIN_LISTING_MAX_PHOTOS}
                    fileInputId={fileInputId}
                    photosFileDragActive={photosFileDragActive}
                    onImageInputChange={handleImageInputChange}
                    onDragEnter={handlePhotosFileDragEnter}
                    onDragLeave={handlePhotosFileDragLeave}
                    onDragOver={handlePhotosFileDragOver}
                    onDrop={handlePhotosFileDrop}
                    onDragEnd={handlePhotosDragEnd}
                    onRemove={handlePhotoTileRemove}
                    onRetry={handlePhotoTileRetry}
                    onRotateQuarterTurns={handlePhotoTileRotate}
                    photoDragSensors={photoDragSensors}
                    video={video}
                    videoFileInputId={videoFileInputId}
                    onVideoInputChange={handleVideoInputChange}
                    onVideoRemove={handleVideoRemove}
                    onVideoRetry={handleVideoRetry}
                  />

                  <Separator className="bg-border" />

                  <div className="space-y-2">
                    <div className="flex items-end justify-between gap-2">
                      <Label htmlFor="fin-title">
                        Title{" "}
                        <span className="text-destructive" aria-hidden="true">
                          *
                        </span>
                      </Label>
                      <span
                        className={cn(
                          "text-xs tabular-nums",
                          form.title.length > FIN_LISTING_TITLE_MAX_LENGTH
                            ? "font-medium text-destructive"
                            : "text-muted-foreground",
                        )}
                        aria-live="polite"
                      >
                        {form.title.length}/{FIN_LISTING_TITLE_MAX_LENGTH}
                      </span>
                    </div>
                    <Input
                      id="fin-title"
                      className="h-11 border-foreground/20 bg-card shadow-sm placeholder:text-muted-foreground"
                      placeholder="e.g. FCS II Performer Tri Fins — Medium"
                      value={form.title}
                      maxLength={FIN_LISTING_TITLE_MAX_LENGTH}
                      onChange={(e) => setField("title", e.target.value)}
                      autoComplete="off"
                      required
                    />
                  </div>
                </div>
              </SellFormSection>

              <SellFormSection
                sectionId="sell-fins-section-details"
                title="Fin details & description"
                description="Setup, system, and size help buyers find the right set."
              >
                <div className="space-y-8">
                  <SellFinsFacetFields
                    condition={form.condition}
                    finSetup={form.finSetup}
                    finSystem={form.finSystem}
                    size={form.size}
                    brand={form.brand}
                    brandId={form.brandId}
                    model={form.model}
                    onConditionChange={(v) => setField("condition", v)}
                    stockQuantity={form.stockQuantity}
                    onStockQuantityChange={(v) => setField("stockQuantity", v)}
                    onFinSetupChange={(v) => setField("finSetup", v)}
                    onFinSystemChange={(v) => setField("finSystem", v)}
                    onSizeChange={(v) => setField("size", v)}
                    onBrandChange={(v) => {
                      setForm((prev) => {
                        const clear =
                          prev.brandId &&
                          prev.brand.trim() &&
                          v.trim() !== prev.brand.trim()
                        if (!clear) return { ...prev, brand: v }
                        return {
                          ...prev,
                          brand: v,
                          brandId: null,
                          brandModelId: null,
                          model: "",
                        }
                      })
                    }}
                    onBrandSelect={(opt) => {
                      setForm((prev) => ({
                        ...prev,
                        brandId: opt.brandId,
                        brand: opt.brandName,
                        brandModelId: null,
                        model: "",
                      }))
                    }}
                    onModelChange={(v) => setField("model", v)}
                  />

                  <Separator className="bg-border" />

                  <SellListingDescriptionField
                    id="fin-description"
                    value={form.description}
                    onChange={(v) => setField("description", v)}
                    placeholder="Material, ride feel, any wear or repairs, why you're selling…"
                  />
                </div>
              </SellFormSection>

              <SellFormSection
                sectionId="sell-fins-section-delivery"
                title="Shipping"
                description="Pin where you're shipping from and choose how shipping works. Fin listings ship only — local pickup isn't available."
              >
                <div className="space-y-8">
                  <LocationPicker
                    initialLat={form.locationLat ?? undefined}
                    initialLng={form.locationLng ?? undefined}
                    initialCity={form.locationCity}
                    initialState={form.locationState}
                    initialDisplay={form.locationDisplay}
                    onLocationSelect={(loc) => {
                      setForm((prev) => ({
                        ...prev,
                        locationLat: loc.lat,
                        locationLng: loc.lng,
                        locationCity: loc.city,
                        locationState: loc.state,
                        locationDisplay: loc.displayName,
                      }))
                    }}
                    onLocationClear={() => {
                      setForm((prev) => ({
                        ...prev,
                        locationLat: null,
                        locationLng: null,
                        locationCity: "",
                        locationState: "",
                        locationDisplay: "",
                      }))
                    }}
                  />

                  <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
                    <h3 className="text-sm font-semibold text-foreground">
                      Shipping cost in the Continental U.S.{" "}
                      <span className="text-destructive" aria-hidden>
                        *
                      </span>
                    </h3>
                    <SellShippingCostModeRadios
                      idPrefix="sell-fins"
                      value={form.shippingMode}
                      onChange={(mode) => setField("shippingMode", mode)}
                      reswellDetails={{
                        originCity: form.locationCity,
                        originState: form.locationState,
                      }}
                      reswellPackageSlot={
                        <ReswellPackageDimensionsCard
                          showHeading
                          lengthPlaceholder="e.g. 10"
                          className="rounded-lg border-border bg-background p-3 shadow-none sm:p-4"
                          lengthIn={form.reswellPackageLengthIn}
                          widthIn={form.reswellPackageWidthIn}
                          heightIn={form.reswellPackageHeightIn}
                          weightLb={form.reswellPackageWeightLb}
                          weightOz={form.reswellPackageWeightOz}
                          onLengthInChange={(v) =>
                            setField("reswellPackageLengthIn", normalizeTapeStyleInchesInput(v))
                          }
                          onWidthInChange={(v) =>
                            setField("reswellPackageWidthIn", normalizeTapeStyleInchesInput(v))
                          }
                          onHeightInChange={(v) =>
                            setField("reswellPackageHeightIn", normalizeTapeStyleInchesInput(v))
                          }
                          onWeightLbChange={(v) => setField("reswellPackageWeightLb", v)}
                          onWeightOzChange={(v) => setField("reswellPackageWeightOz", v)}
                        />
                      }
                      flatRateSlot={
                        <div className="space-y-2 rounded-lg border border-border bg-background p-4 sm:p-5">
                          <Label htmlFor="fin-shipping-price" className="text-sm font-semibold text-foreground">
                            Shipping rate{" "}
                            <span className="text-destructive" aria-hidden>
                              *
                            </span>
                          </Label>
                          <div className="relative max-w-md">
                            <span
                              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm tabular-nums text-muted-foreground"
                              aria-hidden
                            >
                              $
                            </span>
                            <Input
                              id="fin-shipping-price"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={form.shippingPrice}
                              onChange={(e) => setField("shippingPrice", e.target.value)}
                              className="h-11 border-foreground/20 bg-card pl-8 tabular-nums shadow-sm placeholder:text-muted-foreground"
                            />
                          </div>
                        </div>
                      }
                    />
                  </div>
                </div>
              </SellFormSection>

              <SellFormSection
                sectionId="sell-fins-section-publish"
                title="Price & publish your listing"
              >
                <div className="space-y-6">
                  <SellPriceFields
                    listingPrice={form.price}
                    onListingPriceChange={(value) => setField("price", value)}
                    sellerPurchasePrice={form.sellerPurchasePrice}
                    onSellerPurchasePriceChange={(value) => setField("sellerPurchasePrice", value)}
                    sellerPurchasedFrom={form.sellerPurchasedFrom}
                    onSellerPurchasedFromChange={(value) => setField("sellerPurchasedFrom", value)}
                    sellerPurchasedOn={form.sellerPurchasedOn}
                    onSellerPurchasedOnChange={(value) => setField("sellerPurchasedOn", value)}
                    purchaseAccordionTitle="What you paid for the fins"
                    purchaseAccordionDescription="Keep track of what you paid versus what they sell for. This info is for your benefit only."
                    priceGuidance={
                      actorIsAdmin === true
                        ? {
                            categorySlug: "fins",
                            brandId: form.brandId,
                            brandModelId: form.brandModelId,
                            condition: form.condition.trim() || null,
                          }
                        : null
                    }
                    afterListingPrice={
                      <div className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
                        <div className="flex gap-3">
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-foreground text-background"
                            aria-hidden
                          >
                            <Zap className="h-4 w-4" strokeWidth={2.5} />
                          </div>
                          <div className="min-w-0 space-y-1">
                            <h3 className="text-sm font-semibold text-foreground">
                              Sell your fins even faster
                            </h3>
                            <p className="text-sm leading-relaxed text-muted-foreground">
                              Increase your chances of selling with offers from buyers.
                            </p>
                          </div>
                        </div>

                        <Separator className="my-5" />

                        <div className="flex gap-4">
                          <Switch
                            id="sell-fins-buyer-offers"
                            checked={form.buyerOffers}
                            onCheckedChange={(v) => setField("buyerOffers", v === true)}
                            className="mt-0.5 shrink-0 data-[state=checked]:bg-listingHeart"
                            aria-label="Allow buyers to make offers"
                          />
                          <div className="min-w-0 space-y-1">
                            <Label
                              htmlFor="sell-fins-buyer-offers"
                              className="cursor-pointer text-sm font-medium text-foreground"
                            >
                              Allow buyers to make offers
                            </Label>
                            <p className="text-sm leading-relaxed text-muted-foreground">
                              Lets you negotiate a final price with buyers before checkout.
                            </p>
                          </div>
                        </div>
                      </div>
                    }
                  />
                  <Separator />
                  <Button
                    type="submit"
                    size="lg"
                    className="relative w-full transition-shadow"
                    disabled={submitting || uploadingCount > 0}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        {editId ? "Saving…" : "Publishing…"}
                      </>
                    ) : editId ? (
                      listingIsDraft ? "Publish listing" : "Save changes"
                    ) : (
                      "Create Listing"
                    )}
                  </Button>
                  {uploadingCount > 0 ? (
                    <p className="text-center text-xs text-muted-foreground">
                      {uploadingCount} photo{uploadingCount > 1 ? "s" : ""} still uploading…
                    </p>
                  ) : null}
                  {videoUploading ? (
                    <p className="text-center text-xs text-muted-foreground">
                      Video still uploading…
                    </p>
                  ) : null}
                </div>
              </SellFormSection>
            </form>
          </div>
        </div>
      </div>
    </main>
    {shipFrom.dialog}
    </>
  )
}
