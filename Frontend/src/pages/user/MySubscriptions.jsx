import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../../api/axios";
import { getDeliveryTypeMeta } from "../../utils/deliveryType";

export default function MySubscriptions() {
  const navigate = useNavigate();
  const [subs, setSubs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [expandedId, setExpandedId] = useState(null);

  // Renew Modal state
  const [renewingSub, setRenewingSub] = useState(null);
  const [renewLoading, setRenewLoading] = useState(false);
  const [renewMsg, setRenewMsg] = useState("");
  const [renewPaymentMethod, setRenewPaymentMethod] = useState("wallet");
  const [renewStartDate, setRenewStartDate] = useState("");

  // Pause Configuration Modal state
  const [pausingSub, setPausingSub] = useState(null);
  const [pauseType, setPauseType] = useState("monthly");
  const [pauseFromDate, setPauseFromDate] = useState("");
  const [pauseToDate, setPauseToDate] = useState("");
  const [pauseScope, setPauseScope] = useState("single");
  const [pausingMsg, setPausingMsg] = useState("");
  const [pausingLoader, setPausingLoader] = useState(false);

  // Seasonal edit state
  const [editingSub, setEditingSub] = useState(null);
  const [seasonalPool, setSeasonalPool] = useState([]);
  const [maxSelectCount, setMaxSelectCount] = useState(0);
  const [selectedItems, setSelectedItems] = useState({});
  const [savingSeasonal, setSavingSeasonal] = useState(false);
  const [seasonalMsg, setSeasonalMsg] = useState("");
  const [seasonalBudget, setSeasonalBudget] = useState(0);
  const [fixedItems, setFixedItems] = useState([]); // [{ product_id, qty_gm, Product }]
  const [perServiceAmount, setPerServiceAmount] = useState(0);
  const [walletBalance, setWalletBalance] = useState(0);

  // Resume state
  const [resumingSub, setResumingSub] = useState(null);
  const [resumeDates, setResumeDates] = useState([]);
  const [selectedResumeDate, setSelectedResumeDate] = useState("");
  const [confirmingResume, setConfirmingResume] = useState(false);
  const [resumeMsg, setResumeMsg] = useState("");

  // Start Date Confirm state
  const [confirmingStartSub, setConfirmingStartSub] = useState(null);
  const [startDateVal, setStartDateVal] = useState("");
  const [confirmStartMsg, setConfirmStartMsg] = useState("");

  // Per-schedule seasonal selection states
  const [scheduleSub, setScheduleSub] = useState(null);
  const [upcomingSchedules, setUpcomingSchedules] = useState([]);
  const [schedulesPool, setSchedulesPool] = useState([]);
  const [schedulesFixedItems, setSchedulesFixedItems] = useState([]); // default fixed items
  const [editingScheduleFixedItems, setEditingScheduleFixedItems] = useState({}); // custom fixed items per schedule { product_id: qty_gm }
  const [schedulesMaxCount, setSchedulesMaxCount] = useState(0);
  const [schedulesBudget, setSchedulesBudget] = useState(0);
  const [schedulesPerServiceAmount, setSchedulesPerServiceAmount] = useState(0);
  const [schedulesFixedCost, setSchedulesFixedCost] = useState(0);
  const [selectedScheduleItems, setSelectedScheduleItems] = useState({}); // { product_id: qty_gm }
  const [activeScheduleId, setActiveScheduleId] = useState(null);
  const [savingScheduleSelection, setSavingScheduleSelection] = useState(false);
  const [scheduleSelectionMsg, setScheduleSelectionMsg] = useState("");
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  const fetchSubs = () => {
    setLoading(true);
    api.get("/my-subscriptions")
      .then(r => setSubs(r.data.subscriptions || []))
      .finally(() => setLoading(false));
  };

  const fetchWallet = () => {
    api.get("/auth/me").then(res => {
      if (res.data?.user?.wallet_balance !== undefined) {
        setWalletBalance(parseFloat(res.data.user.wallet_balance || 0));
      }
    }).catch(() => {});
  };

  useEffect(() => {
    fetchSubs();
    fetchWallet();
  }, []);

  const getRenewAmount = (sub) => {
    if (!sub || !sub.Package) return 0;
    const isYearly = sub.type === "yearly";
    const renewalCount = (sub.renewal_count || 1) + 1;
    let basePrice = parseFloat(sub.Package.price || 0);
    if (renewalCount >= 3 && sub.locked_price) {
      basePrice = parseFloat(sub.locked_price);
    }
    return isYearly ? (basePrice * 12 * 0.75) : basePrice;
  };

  const openRenewModal = (sub) => {
    setRenewingSub(sub);
    setRenewMsg("");
    setRenewPaymentMethod("wallet");
    setRenewStartDate(getMinStartDate());
    fetchWallet();
  };

  const handleExecuteRenewal = async () => {
    if (!renewingSub) return;
    setRenewLoading(true);
    setRenewMsg("");
    try {
      if (renewPaymentMethod === "wallet") {
        const res = await api.post("/subscriptions/renew", {
          subscription_id: renewingSub.id,
          payment_method: "wallet",
          start_date: renewStartDate || undefined
        });
        setMsg(`✅ ${res.data.message || "Package safaltapoorvak renew ho gaya hai!"}`);
        setRenewingSub(null);
        fetchSubs();
        fetchWallet();
      } else if (renewPaymentMethod === "phonepe") {
        const res = await api.post("/payment/phonepe/initiate", {
          type: "package",
          package_id: renewingSub.package_id,
          billing_type: renewingSub.type || "monthly",
          address_id: renewingSub.address_id,
          delivery_time_slot: renewingSub.delivery_time_slot || undefined
        });
        if (res.data?.redirectUrl) {
          window.location.href = res.data.redirectUrl;
        } else {
          setRenewMsg("❌ Online payment gateway URL nahi mil saki.");
        }
      }
    } catch (err) {
      setRenewMsg(`❌ ${err.response?.data?.message || err.message || "Renewal fail ho gaya"}`);
    } finally {
      setRenewLoading(false);
    }
  };

  const getMinStartDate = () => {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    });
    const parts = formatter.formatToParts(now);
    const getPart = (type) => parts.find(p => p.type === type)?.value;
    const year = parseInt(getPart("year"), 10);
    const month = parseInt(getPart("month"), 10);
    const day = parseInt(getPart("day"), 10);
    const hour = parseInt(getPart("hour"), 10);

    const daysToAdd = hour < 20 ? 1 : 2;
    const target = new Date(Date.UTC(year, month - 1, day + daysToAdd));
    return target.toISOString().split("T")[0];
  };

  const calculatePauseDays = (from, to) => {
    if (!from || !to) return 0;
    const d1 = new Date(from);
    const d2 = new Date(to);
    const diffTime = d2 - d1;
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
    return diffDays > 0 ? diffDays : 0;
  };

  const getResumeDateFromToDate = (to) => {
    if (!to) return "";
    const parts = to.split('-').map(Number);
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 1));
    return d.toISOString().split('T')[0];
  };

  const openPauseModal = (sub) => {
    const minStart = getMinStartDate();
    setPausingSub(sub);
    setPauseType("monthly");
    setPauseFromDate(minStart);
    const parts = minStart.split('-').map(Number);
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 4));
    setPauseToDate(d.toISOString().split('T')[0]);
    setPauseScope("single");
    setPausingMsg("");
  };

  const handleConfirmStartDate = async () => {
    if (!startDateVal) {
      setConfirmStartMsg("❌ Please select a date");
      return;
    }
    try {
      await api.post("/confirm-start-date", {
        subscription_id: confirmingStartSub.id,
        start_date: startDateVal
      });
      setMsg("✅ Start date confirmed successfully!");
      setConfirmingStartSub(null);
      fetchSubs();
    } catch (err) {
      setConfirmStartMsg(`❌ ${err.response?.data?.message || "Failed to confirm start date"}`);
    }
  };

  const handleConfirmPause = async () => {
    if (!pauseFromDate || !pauseToDate) {
      setPausingMsg("❌ Please select both From Date and To Date");
      return;
    }
    const days = calculatePauseDays(pauseFromDate, pauseToDate);
    if (days <= 0) {
      setPausingMsg("❌ To Date must be on or after From Date");
      return;
    }
    const maxDays = pauseType === "monthly" ? 15 : 45;
    if (days > maxDays) {
      setPausingMsg(`❌ Maximum pause duration for ${pauseType} plan is ${maxDays} days. Selected: ${days} days.`);
      return;
    }

    setPausingLoader(true);
    setPausingMsg("");
    try {
      const res = await api.patch(`/subscriptions/${pausingSub.id}/pause`, {
        from_date: pauseFromDate,
        to_date: pauseToDate,
        pause_type: pauseType,
        pause_scope: pauseScope
      });
      setMsg(`✅ ${res.data.message || "Package(s) paused successfully"}`);
      setPausingSub(null);
      fetchSubs();
    } catch (err) {
      setPausingMsg(`❌ ${err.response?.data?.message || "Failed to pause subscription"}`);
    } finally {
      setPausingLoader(false);
    }
  };

  const startResumeFlow = async (sub) => {
    setResumingSub(sub);
    const minDate = getMinStartDate();
    setSelectedResumeDate(minDate);
    setResumeMsg("");
    setResumeDates([]);
    try {
      const datesRes = await api.get(`/available-dates?package_id=${sub.package_id}`);
      const validDates = (datesRes.data.available_dates || []).filter(d => d >= minDate);
      setResumeDates(validDates);
      if (validDates.length > 0 && !validDates.includes(minDate)) {
        setSelectedResumeDate(validDates[0]);
      }
    } catch (err) {
      setResumeMsg(`❌ Failed to load suggested dates: ${err.response?.data?.message}`);
    }
  };

  const handleConfirmResume = async () => {
    if (!selectedResumeDate) {
      setResumeMsg("❌ Please select a restart date");
      return;
    }
    setConfirmingResume(true);
    setResumeMsg("");
    try {
      await api.patch(`/subscriptions/${resumingSub.id}/restart`, { restart_date: selectedResumeDate });
      setMsg("✅ Subscription resumed successfully!");
      setResumingSub(null);
      fetchSubs();
    } catch (err) {
      setResumeMsg(`❌ ${err.response?.data?.message || "Failed to resume subscription"}`);
    } finally {
      setConfirmingResume(false);
    }
  };

  const handleCancel = async (id) => {
    if (!confirm("Are you sure you want to cancel this subscription?")) return;
    setMsg("");
    try {
      await api.patch(`/subscriptions/${id}/cancel`);
      setMsg("✅ Subscription cancelled");
      fetchSubs();
    } catch (err) { setMsg(`❌ ${err.response?.data?.message}`); }
  };

  // Load seasonal editing for a subscription
  const openSeasonalEdit = async (sub) => {
    setSeasonalMsg("");
    try {
      const res = await api.get(`/seasonal-options/${sub.id}`);
      setSeasonalPool(res.data.seasonal_pool || []);
      setMaxSelectCount(res.data.max_select_count || 0);
      setSeasonalBudget(res.data.seasonal_budget || 0);
      setPerServiceAmount(res.data.per_service_amount || 0);
      setWalletBalance(res.data.wallet_balance || 0);
      setFixedItems(res.data.fixed_items || []);

      // Pre-fill existing seasonal items
      const existing = {};
      sub.Items?.filter(i => i.is_seasonal).forEach(i => {
        existing[i.product_id] = i.qty_gm;
      });
      setSelectedItems(existing);
      setEditingSub(sub);
    } catch (err) { setMsg(`❌ ${err.response?.data?.message}`); }
  };

  const handleSaveSeasonal = async () => {
    if (isOverBudget) {
      alert("Budget exceeded! Please reduce product quantities.");
      return;
    }
    setSavingSeasonal(true);
    setSeasonalMsg("");
    const items = Object.entries(selectedItems)
      .filter(([, qty]) => parseFloat(qty) > 0)
      .map(([product_id, qty_gm]) => ({ product_id: parseInt(product_id), qty_gm: parseFloat(qty_gm) }));

    const fixed = fixedItems.map(fi => ({
      product_id: fi.product_id,
      qty_gm: isNaN(parseFloat(fi.qty_gm)) ? 0 : parseFloat(fi.qty_gm)
    }));

    try {
      await api.patch("/update-seasonal", {
        subscription_id: editingSub.id,
        items,
        fixed_items: fixed
      });
      setSeasonalMsg("✅ Plan customized successfully!");
      setEditingSub(null);
      fetchSubs();
    } catch (err) { setSeasonalMsg(`❌ ${err.response?.data?.message}`); }
    finally { setSavingSeasonal(false); }
  };

  const openScheduleSelection = async (sub) => {
    setScheduleSub(sub);
    setLoadingSchedules(true);
    setScheduleSelectionMsg("");
    setActiveScheduleId(null);
    setSelectedScheduleItems({});
    setEditingScheduleFixedItems({});
    try {
      const res = await api.get(`/subscriptions/${sub.id}/upcoming-selections`);
      setUpcomingSchedules(res.data.schedules || []);
      setSchedulesPool(res.data.seasonal_pool || []);
      setSchedulesFixedItems(res.data.fixed_items || []);
      setSchedulesMaxCount(res.data.max_select_count || 0);
      setSchedulesBudget(res.data.seasonal_budget || 0);
      setSchedulesPerServiceAmount(res.data.per_service_amount || 0);
      setWalletBalance(res.data.wallet_balance || 0);
      setSchedulesFixedCost(res.data.fixed_cost_per_service || 0);
    } catch (err) {
      setMsg(`❌ Failed to load upcoming schedules: ${err.response?.data?.message || err.message}`);
      setScheduleSub(null);
    } finally {
      setLoadingSchedules(false);
    }
  };

  const startEditSchedule = (schedule) => {
    setActiveScheduleId(schedule.id);
    setScheduleSelectionMsg("");
    const fixedIds = schedulesFixedItems.map(f => f.product_id);

    const customFixed = {};
    schedulesFixedItems.forEach(f => {
      const found = schedule.selections.find(sel => sel.product_id === f.product_id);
      customFixed[f.product_id] = found ? parseFloat(found.qty_gm) : parseFloat(f.qty_gm);
    });
    setEditingScheduleFixedItems(customFixed);

    const customSeasonal = {};
    schedule.selections.forEach(sel => {
      if (!fixedIds.includes(sel.product_id)) {
        customSeasonal[sel.product_id] = parseFloat(sel.qty_gm);
      }
    });
    setSelectedScheduleItems(customSeasonal);
  };

  const handleSaveScheduleSelection = async (scheduleId) => {
    if (isActiveOverBudget) {
      alert("Budget exceeded! Please reduce product quantities.");
      return;
    }
    setSavingScheduleSelection(true);
    setScheduleSelectionMsg("");
    const items = Object.entries(selectedScheduleItems)
      .filter(([, qty]) => parseFloat(qty) > 0)
      .map(([product_id, qty_gm]) => ({ product_id: parseInt(product_id), qty_gm: parseFloat(qty_gm) }));

    const fixedItemsList = Object.entries(editingScheduleFixedItems)
      .map(([product_id, qty_gm]) => ({ product_id: parseInt(product_id), qty_gm: parseFloat(qty_gm) }));

    const invalidFixed = fixedItemsList.find(fi => isNaN(fi.qty_gm) || fi.qty_gm < 0);
    if (invalidFixed) {
      setScheduleSelectionMsg("❌ Fixed item quantity cannot be negative");
      setSavingScheduleSelection(false);
      return;
    }

    try {
      const res = await api.post(`/subscriptions/${scheduleSub.id}/schedule-seasonal`, {
        schedule_id: scheduleId,
        items,
        fixed_items: fixedItemsList
      });
      setScheduleSelectionMsg("✅ Selections saved for this date!");
      setActiveScheduleId(null);

      // Refresh selections
      const updatedRes = await api.get(`/subscriptions/${scheduleSub.id}/upcoming-selections`);
      setUpcomingSchedules(updatedRes.data.schedules || []);
    } catch (err) {
      setScheduleSelectionMsg(`❌ ${err.response?.data?.message || "Failed to save picks"}`);
    } finally {
      setSavingScheduleSelection(false);
    }
  };

  const activeFixedCost = Object.entries(editingScheduleFixedItems).reduce((sum, [pid, qty]) => {
    const fi = schedulesFixedItems.find(item => item.product_id === parseInt(pid));
    if (fi) {
      const price = fi.purchase_price_per_gm != null ? parseFloat(fi.purchase_price_per_gm) : parseFloat(fi.Product?.purchase_price_per_gm || 0);
      return sum + (parseFloat(qty || 0) * price);
    }
    return sum;
  }, 0);

  const activeSeasonalCost = Object.entries(selectedScheduleItems).reduce((sum, [pid, qty]) => {
    const sp = schedulesPool.find(item => item.product_id === parseInt(pid));
    if (sp) {
      const price = sp.purchase_price_per_gm != null ? parseFloat(sp.purchase_price_per_gm) : parseFloat(sp.Product?.purchase_price_per_gm || 0);
      return sum + (parseFloat(qty || 0) * price);
    }
    return sum;
  }, 0);

  const activeTotalCost = activeFixedCost + activeSeasonalCost;
  const activeActualLimit = Math.min(schedulesPerServiceAmount, walletBalance);
  const activeRemainingBudget = Math.max(0, (activeActualLimit + 0.04) - activeTotalCost);
  const isActiveOverBudget = (activeTotalCost - activeActualLimit) > 0.05;
  const activeSelectedCount = Object.values(selectedScheduleItems).filter(v => parseFloat(v) > 0).length;
  const activeRemovedFixedCount = Object.values(editingScheduleFixedItems).filter(qty => parseFloat(qty || 0) === 0).length;
  const effectiveSchedulesMaxCount = schedulesMaxCount + activeRemovedFixedCount;

  const selectedCount = Object.values(selectedItems).filter(v => parseFloat(v) > 0).length;
  const removedFixedCount = fixedItems.filter(fi => parseFloat(fi.qty_gm || 0) === 0).length;
  const effectiveMaxSelectCount = maxSelectCount + removedFixedCount;

  const fixedCost = fixedItems.reduce((sum, item) => {
    const qty = parseFloat(item.qty_gm || 0);
    const price = item.purchase_price_per_gm != null ? parseFloat(item.purchase_price_per_gm) : parseFloat(item.Product?.purchase_price_per_gm || 0);
    return sum + (qty * price);
  }, 0);

  const seasonalCost = Object.entries(selectedItems).reduce((sum, [pid, qty]) => {
    const sp = seasonalPool.find(item => item.product_id === parseInt(pid));
    if (sp) {
      const price = sp.purchase_price_per_gm != null ? parseFloat(sp.purchase_price_per_gm) : parseFloat(sp.Product?.purchase_price_per_gm || 0);
      return sum + (parseFloat(qty || 0) * price);
    }
    return sum;
  }, 0);

  const totalCost = fixedCost + seasonalCost;
  const actualLimit = Math.min(perServiceAmount, walletBalance);
  const remainingBudget = Math.max(0, (actualLimit + 0.04) - totalCost);
  const isOverBudget = (totalCost - actualLimit) > 0.05;

  const updateFixedQty = (productId, value) => {
    setFixedItems(fixedItems.map(fi => {
      if (fi.product_id === productId) {
        return { ...fi, qty_gm: value };
      }
      return fi;
    }));
  };

  const updateScheduleFixedQty = (productId, value) => {
    setEditingScheduleFixedItems(prev => ({
      ...prev,
      [productId]: value
    }));
  };

  const statusBadge = (s) => {
    const map = { active: "badge-green", paused: "badge-yellow", cancelled: "badge-red", completed: "badge-blue" };
    return <span className={`${map[s] || "badge-gray"} badge`}>{s}</span>;
  };

  if (loading) return <div className="flex items-center justify-center h-64 text-gray-600">Loading subscriptions...</div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-header">My Subscriptions 🔄</h1>
          <p className="page-sub">Manage your active and past subscriptions</p>
        </div>
        <Link to="/packages" className="btn-primary text-sm py-2 px-4">+ New Subscription</Link>
      </div>

      {msg && (
        <div className={`rounded-xl px-4 py-3 text-sm ${msg.startsWith("✅") ? "bg-fresh-100/30 text-fresh-600 border border-fresh-700/50" : "bg-red-900/30 text-red-600 border border-red-700/50"}`}>
          {msg}
        </div>
      )}

      {/* Seasonal Edit Modal */}
      {editingSub && (
        <div className="fixed inset-0 bg-gray-900/10 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-300 rounded-2xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto animate-slide-up space-y-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-bold text-gray-900 text-lg">Customize Plan Items</h3>
              <button onClick={() => setEditingSub(null)} className="text-gray-600 hover:text-gray-900 text-2xl leading-none">&times;</button>
            </div>
            <p className="text-gray-600 text-xs">
              Modify the quantities of fixed products or adjust your seasonal item selections within your budget.
            </p>

            {/* Live Budget Tracking Box */}
            {isOverBudget && (
              <div className="p-4 border rounded-xl text-sm border-red-500/50 bg-red-950/20 text-red-200">
                <p className="text-xs text-red-600 font-medium mt-1">
                  ⚠️ Limit exceeded. Allowed budget is ₹{Math.min(perServiceAmount, walletBalance).toFixed(2)}. Please reduce product quantities.
                </p>
              </div>
            )}

            {seasonalMsg && (
              <div className={`rounded-xl px-4 py-3 text-sm ${seasonalMsg.startsWith("✅") ? "bg-fresh-100/30 text-fresh-600 border border-fresh-700/50" : "bg-red-900/30 text-red-600 border border-red-700/50"}`}>
                {seasonalMsg}
              </div>
            )}

            {/* 1. Customize Fixed Items */}
            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-gray-600 uppercase tracking-wider">1. Fixed Items</h4>
              <div className="space-y-2">
                {fixedItems.map(fi => {
                  const qty = fi.qty_gm;
                  const itemCost = parseFloat(qty || 0) * parseFloat(fi.Product?.purchase_price_per_gm || 0);

                  return (
                    <div key={fi.product_id} className="rounded-xl p-3 border border-gray-200 bg-gray-850/20">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-gray-900 text-sm">{fi.Product?.name}</p>
                          <p className="text-[10px] text-gray-500 capitalize">
                            Fixed Item
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={qty}
                              onChange={e => updateFixedQty(fi.product_id, e.target.value)}
                              className="input w-24 py-1 text-sm text-center"
                              required
                            />
                            <span className="text-gray-500 text-xs">{fi.Product?.unit || "gm"}</span>
                          </div>
                          {(() => {
                            const pricePerGm = fi.purchase_price_per_gm != null ? parseFloat(fi.purchase_price_per_gm) : parseFloat(fi.Product?.purchase_price_per_gm || 0);
                            const maxAddable = remainingBudget > 0 && pricePerGm ? Math.floor(remainingBudget / pricePerGm) : 0;
                            return maxAddable >= 1 ? (
                              <button
                                type="button"
                                onClick={() => updateFixedQty(fi.product_id, parseFloat(qty || 0) + maxAddable)}
                                className="text-[10px] text-fresh-600 hover:text-fresh-700 bg-fresh-950/40 border border-fresh-800/30 px-2 py-0.5 rounded-lg cursor-pointer transition-all"
                              >
                                💡 {maxAddable}g add kar sakte ho
                              </button>
                            ) : null;
                          })()}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 2. Pick Seasonal Items */}
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <h4 className="text-xs font-semibold text-gray-600 uppercase tracking-wider">2. Seasonal Items</h4>
                <span className="text-gray-600 text-xs">Selected: {selectedCount} / {effectiveMaxSelectCount}</span>
              </div>
              <div className="space-y-2">
                {seasonalPool.map(sp => {
                  const pid = sp.product_id;
                  const isSelected = parseFloat(selectedItems[pid] || 0) > 0;
                  const qty = selectedItems[pid] || "";
                  const itemCost = isSelected ? parseFloat(qty || 0) * parseFloat(sp.Product?.purchase_price_per_gm || 0) : 0;

                  return (
                    <div key={sp.id} className={`rounded-xl p-3 border transition-all ${isSelected ? "border-fresh-600/50 bg-fresh-100/20" : "border-gray-300 bg-gray-100/30"}`}>
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          id={`edit-chk-${pid}`}
                          checked={isSelected}
                          onChange={e => {
                            if (!e.target.checked) {
                              const updated = { ...selectedItems }; delete updated[pid]; setSelectedItems(updated);
                            } else {
                              if (selectedCount >= effectiveMaxSelectCount) { setSeasonalMsg(`❌ Max ${effectiveMaxSelectCount} items allowed`); return; }
                              setSeasonalMsg("");
                              setSelectedItems({ ...selectedItems, [pid]: 100 });
                            }
                          }}
                          className="w-4 h-4 accent-green-500"
                        />
                        <label htmlFor={`edit-chk-${pid}`} className="flex-1 cursor-pointer">
                          <p className="font-medium text-gray-900 text-sm">{sp.Product?.name}</p>
                          <p className="text-xs text-gray-500 capitalize">
                            {sp.Product?.category}
                          </p>
                        </label>
                        {isSelected && (
                          <div className="flex flex-col items-end gap-1">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number" min="1" max="5000" step="1"
                                value={qty}
                                onChange={e => setSelectedItems({ ...selectedItems, [pid]: e.target.value })}
                                className="input w-24 py-1 text-sm text-center"
                                required
                              />
                              <span className="text-gray-500 text-xs">{sp.Product?.unit}</span>
                            </div>
                            {(() => {
                              const pricePerGm = sp.purchase_price_per_gm != null ? parseFloat(sp.purchase_price_per_gm) : parseFloat(sp.Product?.purchase_price_per_gm || 0);
                              const maxAddable = remainingBudget > 0 && pricePerGm ? Math.floor(remainingBudget / pricePerGm) : 0;
                              return maxAddable >= 1 ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedItems({ ...selectedItems, [pid]: parseFloat(qty || 0) + maxAddable })}
                                  className="text-[10px] text-fresh-600 hover:text-fresh-700 bg-fresh-950/40 border border-fresh-800/30 px-2 py-0.5 rounded-lg cursor-pointer transition-all"
                                >
                                  💡 {maxAddable}g add kar sakte ho
                                </button>
                              ) : null;
                            })()}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {seasonalPool.length === 0 && <p className="text-center text-gray-500 py-4">No seasonal options for this package.</p>}
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button onClick={handleSaveSeasonal} disabled={savingSeasonal} className="btn-primary flex-1">
                {savingSeasonal ? "Saving..." : "✅ Save Changes"}
              </button>
              <button onClick={() => setEditingSub(null)} className="btn-secondary">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Pause Configuration Modal */}
      {pausingSub && (
        <div className="fixed inset-0 bg-gray-900/10 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-300 rounded-2xl p-6 w-full max-w-md animate-slide-up space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900 text-lg font-gradient">Pause Subscription ⏸</h3>
              <button onClick={() => setPausingSub(null)} className="text-gray-600 hover:text-gray-900 text-2xl leading-none">&times;</button>
            </div>

            {pausingMsg && (
              <div className="rounded-xl px-4 py-3 text-sm bg-red-900/30 text-red-600 border border-red-700/50">
                {pausingMsg}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="label">Pause Plan Type</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPauseType("monthly");
                      if (pauseFromDate) {
                        const parts = pauseFromDate.split('-').map(Number);
                        const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 4));
                        setPauseToDate(d.toISOString().split('T')[0]);
                      }
                    }}
                    className={`py-2 px-3 text-xs font-semibold rounded-xl border transition-all ${pauseType === "monthly" ? "border-fresh-500 bg-fresh-50 border-fresh-200 text-fresh-600" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}
                  >
                    📅 Monthly Pause
                    <span className="block text-[10px] text-gray-500 font-normal mt-0.5">Max 15 days total</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPauseType("yearly");
                      if (pauseFromDate) {
                        const parts = pauseFromDate.split('-').map(Number);
                        const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 9));
                        setPauseToDate(d.toISOString().split('T')[0]);
                      }
                    }}
                    className={`py-2 px-3 text-xs font-semibold rounded-xl border transition-all ${pauseType === "yearly" ? "border-fresh-500 bg-fresh-50 border-fresh-200 text-fresh-600" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}
                  >
                    🏆 Yearly Pause
                    <span className="block text-[10px] text-gray-500 font-normal mt-0.5">Max 45 days (once a year)</span>
                  </button>
                </div>
              </div>

              {/* Date Pickers: From Date & To Date */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">From Date</label>
                  <input
                    type="date"
                    min={getMinStartDate()}
                    className="input text-sm"
                    value={pauseFromDate}
                    onChange={e => {
                      const newFrom = e.target.value;
                      setPauseFromDate(newFrom);
                      if (pauseToDate && newFrom > pauseToDate) {
                        setPauseToDate(newFrom);
                      }
                    }}
                    required
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    Earliest cutoff: {getMinStartDate()}
                  </p>
                </div>
                <div>
                  <label className="label">To Date</label>
                  <input
                    type="date"
                    min={pauseFromDate || getMinStartDate()}
                    className="input text-sm"
                    value={pauseToDate}
                    onChange={e => setPauseToDate(e.target.value)}
                    required
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    End of pause period
                  </p>
                </div>
              </div>

              {/* Dynamic Calculation Summary */}
              {(() => {
                const totalDays = calculatePauseDays(pauseFromDate, pauseToDate);
                const maxDays = pauseType === "monthly" ? 15 : 45;
                const isOverLimit = totalDays > maxDays;
                const resumeDate = getResumeDateFromToDate(pauseToDate);

                return (
                  <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${isOverLimit ? 'bg-red-50 border-red-200 text-red-700' : 'bg-fresh-50/50 border-fresh-200 text-gray-700'}`}>
                    <div className="flex justify-between items-center">
                      <span className="font-medium">Total Pause Days:</span>
                      <span className={`font-bold ${isOverLimit ? 'text-red-600' : 'text-fresh-700'}`}>
                        {totalDays} day{totalDays !== 1 ? 's' : ''} (Max: {maxDays} days)
                      </span>
                    </div>
                    {resumeDate && (
                      <div className="flex justify-between items-center text-gray-600">
                        <span>Deliveries Resume On:</span>
                        <span className="font-semibold text-gray-900">{resumeDate}</span>
                      </div>
                    )}
                    <p className="text-[10px] text-gray-500 pt-1 border-t border-gray-200">
                      🚚 Unfulfilled servings during this pause window will be automatically shifted forward starting on {resumeDate || "the day after pause"}.
                    </p>
                  </div>
                );
              })()}

              <div>
                <label className="label">Apply To</label>
                <select
                  className="input text-sm"
                  value={pauseScope}
                  onChange={e => setPauseScope(e.target.value)}
                >
                  <option value="single">Only this package ({pausingSub.Package?.name})</option>
                  <option value="all">All active packages (Standard & Water plans)</option>
                </select>
              </div>
            </div>

            <div className="flex gap-3 pt-4 border-t border-gray-200">
              <button
                onClick={handleConfirmPause}
                disabled={pausingLoader || !pauseFromDate || !pauseToDate || calculatePauseDays(pauseFromDate, pauseToDate) <= 0 || calculatePauseDays(pauseFromDate, pauseToDate) > (pauseType === "monthly" ? 15 : 45)}
                className="btn-primary flex-1 py-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {pausingLoader ? "Pausing..." : "Confirm Pause"}
              </button>
              <button type="button" onClick={() => setPausingSub(null)} className="btn-secondary py-2">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resume Date Modal */}
      {resumingSub && (
        <div className="fixed inset-0 bg-gray-900/10 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-300 rounded-2xl p-6 w-full max-w-md animate-slide-up">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-gray-900 text-lg font-gradient">Resume Delivery 📅</h3>
              <button onClick={() => setResumingSub(null)} className="text-gray-600 hover:text-gray-900 text-2xl leading-none">&times;</button>
            </div>
            <p className="text-gray-600 text-sm mb-4">
              Choose a start date to resume your deliveries. The suggested dates are synchronized with other deliveries of this package type.
            </p>

            {resumeMsg && (
              <div className="rounded-xl px-4 py-3 text-sm mb-4 bg-red-900/30 text-red-600 border border-red-700/50">
                {resumeMsg}
              </div>
            )}

            {resumeDates.length > 0 ? (
              <div className="grid grid-cols-2 gap-3 mb-6">
                {resumeDates.map(date => {
                  const d = new Date(date);
                  const dayName = d.toLocaleDateString("en-IN", { weekday: "long" });
                  const formatted = d.toLocaleDateString("en-IN", { day: "numeric", month: "long" });
                  return (
                    <button
                      key={date}
                      type="button"
                      onClick={() => setSelectedResumeDate(date)}
                      className={`p-3 rounded-xl border text-left transition-all duration-200 ${selectedResumeDate === date
                        ? "border-fresh-500 bg-fresh-50 border-fresh-200 text-fresh-600"
                        : "border-gray-300 bg-white text-gray-700 hover:border-gray-600"
                        }`}
                    >
                      <p className="font-semibold text-sm">{dayName}</p>
                      <p className="text-xs text-gray-600 mt-0.5">{formatted}</p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mb-6">
                <label className="label">Select custom restart date</label>
                <input
                  type="date"
                  className="input"
                  min={getMinStartDate()}
                  value={selectedResumeDate}
                  onChange={e => setSelectedResumeDate(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={handleConfirmResume}
                disabled={!selectedResumeDate || confirmingResume}
                className="btn-primary flex-1"
              >
                {confirmingResume ? "Resuming..." : "Confirm Resume & Continue →"}
              </button>
              <button type="button" onClick={() => setResumingSub(null)} className="btn-secondary">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Renew Subscription Modal */}
      {renewingSub && (
        <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-lg shadow-2xl animate-slide-up space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <div>
                <h3 className="font-bold text-gray-900 text-lg flex items-center gap-2">
                  <span>🔄</span> Renew Subscription
                </h3>
                <p className="text-gray-500 text-xs">
                  Agli delivery cycle shuru karne ke liye apna package renew karein.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRenewingSub(null)}
                className="text-gray-400 hover:text-gray-700 text-2xl leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>

            {renewMsg && (
              <div className={`rounded-xl px-4 py-3 text-sm border ${
                renewMsg.startsWith("✅")
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-red-50 text-red-700 border-red-200"
              }`}>
                {renewMsg}
              </div>
            )}

            {/* Package details overview card */}
            <div className="bg-fresh-50/70 border border-fresh-200/70 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-gray-900 text-base">{renewingSub.Package?.name}</span>
                  <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded-full bg-fresh-100 text-fresh-800 uppercase tracking-wide">
                    {renewingSub.type || "Monthly"}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-xl font-bold text-fresh-800">
                    ₹{getRenewAmount(renewingSub).toFixed(2)}
                  </span>
                  <span className="text-xs text-gray-500 block">
                    /{renewingSub.type === "yearly" ? "year" : "month"}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-gray-600 pt-1 border-t border-fresh-200/50">
                <span>Deliveries: <strong>{renewingSub.total_services || renewingSub.Package?.services_per_month} Deliveries</strong></span>
                <span>Renewal Cycle: <strong>#{((renewingSub.renewal_count || 1) + 1)}</strong></span>
              </div>

              {((renewingSub.renewal_count || 1) + 1) >= 3 && (
                <div className="text-[11px] font-semibold text-emerald-700 bg-emerald-100/70 px-2.5 py-1 rounded-md flex items-center gap-1.5">
                  <span>🌟</span> Price Lock Benefit Active! Aapko locked price par package mil raha hai.
                </div>
              )}
            </div>

            {/* Start Date */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                📅 Delivery Start Date (Nayi cycle ki pehli delivery)
              </label>
              <input
                type="date"
                className="input text-sm w-full"
                min={getMinStartDate()}
                value={renewStartDate}
                onChange={(e) => setRenewStartDate(e.target.value)}
                required
              />
              <p className="text-[11px] text-gray-400 mt-1">
                {new Date().getHours() >= 20 ? "Shaam 8 baje ke baad agle se agle din ki date uplabdh hoti hai." : "Shaam 8 baje se pehle kal se delivery shuru ki ja sakti hai."}
              </p>
            </div>

            {/* Payment Method Selection */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                💳 Payment Method Chunein
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Wallet Option */}
                <div
                  onClick={() => setRenewPaymentMethod("wallet")}
                  className={`p-3 rounded-xl border cursor-pointer transition-all ${
                    renewPaymentMethod === "wallet"
                      ? "border-fresh-600 bg-fresh-50/70 ring-1 ring-fresh-600"
                      : "border-gray-200 hover:border-gray-300 bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-sm text-gray-900 flex items-center gap-1.5">
                      <span>💰</span> Wallet
                    </span>
                    <input
                      type="radio"
                      name="renewPaymentMethod"
                      checked={renewPaymentMethod === "wallet"}
                      onChange={() => setRenewPaymentMethod("wallet")}
                      className="text-fresh-600"
                    />
                  </div>
                  <div className="text-xs text-gray-600">
                    Balance: <strong className={walletBalance >= getRenewAmount(renewingSub) ? "text-emerald-700 font-bold" : "text-red-600 font-bold"}>
                      ₹{walletBalance.toFixed(2)}
                    </strong>
                  </div>
                  {walletBalance < getRenewAmount(renewingSub) && (
                    <span className="text-[10px] text-red-600 block mt-0.5">
                      (Insufficient balance)
                    </span>
                  )}
                </div>

                {/* Online PhonePe Option */}
                <div
                  onClick={() => setRenewPaymentMethod("phonepe")}
                  className={`p-3 rounded-xl border cursor-pointer transition-all ${
                    renewPaymentMethod === "phonepe"
                      ? "border-fresh-600 bg-fresh-50/70 ring-1 ring-fresh-600"
                      : "border-gray-200 hover:border-gray-300 bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-sm text-gray-900 flex items-center gap-1.5">
                      <span>📱</span> Online Pay
                    </span>
                    <input
                      type="radio"
                      name="renewPaymentMethod"
                      checked={renewPaymentMethod === "phonepe"}
                      onChange={() => setRenewPaymentMethod("phonepe")}
                      className="text-fresh-600"
                    />
                  </div>
                  <div className="text-xs text-gray-500">
                    PhonePe / UPI / Cards
                  </div>
                </div>
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex gap-3 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setRenewingSub(null)}
                className="btn-secondary flex-1 py-2 text-sm"
                disabled={renewLoading}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteRenewal}
                disabled={renewLoading || (renewPaymentMethod === "wallet" && walletBalance < getRenewAmount(renewingSub))}
                className={`btn-primary flex-1 py-2 text-sm flex items-center justify-center gap-2 ${
                  renewPaymentMethod === "wallet" && walletBalance < getRenewAmount(renewingSub)
                    ? "opacity-50 cursor-not-allowed bg-gray-400"
                    : "bg-fresh-600 hover:bg-fresh-500 cursor-pointer"
                }`}
              >
                {renewLoading ? (
                  <span>Processing...</span>
                ) : (
                  <span>
                    Confirm & Renew (₹{getRenewAmount(renewingSub).toFixed(2)})
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Start Date Confirmation Modal */}
      {confirmingStartSub && (
        <div className="fixed inset-0 bg-gray-900/10 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-300 rounded-2xl p-6 w-full max-w-md animate-slide-up space-y-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-bold text-gray-900 text-lg font-gradient">Select Start Date 📅</h3>
              <button onClick={() => setConfirmingStartSub(null)} className="text-gray-600 hover:text-gray-900 text-2xl leading-none">&times;</button>
            </div>
            <p className="text-gray-600 text-xs">
              Please choose a start date for your package.
              {new Date().getHours() >= 20 ? " Since it's past 8 PM, the earliest available date is the day after tomorrow." : " Order before 8 PM to start tomorrow."}
            </p>
            {confirmStartMsg && (
              <div className="rounded-xl px-4 py-3 text-sm bg-red-900/30 text-red-600 border border-red-700/50">
                {confirmStartMsg}
              </div>
            )}
            <div>
              <label className="label">Start Date</label>
              <input
                type="date"
                className="input"
                min={getMinStartDate()}
                value={startDateVal}
                onChange={e => setStartDateVal(e.target.value)}
                required
              />
            </div>
            <div className="flex gap-3 pt-2">
              <button onClick={handleConfirmStartDate} disabled={!startDateVal} className="btn-primary flex-1">Confirm Start Date</button>
              <button onClick={() => setConfirmingStartSub(null)} className="btn-secondary">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Seasonal Selection Modal */}
      {scheduleSub && (
        <div className="fixed inset-0 bg-gray-900/10 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-300 rounded-2xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto animate-slide-up space-y-4">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="font-bold text-gray-900 text-lg font-gradient">🥦 Select Seasonal Sabji</h3>
                <p className="text-gray-600 text-xs mt-0.5">Choose seasonal vegetables for each upcoming delivery service of {scheduleSub.Package?.name}</p>
              </div>
              <button onClick={() => setScheduleSub(null)} className="text-gray-600 hover:text-gray-900 text-2xl leading-none">&times;</button>
            </div>

            {loadingSchedules ? (
              <div className="flex items-center justify-center h-48 text-gray-600">Loading delivery dates...</div>
            ) : (
              <div className="space-y-4">
                {scheduleSelectionMsg && (
                  <div className={`rounded-xl px-4 py-3 text-sm ${scheduleSelectionMsg.startsWith("✅") ? "bg-fresh-100/30 text-fresh-600 border border-fresh-700/50" : "bg-red-900/30 text-red-600 border border-red-700/50"}`}>
                    {scheduleSelectionMsg}
                  </div>
                )}

                <div className="space-y-3">
                  {upcomingSchedules.length === 0 ? (
                    <p className="text-center text-gray-500 py-6">No upcoming pending deliveries found for this subscription.</p>
                  ) : (
                    upcomingSchedules.map(schedule => {
                      const isEditing = activeScheduleId === schedule.id;
                      const hasSelections = schedule.selections.length > 0;
                      const dateObj = new Date(schedule.scheduled_date);
                      const formattedDate = dateObj.toLocaleDateString("en-IN", { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
                      const typeMeta = getDeliveryTypeMeta(schedule);

                      return (
                        <div key={schedule.id} className={`border rounded-xl p-4 space-y-3 ${typeMeta.type === 'regular' ? 'border-gray-200 bg-gray-50/20' : typeMeta.cardClass}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-semibold text-gray-900 text-sm">{formattedDate}</p>
                                <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${typeMeta.badgeClass}`}>
                                  <span>{typeMeta.icon}</span> {typeMeta.label}
                                </span>
                                {typeMeta.type === 'regular' && schedule.has_missing_items && (
                                  <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                                    + 📦 Missing Item
                                  </span>
                                )}
                                {typeMeta.type === 'regular' && schedule.has_returned_items && (
                                  <span className="text-[10px] font-semibold text-purple-800 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-full">
                                    + ↩️ Return Item
                                  </span>
                                )}
                              </div>
                              {schedule.delivery_reason && (
                                <p className="text-[11px] font-medium text-amber-800 bg-amber-50/80 border border-amber-200 rounded-md px-2 py-1 mt-1 w-fit">
                                  📌 {schedule.delivery_reason}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-2 mt-1">
                                {schedule.status && (
                                  <span className={`badge text-[10px] font-semibold ${
                                    schedule.status === 'delivered' ? 'badge-green' :
                                    schedule.status === 'ready_for_delivery' ? 'badge-blue' :
                                    schedule.status === 'skipped' ? 'badge-gray' :
                                    'badge-yellow'
                                  }`}>
                                    {schedule.status === 'delivered' ? '✅ Delivered' :
                                     schedule.status === 'ready_for_delivery' ? '🚚 Out for Delivery' :
                                     schedule.status === 'skipped' ? '⏭ Skipped' :
                                     '⏳ Pending'}
                                  </span>
                                )}
                                {schedule.is_missing_delivery ? (
                                  <span className="badge badge-red text-[10px]">🔒 Missing Item Delivery (Cannot Modify)</span>
                                ) : schedule.is_window_open ? (
                                  <span className="badge badge-green text-[10px]">⏳ Open for changes</span>
                                ) : (
                                  <span className="badge badge-red text-[10px]">🔒 Locked (Past 8 PM before delivery)</span>
                                )}
                                {hasSelections ? (
                                  <span className="badge badge-blue text-[10px]">✅ Selected</span>
                                ) : (
                                  <span className="badge badge-gray text-[10px]">⏳ No selection yet (Will auto-fill)</span>
                                )}
                              </div>
                            </div>

                            {!schedule.is_missing_delivery && schedule.can_edit !== false && schedule.is_window_open && !isEditing && (
                              <button
                                onClick={() => startEditSchedule(schedule)}
                                className="btn-primary text-xs py-1.5 px-3"
                              >
                                {hasSelections ? "✏️ Edit Picks" : "🥦 Select Sabji"}
                              </button>
                            )}
                          </div>

                          {/* Display selected items when not editing */}
                          {!isEditing && (
                            <div className="bg-white/50 rounded-xl p-3 border border-gray-200/50">
                              <p className="text-[10px] text-gray-600 font-semibold uppercase tracking-wider mb-1.5">
                                {schedule.is_missing_delivery
                                  ? "Missed Items To Be Delivered:"
                                  : schedule.is_returned_serving
                                  ? "Return Replacement Items:"
                                  : "Tomorrow's picks / default preferences:"}
                              </p>
                              {hasSelections ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {schedule.selections.map(sel => {
                                    const carriedQty = parseFloat(sel.carried_over_qty || 0);
                                    const returnedQty = parseFloat(sel.returned_qty || 0);
                                    const baseQty = parseFloat(sel.qty_gm) - carriedQty - returnedQty;

                                    let breakdown = [];
                                    if (baseQty > 0) breakdown.push(`${baseQty.toFixed(0)}`);
                                    if (carriedQty > 0) breakdown.push(`${carriedQty.toFixed(0)} carry`);
                                    if (returnedQty > 0) breakdown.push(`${returnedQty.toFixed(0)} return`);

                                    return (
                                      <span key={sel.id} className="bg-fresh-950/40 border border-fresh-800/50 text-fresh-600 text-xs px-2 py-0.5 rounded-lg flex items-center gap-1">
                                        {sel.Product?.name}
                                        <span className="font-semibold ml-1">
                                          {parseFloat(sel.qty_gm)}{sel.Product?.unit}
                                        </span>
                                        {breakdown.length > 1 && (
                                          <span className="text-[10px] text-gray-500 bg-gray-100/50 px-1 rounded ml-1 border border-gray-200">
                                            ({breakdown.join(' + ')})
                                          </span>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-xs text-gray-500 italic">No per-service picks. Subscription defaults will be delivered.</p>
                              )}
                            </div>
                          )}
                          {/* Editing Area */}
                          {isEditing && (
                            <div className="border-t border-gray-200 pt-3 space-y-3 animate-fade-in">
                              <div className="text-xs text-yellow-400 font-medium">
                                ⚠️ Selection deadline: 8:00 PM on {new Date(new Date(schedule.scheduled_date).getTime() - 86400000).toLocaleDateString("en-IN", { day: 'numeric', month: 'long' })}
                              </div>

                              {/* Budget Status */}
                              {isActiveOverBudget && (
                                <div className="p-3 border rounded-xl text-xs border-red-500/50 bg-red-950/20 text-red-200">
                                  <p className="text-xs text-red-600 font-medium mt-1">
                                    ⚠️ Limit exceeded. Please reduce product quantities.
                                  </p>
                                </div>
                              )}

                              {/* 1. Customize Fixed Items */}
                              <div className="space-y-2">
                                <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider">1. Fixed Items (Cannot be removed, adjust quantity)</p>
                                <div className="space-y-2">
                                  {schedulesFixedItems.map(fi => {
                                    const qty = editingScheduleFixedItems[fi.product_id] || fi.qty_gm;
                                    const itemCost = parseFloat(qty || 0) * parseFloat(fi.Product?.purchase_price_per_gm || 0);

                                    return (
                                      <div key={fi.product_id} className="rounded-xl p-3 border border-gray-200 bg-gray-850/20">
                                        <div className="flex items-center justify-between gap-3">
                                          <div>
                                            <p className="font-medium text-gray-900 text-sm">{fi.Product?.name}</p>
                                            <p className="text-[10px] text-gray-500 capitalize">
                                              Fixed Item
                                            </p>
                                          </div>
                                          <div className="flex flex-col items-end gap-1">
                                            <div className="flex items-center gap-1">
                                              <input
                                                type="number"
                                                min="0"
                                                step="1"
                                                value={qty}
                                                onChange={e => updateScheduleFixedQty(fi.product_id, e.target.value)}
                                                className="input w-20 py-0.5 px-1.5 text-xs text-center border border-gray-300 bg-gray-850"
                                                required
                                              />
                                              <span className="text-gray-500 text-xs">{fi.Product?.unit || "gm"}</span>
                                            </div>
                                            {(() => {
                                              const pricePerGm = fi.purchase_price_per_gm != null ? parseFloat(fi.purchase_price_per_gm) : parseFloat(fi.Product?.purchase_price_per_gm || 0);
                                              const maxAddable = activeRemainingBudget > 0 && pricePerGm ? Math.floor(activeRemainingBudget / pricePerGm) : 0;
                                              return maxAddable >= 1 ? (
                                                <button
                                                  type="button"
                                                  onClick={() => updateScheduleFixedQty(fi.product_id, parseFloat(qty || 0) + maxAddable)}
                                                  className="text-[9px] text-fresh-600 hover:text-fresh-700 bg-fresh-950/40 border border-fresh-800/30 px-1.5 py-0.5 rounded cursor-pointer transition-all"
                                                >
                                                  💡 {maxAddable}g add kar sakte ho
                                                </button>
                                              ) : null;
                                            })()}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* 2. Customize Seasonal Items */}
                              <div className="space-y-2">
                                <div className="flex justify-between items-center">
                                  <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider">2. Seasonal Items</p>
                                  <span className="text-gray-600 text-xs">Chosen: {activeSelectedCount}/{effectiveSchedulesMaxCount}</span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                  {schedulesPool.map(sp => {
                                    const qty = selectedScheduleItems[sp.product_id] || "";
                                    const isChecked = parseFloat(qty) > 0;

                                    return (
                                      <div key={sp.product_id} className={`rounded-xl p-2.5 border transition-all ${isChecked ? "border-fresh-700/50 bg-fresh-950/10" : "border-gray-200 bg-white/30"}`}>
                                        <div className="flex items-center justify-between gap-2">
                                          <div className="flex items-center gap-2">
                                            <input
                                              type="checkbox"
                                              checked={isChecked}
                                              onChange={e => {
                                                const newItems = { ...selectedScheduleItems };
                                                if (e.target.checked) {
                                                  // Respect max select count limit
                                                  if (schedulesMaxCount && activeSelectedCount >= effectiveSchedulesMaxCount) {
                                                    alert(`Maximum of ${effectiveSchedulesMaxCount} items allowed.`);
                                                    return;
                                                  }
                                                  newItems[sp.product_id] = 250; // default to 250g
                                                } else {
                                                  delete newItems[sp.product_id];
                                                }
                                                setSelectedScheduleItems(newItems);
                                              }}
                                              className="rounded text-fresh-500 focus:ring-fresh-500 bg-gray-100 border-gray-300 w-4 h-4"
                                            />
                                            <div>
                                              <p className="text-xs font-medium text-gray-900">{sp.Product?.name}</p>
                                            </div>
                                          </div>

                                          {isChecked && (
                                            <div className="flex flex-col items-end gap-1">
                                              <div className="flex items-center gap-1">
                                                <input
                                                  type="number"
                                                  min="1"
                                                  step="1"
                                                  value={qty}
                                                  onChange={e => {
                                                    const val = e.target.value;
                                                    setSelectedScheduleItems({
                                                      ...selectedScheduleItems,
                                                      [sp.product_id]: val ? parseFloat(val) : 0
                                                    });
                                                  }}
                                                  className="input w-16 py-0.5 px-1.5 text-xs text-center border border-gray-300 bg-gray-850"
                                                />
                                                <span className="text-[10px] text-gray-600">{sp.Product?.unit}</span>
                                              </div>
                                              {(() => {
                                                const pricePerGm = sp.purchase_price_per_gm != null ? parseFloat(sp.purchase_price_per_gm) : parseFloat(sp.Product?.purchase_price_per_gm || 0);
                                                const maxAddable = activeRemainingBudget > 0 && pricePerGm ? Math.floor(activeRemainingBudget / pricePerGm) : 0;
                                                return maxAddable >= 1 ? (
                                                  <button
                                                    type="button"
                                                    onClick={() => setSelectedScheduleItems({
                                                      ...selectedScheduleItems,
                                                      [sp.product_id]: parseFloat(qty || 0) + maxAddable
                                                    })}
                                                    className="text-[9px] text-fresh-600 hover:text-fresh-700 bg-fresh-950/40 border border-fresh-800/30 px-1.5 py-0.5 rounded cursor-pointer transition-all"
                                                  >
                                                    💡 {maxAddable}g add kar sakte ho
                                                  </button>
                                                ) : null;
                                              })()}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              <div className="flex gap-2 justify-end pt-2">
                                <button
                                  onClick={() => handleSaveScheduleSelection(schedule.id)}
                                  disabled={savingScheduleSelection || (schedulesMaxCount && activeSelectedCount > effectiveSchedulesMaxCount)}
                                  className="btn-primary text-xs py-1.5 px-4"
                                >
                                  {savingScheduleSelection ? "Saving..." : "💾 Save Date Picks"}
                                </button>
                                <button
                                  onClick={() => setActiveScheduleId(null)}
                                  className="btn-secondary text-xs py-1.5 px-3"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-end border-t border-gray-200 pt-3">
              <button onClick={() => setScheduleSub(null)} className="btn-secondary text-sm">Close</button>
            </div>
          </div>
        </div>
      )}

      {subs.length === 0 ? (
        <div className="card text-center py-12 text-gray-500">
          <p className="text-5xl mb-4">📦</p>
          <p className="text-lg font-medium text-gray-900 mb-2">No subscriptions yet</p>
          <p className="mb-4">Browse our packages and start your fresh delivery journey.</p>
          <Link to="/packages" className="btn-primary inline-block">Browse Packages</Link>
        </div>
      ) : (
        <div className="space-y-4">
          {subs.map(sub => {
            const isExpanded = expandedId === sub.id;
            return (
              <div key={sub.id} className="card">
                {/* Header */}
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-1">
                      <h2 className="text-lg font-bold text-gray-900">{sub.Package?.name}</h2>
                      {statusBadge(sub.status)}
                      <span className="badge badge-gray capitalize">{sub.type}</span>
                    </div>
                    <p className="text-gray-600 text-sm">{sub.Package?.services_per_month} {sub.Package?.type === 'sample' ? (sub.Package?.services_per_month === 1 ? 'delivery (one time)' : 'deliveries (one time)') : 'deliveries/month'} · ₹{sub.Package?.price}{sub.Package?.type === 'sample' ? ' (one time)' : '/month'}</p>
                    {sub.start_date ? (
                      <p className="text-gray-500 text-xs mt-1">📅 {sub.start_date} → {sub.end_date} · {sub.services_completed}/{sub.total_services} deliveries done</p>
                    ) : (
                      <div className="flex items-center gap-3 mt-1.5">
                        <p className="text-yellow-400 text-xs font-semibold">⚠️ Start date not confirmed</p>
                        <button
                          onClick={() => { setConfirmingStartSub(sub); setStartDateVal(""); setConfirmStartMsg(""); }}
                          className="btn-primary text-[10px] py-1 px-3"
                        >
                          📅 Set Start Date
                        </button>
                      </div>
                    )}
                  </div>
                  <button onClick={() => setExpandedId(isExpanded ? null : sub.id)} className="text-gray-600 hover:text-gray-900 text-sm px-3 py-1 rounded-lg hover:bg-gray-100 transition-all">
                    {isExpanded ? "▲ Less" : "▼ More"}
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-5 pt-4 border-t border-gray-200 space-y-4 animate-fade-in">
                    {/* Fixed Items */}
                    {sub.Items?.filter(i => i.is_fixed && i.Product?.status === 'active' && i.Product?.is_package_active !== false).length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">Subscription Fixed Items</p>
                        <div className="flex flex-wrap gap-2">
                          {sub.Items.filter(i => i.is_fixed && i.Product?.status === 'active' && i.Product?.is_package_active !== false).map(item => (
                            <span key={item.id} className="bg-gray-100 text-gray-700 text-xs px-2.5 py-1 rounded-lg border border-gray-300 font-medium">
                              {item.Product?.name} ({parseFloat(item.qty_gm)}{item.Product?.unit})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Delivery Schedule & Selections */}
                    {(sub.Package?.SeasonalConfig || (sub.Schedules && sub.Schedules.length > 0)) && (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold text-gray-600 uppercase tracking-wider">Delivery Schedule & Vegetable Selections 🥦</p>
                        <div className="grid grid-cols-1 gap-2 max-h-[300px] overflow-y-auto pr-1">
                          {sub.Schedules && sub.Schedules.length > 0 ? (
                            sub.Schedules.map(sched => {
                              const dateObj = new Date(sched.scheduled_date);
                              const formattedDate = dateObj.toLocaleDateString("en-IN", { weekday: 'short', day: 'numeric', month: 'short' });
                              const typeMeta = getDeliveryTypeMeta(sched);

                              const fixedProductIds = sub.Items?.filter(i => i.is_fixed && i.Product?.status === 'active' && i.Product?.is_package_active !== false).map(i => i.product_id) || [];
                              const selections = sched.SeasonalSelections || [];
                              const deliveredOrSpecialItems = (sched.DeliveryItems || []).filter(di => parseFloat(di.qty_gm || 0) > 0);

                              const customFixed = selections.filter(sel => fixedProductIds.includes(sel.product_id));
                              const customSeasonal = selections.filter(sel => !fixedProductIds.includes(sel.product_id));

                              const hasSeasonalSelections = customSeasonal.length > 0;

                              return (
                                <div key={sched.id} className={`border rounded-xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs ${typeMeta.type === 'regular' ? 'bg-white/40 border-gray-200' : typeMeta.cardClass}`}>
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p className="font-semibold text-gray-900">{formattedDate} ({sched.status})</p>
                                      <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${typeMeta.badgeClass}`}>
                                        <span>{typeMeta.icon}</span> {typeMeta.label}
                                      </span>
                                      {typeMeta.type === 'regular' && sched.has_missing_items && (
                                        <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                                          + 📦 Missing Item
                                        </span>
                                      )}
                                      {typeMeta.type === 'regular' && sched.has_returned_items && (
                                        <span className="text-[10px] font-semibold text-purple-800 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-full">
                                          + ↩️ Return Item
                                        </span>
                                      )}
                                    </div>
                                    {sched.delivery_reason && (
                                      <p className="text-[11px] font-medium text-amber-800 mt-1">
                                        📌 {sched.delivery_reason}
                                      </p>
                                    )}

                                    {typeMeta.type !== 'regular' && deliveredOrSpecialItems.length > 0 ? (
                                      <div className="mt-1.5 flex flex-wrap gap-1.5 items-center">
                                        <span className="text-[9px] text-gray-600 font-semibold uppercase tracking-wider mr-1">Items:</span>
                                        {deliveredOrSpecialItems.map(di => (
                                          <span key={di.id} className={`border text-xs px-2 py-0.5 rounded-lg font-medium ${typeMeta.badgeClass}`}>
                                            {di.Product?.name} ({parseFloat(di.qty_gm)}{di.Product?.unit || 'gm'})
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <>
                                        {/* Seasonal Selections */}
                                        <div className="mt-1.5 flex flex-wrap gap-1.5 items-center">
                                          <span className="text-[9px] text-gray-500 font-semibold uppercase tracking-wider mr-1">Seasonal:</span>
                                          {hasSeasonalSelections ? (
                                            customSeasonal.map(sel => (
                                              <span key={sel.id} className="bg-fresh-950/40 border border-fresh-850/50 text-fresh-600 text-xs px-2 py-0.5 rounded-lg">
                                                {sel.Product?.name} ({parseFloat(sel.qty_gm)}{sel.Product?.unit})
                                              </span>
                                            ))
                                          ) : (
                                            <span className="text-xs text-yellow-500/80 italic">No seasonal vegetables selected</span>
                                          )}
                                        </div>

                                        {/* Fixed Selections */}
                                        <div className="mt-1 flex flex-wrap gap-1.5 items-center">
                                          <span className="text-[9px] text-gray-500 font-semibold uppercase tracking-wider mr-1">Fixed:</span>
                                          {customFixed.length > 0 ? (
                                            customFixed.map(sel => (
                                              <span key={sel.id} className="bg-gray-100 border border-gray-300 text-gray-700 text-xs px-2 py-0.5 rounded-lg">
                                                {sel.Product?.name} ({parseFloat(sel.qty_gm)}{sel.Product?.unit})
                                              </span>
                                            ))
                                          ) : (
                                            sub.Items?.filter(i => i.is_fixed && i.Product?.status === 'active' && i.Product?.is_package_active !== false).map(item => (
                                              <span key={item.id} className="bg-gray-100/60 border border-gray-750 text-gray-600 text-xs px-2 py-0.5 rounded-lg">
                                                {item.Product?.name} ({parseFloat(item.qty_gm)}{item.Product?.unit})
                                              </span>
                                            ))
                                          )}
                                        </div>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <p className="text-xs text-gray-500 italic">No schedules generated yet.</p>
                          )}
                        </div>
                      </div>
                    )}


                    <div className="flex flex-wrap gap-3 pt-2 border-t border-gray-200">
                      {(sub.status === "completed" || sub.services_completed >= sub.total_services) ? (
                        <div className="flex items-center gap-3 flex-wrap">
                          <button
                            onClick={() => openRenewModal(sub)}
                            className="btn-primary text-sm py-1.5 px-4 flex items-center gap-1.5 bg-fresh-600 hover:bg-fresh-500 shadow-sm cursor-pointer"
                          >
                            🔄 Renew Package
                          </button>
                          <span className="text-xs text-gray-500">
                            Aapki sabhi {sub.total_services} deliveries poori ho chuki hain. Nayi cycle shuru karne ke liye Renew karein.
                          </span>
                        </div>
                      ) : sub.status === "active" ? (
                        <>
                          {sub.Package?.SeasonalConfig && (
                            <button
                              onClick={() => sub.start_date ? openScheduleSelection(sub) : null}
                              className={`text-sm py-1.5 px-4 ${sub.start_date ? 'btn-primary bg-fresh-600 hover:bg-fresh-500' : 'btn-secondary opacity-50 cursor-not-allowed'}`}
                              disabled={!sub.start_date}
                              title={!sub.start_date ? "Please set your start date first to select sabji." : ""}
                            >
                              🥦 Select Sabji (Per-Service)
                            </button>
                          )}
                          <button onClick={() => openPauseModal(sub)} className="btn-secondary text-sm py-1.5 px-4">
                            ⏸ Pause Package
                          </button>
                          <button onClick={() => handleCancel(sub.id)} className="btn-danger text-sm py-1.5 px-3">✕ Cancel</button>
                        </>
                      ) : sub.status === "paused" ? (
                        <button onClick={() => startResumeFlow(sub)} className="btn-primary text-sm py-1.5 px-4">▶ Resume</button>
                      ) : null}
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
