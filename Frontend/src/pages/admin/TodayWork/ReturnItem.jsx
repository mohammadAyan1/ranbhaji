import React, { useEffect, useState } from "react";
import api from "../../../api/axios";

export default function ReturnItem() {
  const [returns, setReturns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  // Modal State for Review
  const [reviewModalData, setReviewModalData] = useState(null);
  const [isRescheduled, setIsRescheduled] = useState(true);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [isWaste, setIsWaste] = useState(false);
  const [wasteQty, setWasteQty] = useState("");
  const [addToStock, setAddToStock] = useState(true);

  const toggleRow = (id) => {
    setExpandedId(expandedId === id ? null : id);
  };

  const getISTDate = (offsetDays = 0) => {
    const now = new Date();
    now.setMinutes(now.getMinutes() + 330);
    if (offsetDays !== 0) now.setDate(now.getDate() + offsetDays);
    return now.toISOString().split('T')[0];
  };

  // Filters
  const [fromDate, setFromDate] = useState(() => getISTDate(0));
  const [toDate, setToDate] = useState(() => getISTDate(0));
  const [orderId, setOrderId] = useState("");
  const [allTime, setAllTime] = useState(false);

  const fetchReturns = async (customParams = null) => {
    setLoading(true);
    try {
      let params = {};
      if (customParams) {
        params = { ...customParams };
      } else {
        if (orderId) params.order_id = orderId;
        if (fromDate && toDate) {
          params.from_date = fromDate;
          params.to_date = toDate;
        }
        if (allTime) params.all_time = true;
      }

      const res = await api.get("/admin/returns", { params });

      // Group returns by order
      const grouped = {};
      (res.data.returns || []).forEach(r => {
        if (r.is_full_return) return; // Only show PARTIAL returns here
        const scheduleId = r.DeliverySchedule?.id || "unknown";
        if (!grouped[scheduleId]) {
          grouped[scheduleId] = {
            schedule: r.DeliverySchedule,
            items: []
          };
        }
        grouped[scheduleId].items.push(r);
      });

      const groupedArray = Object.values(grouped).sort((a, b) => {
        if (!a.schedule || !b.schedule) return 0;
        return new Date(b.schedule.actual_delivery_date) - new Date(a.schedule.actual_delivery_date) || b.schedule.id - a.schedule.id;
      });

      setReturns(groupedArray);
    } catch (err) {
      setMsg(`❌ Failed to fetch returns: ${err.response?.data?.message || err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReturns({ from_date: getISTDate(0), to_date: getISTDate(0) });
  }, []);

  const handleQuickFilter = (type) => {
    if (type === 'today') {
      const today = getISTDate(0);
      setFromDate(today);
      setToDate(today);
      setAllTime(false);
      setOrderId("");
      fetchReturns({ from_date: today, to_date: today });
    } else if (type === 'yesterday') {
      const yesterday = getISTDate(-1);
      setFromDate(yesterday);
      setToDate(yesterday);
      setAllTime(false);
      setOrderId("");
      fetchReturns({ from_date: yesterday, to_date: yesterday });
    } else if (type === 'all') {
      setAllTime(true);
      setFromDate("");
      setToDate("");
      setOrderId("");
      fetchReturns({ all_time: true });
    }
  };

  useEffect(() => {
    if (!selectedPhoto) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") setSelectedPhoto(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedPhoto]);

  const handleReview = async (itemOrId, status) => {
    const id = typeof itemOrId === "object" ? itemOrId.id : itemOrId;
    const item = typeof itemOrId === "object" ? itemOrId : null;
    if (status === 'rejected') {
      submitReview(id, 'rejected', false, "", false, false, 0);
      return;
    }
    const maxReturnQty = parseFloat(item?.return_qty || item?.qty_gm || 0);
    // If approved, open modal
    setReviewModalData({
      id,
      status,
      productName: item?.Product?.name || "Product",
      unit: item?.Product?.unit || "gm",
      returnQty: maxReturnQty
    });
    setIsRescheduled(true);
    const tmrw = new Date();
    tmrw.setDate(tmrw.getDate() + 1);
    if (tmrw.getDay() === 0) {
      tmrw.setDate(tmrw.getDate() + 1);
    }
    setRescheduleDate(tmrw.toISOString().split('T')[0]);
    setIsWaste(false);
    setWasteQty(maxReturnQty > 0 ? String(maxReturnQty) : "0");
    setAddToStock(true);
  };

  const submitReview = async (id, status, rescheduled, reschedDate, waste, stock, customWasteQty = null) => {
    setMsg("");
    try {
      const payload = {
        status,
        is_rescheduled: rescheduled,
        reschedule_date: reschedDate,
        is_waste: waste,
        add_to_stock: stock
      };
      if (customWasteQty !== null && customWasteQty !== undefined && customWasteQty !== "") {
        payload.waste_qty = parseFloat(customWasteQty);
      }
      await api.patch(`/return-item/${id}/review`, payload);
      setMsg(`✅ Return request ${status} successfully.`);
      setReviewModalData(null);
      fetchReturns();
    } catch (err) {
      setMsg(`❌ ${err.response?.data?.message || "Action failed"}`);
    }
  };

  const getStatusBadge = (status) => {
    return {
      requested: <span className="bg-yellow-900/30 text-yellow-400 border border-yellow-800 text-xs px-2.5 py-1 rounded-full font-medium">Pending Review</span>,
      approved: <span className="bg-green-900/30 text-green-400 border border-green-800 text-xs px-2.5 py-1 rounded-full font-medium">Approved & Refunded</span>,
      rejected: <span className="bg-red-900/30 text-red-600 border border-red-800 text-xs px-2.5 py-1 rounded-full font-medium">Rejected</span>,
    }[status] || null;
  };

  if (loading) return <div className="flex items-center justify-center h-64 text-gray-600">Loading returns...</div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="page-header">Return Item Queue 📦</h1>
        <p className="page-sub">Review and process partial item return requests</p>
      </div>

      <div className="card p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="label">Order ID</label>
            <input type="text" className="input" placeholder="e.g. 102" value={orderId} onChange={e => setOrderId(e.target.value)} />
          </div>
          <div>
            <label className="label">From Date</label>
            <input type="date" className="input" value={fromDate} onChange={e => setFromDate(e.target.value)} disabled={allTime || orderId} />
          </div>
          <div>
            <label className="label">To Date</label>
            <input type="date" className="input" value={toDate} onChange={e => setToDate(e.target.value)} disabled={allTime || orderId} />
          </div>
          <div className="flex gap-2">
            <button
              className="btn-primary flex-1"
              onClick={() => {
                setAllTime(false);
                fetchReturns({
                  ...(orderId ? { order_id: orderId } : {}),
                  ...(fromDate ? { from_date: fromDate } : {}),
                  ...(toDate ? { to_date: toDate } : {}),
                });
              }}
            >
              Filter
            </button>
            <button
              className={`btn flex-1 ${allTime ? 'bg-fresh-500 text-white font-bold' : 'bg-gray-100 text-gray-700'}`}
              onClick={() => {
                if (allTime) {
                  handleQuickFilter('today');
                } else {
                  handleQuickFilter('all');
                }
              }}
            >
              {allTime ? "All Time: ON" : "All Time"}
            </button>
          </div>
        </div>

        {/* Quick Date Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
          <span className="text-xs font-semibold text-gray-400 mr-1">Quick Filter:</span>
          <button
            type="button"
            onClick={() => handleQuickFilter('today')}
            className={`px-3 py-1 text-xs font-semibold rounded-lg transition ${
              fromDate === getISTDate(0) && toDate === getISTDate(0) && !allTime
                ? "bg-green-600 text-white"
                : "bg-gray-100 hover:bg-gray-200 text-gray-700"
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => handleQuickFilter('yesterday')}
            className={`px-3 py-1 text-xs font-semibold rounded-lg transition ${
              fromDate === getISTDate(-1) && toDate === getISTDate(-1) && !allTime
                ? "bg-amber-600 text-white"
                : "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
            }`}
          >
            Yesterday (20 Nov)
          </button>
          <button
            type="button"
            onClick={() => handleQuickFilter('all')}
            className={`px-3 py-1 text-xs font-semibold rounded-lg transition ${
              allTime ? "bg-blue-600 text-white" : "bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200"
            }`}
          >
            All Pending Item Returns
          </button>
        </div>
      </div>

      {msg && (
        <div className={`rounded-xl px-4 py-3 text-sm ${msg.startsWith("✅") ? "bg-fresh-100/30 text-fresh-600 border border-fresh-700/50" : "bg-red-900/30 text-red-600 border border-red-700/50"}`}>
          {msg}
        </div>
      )}

      {/* Zoom Photo Modal */}
      {selectedPhoto && (
        <div
          onClick={() => setSelectedPhoto(null)}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative max-w-3xl max-h-[85vh] overflow-hidden rounded-2xl border border-gray-300 bg-gray-50 flex flex-col cursor-default"
          >
            <button
              onClick={() => setSelectedPhoto(null)}
              className="absolute top-4 right-4 bg-white/80 hover:bg-gray-100 text-gray-900 rounded-full w-10 h-10 flex items-center justify-center text-xl z-50 transition-all"
            >
              &times;
            </button>
            <img
              src={`${import.meta.env.VITE_API_URL}${selectedPhoto}`}
              alt="Return verification zoom"
              className="object-contain max-h-[75vh]"
            />
            <div className="p-4 bg-white text-center text-gray-600 text-sm border-t border-gray-850">
              Return Proof Verification Photo
            </div>
          </div>
        </div>
      )}

      {/* Returns List */}
      {returns.length === 0 ? (
        <div className="card text-center py-16 text-gray-500">
          <p className="text-5xl mb-4">🎉</p>
          <p className="text-lg font-medium text-gray-900">All caught up!</p>
          <p>No item return requests are in the queue.</p>
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left min-w-[700px]">
              <thead className="bg-gray-50/50 text-gray-600 border-b border-gray-100">
                <tr>
                  <th className="p-4 w-12 font-medium"></th>
                  <th className="p-4 font-semibold text-sm">Order ID</th>
                  <th className="p-4 font-semibold text-sm">Customer</th>
                  <th className="p-4 font-semibold text-sm text-right">Items Returned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-gray-700">
                {returns.map(group => {
                  const schedule = group.schedule || {};
                  const customer = schedule.Subscription?.User || schedule.WaterSubscription?.User || {};
                  const orderSource = schedule.Subscription
                    ? `Package: ${schedule.Subscription.Package?.name}`
                    : `Water Subscription`;
                  const formattedDate = schedule.actual_delivery_date
                    ? new Date(schedule.actual_delivery_date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
                    : "Unknown Date";
                  const scheduleId = schedule.id || Math.random();
                  const isExpanded = expandedId === scheduleId;

                  return (
                    <React.Fragment key={scheduleId}>
                      <tr className="hover:bg-gray-50/50 transition-colors cursor-pointer" onClick={() => toggleRow(scheduleId)}>
                        <td className="p-4 text-gray-400">
                          {isExpanded ? '▼' : '▶'}
                        </td>
                        <td className="p-4">
                          <div className="font-bold text-gray-900 text-base">Order #{schedule.id}</div>
                          <div className="text-xs text-gray-500 font-medium">Delivered: {formattedDate}</div>
                        </td>
                        <td className="p-4">
                          <div className="font-medium text-gray-900">{customer.name}</div>
                          <div className="text-xs text-gray-500">{customer.phone}</div>
                        </td>
                        <td className="p-4 text-right">
                          <span className="bg-red-50 text-red-600 px-3 py-1 rounded-full text-xs font-bold border border-red-100">
                            {group.items.length} items
                          </span>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-gray-50/30">
                          <td colSpan="4" className="p-0 border-l-2 border-red-500">
                            <div className="p-6">
                              <h4 className="text-sm font-bold text-gray-700 flex items-center mb-4">
                                <span className="bg-red-100 text-red-600 p-1.5 rounded-lg mr-2">📦</span>
                                Returned Items ({orderSource})
                              </h4>
                              <div className="overflow-x-auto rounded-lg border border-gray-100">
                                <table className="w-full text-sm mt-2 bg-white">
                                  <thead>
                                    <tr className="bg-gray-50/50 text-gray-600 text-xs border-b border-gray-100">
                                      <th className="text-left p-3 pl-4">Product</th>
                                      <th className="text-left p-3">Return Reason</th>
                                      <th className="text-left p-3">Proof Photo</th>
                                      <th className="text-left p-3">Status</th>
                                      <th className="text-right p-3 pr-4">Actions</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-gray-50">
                                    {group.items.map(r => (
                                      <tr key={r.id} className="hover:bg-gray-50 transition-colors text-gray-700">
                                        <td className="p-3 pl-4">
                                          <p className="text-gray-900 font-bold">{r.Product?.name}</p>
                                          <p className="text-gray-600 text-xs mt-0.5">
                                            Return: <span className="text-red-500 font-bold">{parseFloat(r.return_qty).toFixed(0)}{r.Product?.unit || 'g'}</span>
                                          </p>
                                          <p className="text-gray-500 text-[10px]">Delivered: {parseFloat(r.qty_gm).toFixed(0)}{r.Product?.unit || 'g'}</p>
                                          {r.next_schedule_date && (
                                            <p className="mt-1 text-xs text-fresh-600 font-medium">
                                              Next Delivery: {new Date(r.next_schedule_date).toLocaleDateString("en-IN", { day: 'numeric', month: 'short' })}
                                            </p>
                                          )}
                                        </td>
                                        <td className="p-3 text-gray-700 italic max-w-[200px] break-words text-xs">
                                          "{r.return_reason || "No reason specified"}"
                                        </td>
                                        <td className="p-3">
                                          {r.return_photo_url ? (
                                            <button
                                              onClick={() => setSelectedPhoto(r.return_photo_url)}
                                              className="group block relative w-16 h-12 rounded-lg overflow-hidden border border-gray-200 hover:border-fresh-500 transition-all bg-gray-100"
                                            >
                                              <img
                                                src={`${import.meta.env.VITE_API_URL}${r.return_photo_url}`}
                                                alt="Return confirmation proof"
                                                className="w-full h-full object-cover group-hover:scale-105 transition-all"
                                              />
                                              <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-[10px] text-white font-medium transition-all">
                                                Zoom
                                              </div>
                                            </button>
                                          ) : (
                                            <span className="text-gray-400 text-xs italic">No photo</span>
                                          )}
                                        </td>
                                        <td className="p-3">
                                          {getStatusBadge(r.return_status)}
                                          {r.returned_by && (
                                            <div className="mt-1.5 text-[9px] text-gray-400 font-bold uppercase tracking-wider">
                                              By: {r.returned_by.replace('_', ' ')}
                                            </div>
                                          )}
                                        </td>
                                        <td className="p-3 text-right pr-4">
                                          {r.return_status === "requested" ? (
                                            <div className="flex justify-end gap-2">
                                              <button
                                                onClick={() => handleReview(r, "approved")}
                                                className="bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 text-xs font-bold py-1.5 px-3 rounded-lg border border-green-200 transition-all"
                                              >
                                                Approve
                                              </button>
                                              <button
                                                onClick={() => handleReview(r, "rejected")}
                                                className="bg-red-50 text-red-700 hover:bg-red-100 hover:text-red-800 text-xs font-bold py-1.5 px-3 rounded-lg border border-red-200 transition-all"
                                              >
                                                Reject
                                              </button>
                                            </div>
                                          ) : (
                                            <span className="text-gray-400 text-xs italic">-</span>
                                          )}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Review Modal */}
      {reviewModalData && (() => {
        const totalRetQty = parseFloat(reviewModalData.returnQty || 0);
        const unitLabel = reviewModalData.unit || "gm";
        const parsedWaste = isWaste ? Math.min(totalRetQty, Math.max(0, parseFloat(wasteQty || 0))) : 0;
        const goodStockQty = Math.max(0, totalRetQty - parsedWaste);
        const isInvalidWaste = isWaste && (wasteQty === "" || isNaN(parseFloat(wasteQty)) || parseFloat(wasteQty) < 0 || parseFloat(wasteQty) > totalRetQty);

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl border border-gray-200">
              <h3 className="font-bold text-xl text-gray-900 mb-1">Accept Return</h3>
              <p className="text-sm text-gray-500 mb-4">Please configure how this return should be handled.</p>

              {totalRetQty > 0 && (
                <div className="mb-4 px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-700">{reviewModalData.productName}</span>
                  <span className="font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-md">
                    Returned Qty: {totalRetQty} {unitLabel}
                  </span>
                </div>
              )}

              <div className="space-y-4">
                <div className="flex gap-2 mb-4">
                  <button
                    type="button"
                    className={`flex-1 py-2 rounded-lg text-sm font-bold border transition-colors ${isRescheduled ? 'bg-fresh-50 border-fresh-500 text-fresh-700' : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'}`}
                    onClick={() => setIsRescheduled(true)}
                  >
                    Reschedule Delivery
                  </button>
                  <button
                    type="button"
                    className={`flex-1 py-2 rounded-lg text-sm font-bold border transition-colors ${!isRescheduled ? 'bg-red-50 border-red-500 text-red-700' : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'}`}
                    onClick={() => setIsRescheduled(false)}
                  >
                    Cancel Delivery
                  </button>
                </div>

                {isRescheduled ? (
                  <div className="space-y-4 animate-fade-in">
                    <div>
                      <label className="block text-sm font-semibold text-gray-800 mb-1">Select Reschedule Date</label>
                      <input
                        type="date"
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm focus:border-fresh-500 focus:ring-1 focus:ring-fresh-500"
                        value={rescheduleDate}
                        onChange={(e) => setRescheduleDate(e.target.value)}
                      />
                    </div>
                    <div className="border border-gray-200 rounded-xl p-3 space-y-3 hover:bg-gray-50/50 transition-colors">
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isWaste}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setIsWaste(checked);
                            if (checked && (wasteQty === "" || parseFloat(wasteQty) === 0)) {
                              setWasteQty(String(totalRetQty));
                            }
                          }}
                          className="mt-1 w-4 h-4 text-red-600 rounded focus:ring-red-500 border-gray-300"
                        />
                        <div>
                          <span className="block font-semibold text-gray-800 text-sm">Is this returned product considered WASTE?</span>
                          <span className="block text-xs text-gray-500 mt-1">If checked, enter waste quantity below. Only waste qty is excluded from stock; remaining good qty is restored to stock.</span>
                        </div>
                      </label>

                      {isWaste && (
                        <div className="pt-2 border-t border-gray-200 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-xs font-bold text-gray-700">
                              Waste Quantity ({unitLabel}) <span className="text-gray-400 font-normal">(Max: {totalRetQty})</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => setWasteQty(String(totalRetQty))}
                              className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                            >
                              Full Qty ({totalRetQty}{unitLabel})
                            </button>
                          </div>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max={totalRetQty}
                            value={wasteQty}
                            onChange={(e) => setWasteQty(e.target.value)}
                            placeholder={`Enter waste qty (0 - ${totalRetQty})`}
                            className={`w-full border rounded-xl p-2 text-sm font-semibold focus:outline-none focus:ring-1 ${isInvalidWaste ? 'border-red-500 focus:ring-red-500 bg-red-50/30' : 'border-gray-300 focus:border-fresh-500 focus:ring-fresh-500 bg-white'}`}
                          />
                          {isInvalidWaste ? (
                            <p className="text-[11px] text-red-600 font-medium">
                              Please enter a valid waste quantity between 0 and {totalRetQty} {unitLabel}.
                            </p>
                          ) : (
                            <div className="flex items-center justify-between text-[11px] bg-white border border-gray-200 rounded-lg px-2.5 py-1.5">
                              <span className="text-red-700 font-semibold">🗑️ Waste: {parsedWaste} {unitLabel}</span>
                              <span className="text-emerald-700 font-semibold">📦 Back to Stock: {goodStockQty} {unitLabel}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 animate-fade-in">
                    <label className="flex items-start gap-3 p-3 border border-gray-200 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors">
                      <input
                        type="checkbox"
                        checked={addToStock}
                        onChange={(e) => setAddToStock(e.target.checked)}
                        className="mt-1 w-4 h-4 text-fresh-600 rounded focus:ring-fresh-500 border-gray-300"
                      />
                      <div>
                        <span className="block font-semibold text-gray-800 text-sm">Add item back to stock?</span>
                        <span className="block text-xs text-gray-500 mt-1">If unchecked, the whole returned quantity will be marked as Waste.</span>
                      </div>
                    </label>

                    {addToStock && (
                      <div className="border border-gray-200 rounded-xl p-3 space-y-3 hover:bg-gray-50/50 transition-colors">
                        <label className="flex items-start gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isWaste}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setIsWaste(checked);
                              if (checked && (wasteQty === "" || parseFloat(wasteQty) === 0)) {
                                setWasteQty(String(totalRetQty));
                              }
                            }}
                            className="mt-1 w-4 h-4 text-red-600 rounded focus:ring-red-500 border-gray-300"
                          />
                          <div>
                            <span className="block font-semibold text-gray-800 text-sm">Any quantity considered WASTE?</span>
                            <span className="block text-xs text-gray-500 mt-1">Check if part of the returned quantity is spoiled/bad.</span>
                          </div>
                        </label>

                        {isWaste && (
                          <div className="pt-2 border-t border-gray-200 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-xs font-bold text-gray-700">
                                Waste Quantity ({unitLabel}) <span className="text-gray-400 font-normal">(Max: {totalRetQty})</span>
                              </label>
                            </div>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              max={totalRetQty}
                              value={wasteQty}
                              onChange={(e) => setWasteQty(e.target.value)}
                              placeholder={`Enter waste qty (0 - ${totalRetQty})`}
                              className={`w-full border rounded-xl p-2 text-sm font-semibold focus:outline-none focus:ring-1 ${isInvalidWaste ? 'border-red-500 focus:ring-red-500 bg-red-50/30' : 'border-gray-300 focus:border-fresh-500 focus:ring-fresh-500 bg-white'}`}
                            />
                            {isInvalidWaste ? (
                              <p className="text-[11px] text-red-600 font-medium">
                                Please enter a valid waste quantity between 0 and {totalRetQty} {unitLabel}.
                              </p>
                            ) : (
                              <div className="flex items-center justify-between text-[11px] bg-white border border-gray-200 rounded-lg px-2.5 py-1.5">
                                <span className="text-red-700 font-semibold">🗑️ Waste: {parsedWaste} {unitLabel}</span>
                                <span className="text-emerald-700 font-semibold">📦 Back to Stock: {goodStockQty} {unitLabel}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 mt-8 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setReviewModalData(null)}
                  className="px-4 py-2 text-sm font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={(isRescheduled && isInvalidWaste) || (!isRescheduled && addToStock && isInvalidWaste)}
                  onClick={() => {
                    const effectiveWasteQty = isRescheduled
                      ? (isWaste ? parsedWaste : 0)
                      : (!addToStock ? totalRetQty : (isWaste ? parsedWaste : 0));
                    submitReview(
                      reviewModalData.id,
                      reviewModalData.status,
                      isRescheduled,
                      rescheduleDate,
                      effectiveWasteQty > 0,
                      addToStock,
                      effectiveWasteQty
                    );
                  }}
                  className="px-4 py-2 text-sm font-semibold text-white bg-fresh-600 hover:bg-fresh-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-sm transition-all active:scale-95"
                >
                  Confirm & Accept
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
