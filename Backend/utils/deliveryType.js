export const DELIVERY_TYPE_LABELS = {
  regular: "Serving Delivery",
  missing_delivery: "Missing Item Delivery",
  return_item: "Return Item Delivery",
  return_order: "Return Order Delivery"
};

/**
 * Resolve the canonical delivery type and display metadata for a DeliverySchedule.
 * Works both with the explicit `delivery_type` column and as a fallback for legacy rows.
 */
export function getDeliveryTypeInfo(schedule, options = {}) {
  const {
    matchingMissedLogs = [],
    matchingReturnedLogs = [],
    isFullSourceReturn = false,
    onlyMissedItemsInSchedule = false
  } = options;

  const rawType = schedule?.delivery_type;
  const hasMissingFlag = Boolean(schedule?.is_missing_delivery) || rawType === "missing_delivery";
  const hasReturnedFlag =
    Boolean(schedule?.is_returned_serving) ||
    rawType === "return_item" ||
    rawType === "return_order";

  let delivery_type = "regular";
  if (rawType === "return_order" || (schedule?.is_returned_serving && isFullSourceReturn)) {
    delivery_type = "return_order";
  } else if (rawType === "return_item" || schedule?.is_returned_serving) {
    delivery_type = "return_item";
  } else if (hasMissingFlag || (matchingMissedLogs.length > 0 && onlyMissedItemsInSchedule)) {
    delivery_type = "missing_delivery";
  }

  const is_missing_delivery = delivery_type === "missing_delivery";
  const is_returned_serving = delivery_type === "return_item" || delivery_type === "return_order";
  const has_missing_items = is_missing_delivery || matchingMissedLogs.length > 0;
  const has_returned_items = is_returned_serving || matchingReturnedLogs.length > 0;

  return {
    delivery_type,
    delivery_type_label: DELIVERY_TYPE_LABELS[delivery_type] || "Serving Delivery",
    is_missing_delivery,
    is_returned_serving,
    has_missing_items,
    has_returned_items
  };
}

/**
 * Compute the exact payable wallet deduction for a subscription DeliverySchedule
 * based on packed/actually-delivered item quantities rather than unfulfilled demand.
 */
export function calculateSubscriptionPayableAmount({
  deliveryType = "regular",
  perServiceAmount = 0,
  marginPercent = 0,
  deliveryItems = [],
  alreadyPaidOnSource = 0,
  alreadyPaidOnReturnOriginal = false,
  unpaidCarryOverBudget = 0
}) {
  const perService = Math.max(0, parseFloat(perServiceAmount || 0));
  const marginMultiplier = 1 + (parseFloat(marginPercent || 0) / 100);

  let demandedCost = 0;
  let actualCost = 0;
  let totalNonZeroItems = 0;
  let deliveredItemsCount = 0;
  let missedItemsCount = 0;

  for (const item of deliveryItems || []) {
    const demandedQty = parseFloat(item.qty_gm || 0);
    const actualQty =
      item.packed_qty !== null && item.packed_qty !== undefined
        ? parseFloat(item.packed_qty)
        : demandedQty;
    const unitRate =
      parseFloat(item.Product?.purchase_price_per_gm || item.purchase_price_per_gm || 0) *
      marginMultiplier;

    demandedCost += demandedQty * unitRate;
    actualCost += actualQty * unitRate;

    if (demandedQty > 0) {
      totalNonZeroItems += 1;
      if (actualQty > 0) {
        deliveredItemsCount += 1;
      }
      if (item.packed_qty !== null && item.packed_qty !== undefined && actualQty < demandedQty) {
        missedItemsCount += 1;
      }
    }
  }

  const hasPartialOrMissed = missedItemsCount > 0;
  let payableAmount = perService;

  if (deliveryType === "missing_delivery") {
    if (alreadyPaidOnSource >= perService - 0.5 && perService > 0) {
      payableAmount = 0;
    } else if (alreadyPaidOnSource > 0) {
      const remainingBudget = Math.max(0, perService - alreadyPaidOnSource);
      payableAmount = Math.min(actualCost, remainingBudget);
    } else {
      payableAmount = deliveryItems.length > 0 ? Math.min(actualCost, perService) : 0;
    }
  } else if (deliveryType === "return_item" || deliveryType === "return_order") {
    if (alreadyPaidOnReturnOriginal) {
      payableAmount = 0;
    } else {
      payableAmount = deliveryItems.length > 0 ? Math.min(perService, actualCost) : perService;
    }
  } else {
    // Regular Serving Delivery
    if (!deliveryItems || deliveryItems.length === 0) {
      payableAmount = perService;
    } else if (actualCost <= 0) {
      payableAmount = 0;
    } else if (hasPartialOrMissed) {
      const proportional =
        demandedCost > perService && demandedCost > 0
          ? perService * (actualCost / demandedCost)
          : actualCost;
      payableAmount = Math.min(perService, actualCost, proportional);
    } else {
      const maxAllowed = perService + Math.max(0, unpaidCarryOverBudget);
      payableAmount = Math.min(maxAllowed, actualCost);
    }
  }

  payableAmount = Math.round(Math.max(0, payableAmount) * 100) / 100;

  return {
    payableAmount,
    perServiceAmount: Math.round(perService * 100) / 100,
    actualCost: Math.round(actualCost * 100) / 100,
    demandedCost: Math.round(demandedCost * 100) / 100,
    totalNonZeroItems,
    deliveredItemsCount,
    missedItemsCount,
    isPartialDelivery: hasPartialOrMissed
  };
}

/**
 * Returns true if a DeliverySchedule is still pending/undelivered and belongs
 * to a cancelled Subscription or WaterSubscription (or has no parent subscription).
 * Preserves historical 'delivered' and 'returned' records.
 */
export function isCancelledSchedule(schedule) {
  if (!schedule) return true;
  if (schedule.status === "delivered" || schedule.status === "returned") {
    return false;
  }
  const hasSub = Boolean(schedule.Subscription);
  const hasWaterSub = Boolean(schedule.WaterSubscription);
  if (!hasSub && !hasWaterSub) {
    return true;
  }
  if (hasSub && schedule.Subscription.status === "cancelled") {
    return true;
  }
  if (hasWaterSub && schedule.WaterSubscription.status === "cancelled") {
    return true;
  }
  return false;
}
