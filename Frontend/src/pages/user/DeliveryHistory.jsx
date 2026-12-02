import { useEffect, useState } from "react";
import api from "../../api/axios";
import { getDeliveryTypeMeta } from "../../utils/deliveryType";

export default function DeliveryHistory() {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedSchedule, setSelectedSchedule] = useState(null);
  const [returnType, setReturnType] = useState("all"); // 'all' or 'specific'
  const [selectedItems, setSelectedItems] = useState({}); // { [id]: { checked: true, return_qty: val } }
  const [returnForm, setReturnForm] = useState({ return_reason: "" });
  const [returnPhoto, setReturnPhoto] = useState(null);
  const [submittingReturn, setSubmittingReturn] = useState(false);
  const [msg, setMsg] = useState("");

  const fetchHistory = () => {
    api.get("/delivery-history")
      .then(r => setHistory(r.data.history || []))
      .finally(() => setLoading(false));
  };
  useEffect(fetchHistory, []);

  // Initialize return items when a schedule is selected
  useEffect(() => {
    if (selectedSchedule) {
      const initial = {};
      selectedSchedule.DeliveryItems?.filter(i => {
        const delQty = i.delivered_qty !== undefined && i.delivered_qty !== null
          ? parseFloat(i.delivered_qty)
          : (i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0));
        return i.return_status === "none" && delQty > 0;
      }).forEach(item => {
        const delQty = item.delivered_qty !== undefined && item.delivered_qty !== null
          ? parseFloat(item.delivered_qty)
          : (item.packed_qty !== null && item.packed_qty !== undefined ? parseFloat(item.packed_qty) : parseFloat(item.qty_gm || 0));
        initial[item.id] = { checked: true, return_qty: delQty };
      });
      setSelectedItems(initial);
      setReturnType("all");
      setReturnForm({ return_reason: "" });
      setReturnPhoto(null);
    } else {
      setSelectedItems({});
    }
  }, [selectedSchedule]);

  const handleReturnSubmit = async (e) => {
    e.preventDefault();

    const itemsToReturn = [];
    if (returnType === "all") {
      selectedSchedule.DeliveryItems?.filter(i => {
        const delQty = i.delivered_qty !== undefined && i.delivered_qty !== null
          ? parseFloat(i.delivered_qty)
          : (i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0));
        return i.return_status === "none" && delQty > 0;
      }).forEach(item => {
        const delQty = item.delivered_qty !== undefined && item.delivered_qty !== null
          ? parseFloat(item.delivered_qty)
          : (item.packed_qty !== null && item.packed_qty !== undefined ? parseFloat(item.packed_qty) : parseFloat(item.qty_gm || 0));
        itemsToReturn.push({
          delivery_item_id: item.id,
          return_qty: delQty
        });
      });
    } else {
      Object.keys(selectedItems).forEach(id => {
        const itemInfo = selectedItems[id];
        if (itemInfo.checked) {
          itemsToReturn.push({
            delivery_item_id: parseInt(id),
            return_qty: parseFloat(itemInfo.return_qty)
          });
        }
      });
    }

    if (itemsToReturn.length === 0) {
      setMsg("❌ Please select at least one item to return");
      return;
    }

    setSubmittingReturn(true);
    setMsg("");
    const fd = new FormData();
    fd.append("items", JSON.stringify(itemsToReturn));
    fd.append("return_reason", returnForm.return_reason);
    if (returnPhoto) fd.append("photo", returnPhoto);

    try {
      await api.post("/return-item", fd, { headers: { "Content-Type": "multipart/form-data" } });
      setMsg("✅ Return request submitted successfully!");
      setSelectedSchedule(null);
      fetchHistory();
    } catch (err) {
      setMsg(`❌ ${err.response?.data?.message || "Something went wrong"}`);
    } finally {
      setSubmittingReturn(false);
    }
  };

  const returnStatusBadge = (s) => ({
    none: <span className="badge badge-gray">No Return</span>,
    requested: <span className="badge badge-yellow">Return Pending</span>,
    approved: <span className="badge badge-green">Returned ✓</span>,
    rejected: <span className="badge badge-red">Rejected</span>,
  }[s] || null);

  if (loading) return <div className="flex items-center justify-center h-64 text-gray-600">Loading history...</div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="page-header">Delivery History 📦</h1>
        <p className="page-sub">{history.length} past deliveries</p>
      </div>

      {msg && (
        <div className={`rounded-xl px-4 py-3 text-sm ${msg.startsWith("✅") ? "bg-fresh-100/30 text-fresh-600 border border-fresh-700/50" : "bg-red-900/30 text-red-600 border border-red-700/50"}`}>
          {msg}
        </div>
      )}

      {/* Return Modal */}
      {selectedSchedule && (
        <div className="fixed inset-0 bg-gray-900/10 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-300 rounded-2xl p-6 w-full max-w-md animate-slide-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-gray-900">Request Return ↩️</h3>
              <button onClick={() => setSelectedSchedule(null)} className="text-gray-600 hover:text-gray-900 text-2xl">&times;</button>
            </div>
            
            {/* Return Type Selector */}
            <div className="flex gap-2 p-1 bg-gray-100 rounded-xl mb-4">
              <button
                type="button"
                onClick={() => setReturnType("all")}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all ${returnType === "all" ? "bg-fresh-600 text-gray-900 shadow" : "text-gray-600 hover:text-gray-900"}`}
              >
                Whole Order
              </button>
              <button
                type="button"
                onClick={() => setReturnType("specific")}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all ${returnType === "specific" ? "bg-fresh-600 text-gray-900 shadow" : "text-gray-600 hover:text-gray-900"}`}
              >
                Specific Products
              </button>
            </div>

            <form onSubmit={handleReturnSubmit} className="space-y-4">
              {returnType === "all" ? (
                <div className="bg-gray-100/30 border border-gray-200 p-3 rounded-xl space-y-1">
                  <p className="text-xs text-gray-600 mb-2">The following delivered items will be returned in full:</p>
                  {selectedSchedule.DeliveryItems?.filter(i => {
                    const delQty = i.delivered_qty !== undefined && i.delivered_qty !== null
                      ? parseFloat(i.delivered_qty)
                      : (i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0));
                    return i.return_status === "none" && delQty > 0;
                  }).map(item => {
                    const delQty = item.delivered_qty !== undefined && item.delivered_qty !== null
                      ? parseFloat(item.delivered_qty)
                      : (item.packed_qty !== null && item.packed_qty !== undefined ? parseFloat(item.packed_qty) : parseFloat(item.qty_gm || 0));
                    return (
                      <p key={item.id} className="text-gray-900 text-xs font-medium">• {item.Product?.name} ({delQty}{item.Product?.unit || 'g'})</p>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                  {selectedSchedule.DeliveryItems?.filter(i => {
                    const delQty = i.delivered_qty !== undefined && i.delivered_qty !== null
                      ? parseFloat(i.delivered_qty)
                      : (i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0));
                    return i.return_status === "none" && delQty > 0;
                  }).map(item => {
                    const delQty = item.delivered_qty !== undefined && item.delivered_qty !== null
                      ? parseFloat(item.delivered_qty)
                      : (item.packed_qty !== null && item.packed_qty !== undefined ? parseFloat(item.packed_qty) : parseFloat(item.qty_gm || 0));
                    const info = selectedItems[item.id] || { checked: false, return_qty: delQty };
                    return (
                      <div key={item.id} className="flex items-center justify-between gap-3 p-2.5 bg-gray-100/40 rounded-xl border border-gray-850">
                        <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={info.checked}
                            onChange={e => setSelectedItems({
                              ...selectedItems,
                              [item.id]: { ...info, checked: e.target.checked }
                            })}
                            className="checkbox"
                          />
                          <div className="min-w-0">
                            <p className="text-gray-900 font-medium text-xs truncate">{item.Product?.name}</p>
                            <p className="text-gray-500 text-[10px]">Delivered: {delQty}{item.Product?.unit || 'g'}</p>
                          </div>
                        </label>
                        {info.checked && (
                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="number"
                              min="1"
                              max={delQty}
                              value={info.return_qty}
                              onChange={e => setSelectedItems({
                                ...selectedItems,
                                [item.id]: { ...info, return_qty: e.target.value }
                              })}
                              className="input py-1 px-1.5 text-xs w-16 text-center"
                              required
                            />
                            <span className="text-gray-500 text-[10px]">{item.Product?.unit || 'g'}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div>
                <label className="label text-xs">Reason for Return</label>
                <textarea
                  className="input text-sm"
                  rows={3}
                  placeholder="Describe the issue..."
                  value={returnForm.return_reason}
                  onChange={e => setReturnForm({...returnForm, return_reason: e.target.value})}
                  required
                />
              </div>

              <div>
                <label className="label text-xs">Upload Photo (optional)</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => setReturnPhoto(e.target.files[0])}
                  className="block text-xs text-gray-600 file:btn-secondary file:text-xs file:mr-3 file:border-0"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button type="submit" disabled={submittingReturn} className="btn-primary flex-1">
                  {submittingReturn ? "Submitting..." : "Submit Return"}
                </button>
                <button type="button" onClick={() => setSelectedSchedule(null)} className="btn-secondary">Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {history.length === 0 ? (
        <div className="card text-center py-12 text-gray-500">
          <p className="text-4xl mb-3">📦</p>
          <p>No deliveries received yet. Your history will appear here after the first delivery.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {history.map(sched => {
            const typeMeta = getDeliveryTypeMeta(sched);
            const itemsList = (sched.DeliveryItems || []).filter(item => parseFloat(item.qty_gm || 0) > 0 || parseFloat(item.packed_qty || 0) > 0);
            const deliveredList = itemsList.filter(i => {
              const delQty = i.delivered_qty !== undefined && i.delivered_qty !== null
                ? parseFloat(i.delivered_qty)
                : (i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0));
              return delQty > 0;
            });
            const missedList = itemsList.filter(i => {
              const delQty = i.delivered_qty !== undefined && i.delivered_qty !== null
                ? parseFloat(i.delivered_qty)
                : (i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0));
              return parseFloat(i.qty_gm || 0) > 0 && delQty <= 0;
            });
            const returnedCount = deliveredList.filter(i => i.return_status === 'approved' || i.return_status === 'requested').length;
            const hasReturnable = deliveredList.some(i => i.return_status === "none");

            return (
            <div key={sched.id} className="card space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-gray-900">{sched.Subscription?.Package?.name}</p>
                    <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${typeMeta.badgeClass}`}>
                      <span>{typeMeta.icon}</span> {typeMeta.label}
                    </span>
                  </div>
                  <p className="text-gray-600 text-sm">Delivered: {sched.actual_delivery_date || sched.scheduled_date}</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold bg-green-50 text-green-700 border border-green-200 px-2 py-0.5 rounded-full">
                    ✅ {deliveredList.length} Delivered
                  </span>
                  {missedList.length > 0 && (
                    <span className="text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200 px-2 py-0.5 rounded-full">
                      ⚠️ {missedList.length} Not Delivered
                    </span>
                  )}
                  {returnedCount > 0 && (
                    <span className="text-[11px] font-semibold bg-orange-50 text-orange-700 border border-orange-200 px-2 py-0.5 rounded-full">
                      ↩️ {returnedCount} Returned
                    </span>
                  )}
                  {hasReturnable && (
                    <button onClick={() => setSelectedSchedule(sched)} className="text-xs text-yellow-600 hover:text-yellow-700 font-semibold border border-yellow-300 bg-yellow-50 px-2.5 py-1 rounded-lg">↩️ Return</button>
                  )}
                </div>
              </div>

              {deliveredList.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-green-700 mb-1.5">Delivered Items ({deliveredList.length})</p>
                  <div className="flex flex-wrap gap-2">
                    {deliveredList.map(item => {
                      const deliveredQty = item.delivered_qty !== undefined && item.delivered_qty !== null
                        ? parseFloat(item.delivered_qty)
                        : (item.packed_qty !== null && item.packed_qty !== undefined ? parseFloat(item.packed_qty) : parseFloat(item.qty_gm));
                      return (
                        <div key={item.id} className="flex items-center gap-1.5">
                          <span className="bg-green-50 text-green-900 border border-green-200 text-xs px-2.5 py-1 rounded-lg font-medium">
                            {item.Product?.name} ({deliveredQty}{item.Product?.unit || 'g'})
                          </span>
                          {returnStatusBadge(item.return_status)}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {missedList.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-red-600 mb-1.5">Not Delivered / Missed ({missedList.length})</p>
                  <div className="flex flex-wrap gap-2">
                    {missedList.map(item => (
                      <span key={item.id} className="bg-red-50 text-red-700 border border-red-200 text-xs px-2.5 py-1 rounded-lg">
                        {item.Product?.name} ({parseFloat(item.qty_gm)}{item.Product?.unit || 'g'} — Not Delivered)
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
          })}
        </div>
      )}
    </div>
  );
}
