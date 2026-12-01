export function getDeliveryTypeMeta(record = {}) {
  const rawType = record.delivery_type;
  let type = "regular";

  if (rawType === "return_order") {
    type = "return_order";
  } else if (rawType === "return_item" || rawType === "returned_serving") {
    type = "return_item";
  } else if (rawType === "missing_delivery" || record.is_missing_delivery) {
    type = "missing_delivery";
  } else if (record.is_returned_serving) {
    type = "return_item";
  }

  const metaMap = {
    regular: {
      type: "regular",
      label: "Serving Delivery",
      icon: "🥗",
      badgeClass: "bg-slate-100 text-slate-700 border-slate-300",
      cardClass: "border-gray-200 bg-gray-50/70 hover:bg-white hover:border-gray-300"
    },
    missing_delivery: {
      type: "missing_delivery",
      label: "Missing Item Delivery",
      icon: "⚠️",
      badgeClass: "bg-amber-100 text-amber-900 border-amber-300",
      cardClass: "border-amber-300 bg-amber-50/50 hover:bg-amber-50/70 shadow-2xs"
    },
    return_item: {
      type: "return_item",
      label: "Return Item Delivery",
      icon: "↩️",
      badgeClass: "bg-purple-100 text-purple-900 border-purple-300",
      cardClass: "border-purple-300 bg-purple-50/40 hover:bg-purple-50/60 shadow-2xs"
    },
    return_order: {
      type: "return_order",
      label: "Return Order Delivery",
      icon: "🔄",
      badgeClass: "bg-rose-100 text-rose-900 border-rose-300",
      cardClass: "border-rose-300 bg-rose-50/40 hover:bg-rose-50/60 shadow-2xs"
    }
  };

  return metaMap[type] || metaMap.regular;
}
