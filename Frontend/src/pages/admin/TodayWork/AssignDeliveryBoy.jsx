/* eslint-disable react-hooks/exhaustive-deps, react-hooks/set-state-in-effect, no-unused-vars */
import React, { useState, useEffect } from 'react';
import api from '../../../api/axios';
import useAuthStore from '../../../store/authStore';
import { Search, X } from 'lucide-react';
import { getDeliveryTypeMeta } from '../../../utils/deliveryType';

export default function AssignDeliveryBoy() {
  const { user: currentUser } = useAuthStore();
  const [users, setUsers] = useState([]);
  const [batches, setBatches] = useState([]);
  const [deliveryBoys, setDeliveryBoys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [date, setDate] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("date") === "today") return new Date().toISOString().split('T')[0];
    return params.get("date") || new Date().toISOString().split('T')[0];
  });
  const [statusFilter, setStatusFilter] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("status") || "all";
  });

  const [expandedId, setExpandedId] = useState(null);
  const [selectedUserIds, setSelectedUserIds] = useState([]);

  const fetchBatches = async () => {
    try {
      const { data } = await api.get('/admin/batches');
      if (data.success) {
        setBatches(data.batches);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchDeliveryBoys = async (targetDate = date) => {
    try {
      const activeDate = targetDate || new Date().toISOString().split('T')[0];
      const res = await api.get(`/admin/present-delivery-boys?date=${activeDate}`);
      if (res.data?.success) {
        setDeliveryBoys(res.data.deliveryBoys || []);
      } else {
        setDeliveryBoys([]);
      }
    } catch (err) {
      console.error('Failed to fetch present delivery boys', err);
      setDeliveryBoys([]);
    }
  };

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/admin/orders?date=${date}`);
      if (data.success) {
        setUsers(data.users);
      }
    } catch (err) {
      alert('Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBatches();
    fetchDeliveryBoys(date);
  }, []);

  useEffect(() => {
    fetchOrders();
    fetchDeliveryBoys(date);
  }, [date]);

  const handleAssignDeliveryBoy = async (scheduleIds, retailOrderIds, delivery_boy_id) => {
    try {
      await api.put('/admin/orders/assign-delivery-boy', { scheduleIds, retailOrderIds, delivery_boy_id: delivery_boy_id || null });
      alert('Delivery boy assigned successfully');
      fetchOrders();
    } catch (err) {
      alert('Failed to assign delivery boy');
    }
  };

  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedUserIds(filteredReadyUsers.map(u => u.uniqueId || u.user.id));
    } else {
      setSelectedUserIds([]);
    }
  };

  const handleSelectUser = (orderKey) => {
    if (selectedUserIds.includes(orderKey)) {
      setSelectedUserIds(selectedUserIds.filter(id => id !== orderKey));
    } else {
      setSelectedUserIds([...selectedUserIds, orderKey]);
    }
  };

  const handleBulkAssign = async (delivery_boy_id) => {
    if (!delivery_boy_id) return;
    if (selectedUserIds.length === 0) {
      alert("Please select at least one order to assign.");
      return;
    }

    let allScheduleIds = [];
    let allRetailOrderIds = [];

    readyUsers.forEach(u => {
      const orderKey = u.uniqueId || u.user.id;
      if (selectedUserIds.includes(orderKey)) {
        u.addresses.forEach(addr => {
          if (addr.status === 'ready_for_delivery' && addr.delivery_boy_id == null) {
            allScheduleIds = [...allScheduleIds, ...(addr.scheduleIds || [])];
            allRetailOrderIds = [...allRetailOrderIds, ...(addr.retailOrderIds || [])];
          }
        });
      }
    });

    if (allScheduleIds.length === 0 && allRetailOrderIds.length === 0) {
      alert("No ready orders found for selected users.");
      return;
    }

    try {
      await api.put('/admin/orders/assign-delivery-boy', { 
        scheduleIds: allScheduleIds, 
        retailOrderIds: allRetailOrderIds, 
        delivery_boy_id 
      });
      alert('Delivery boy assigned to selected orders successfully');
      setSelectedUserIds([]);
      fetchOrders();
    } catch (err) {
      alert('Failed to assign delivery boy');
    }
  };

  const toggleRow = (orderKey) => {
    setExpandedId(expandedId === orderKey ? null : orderKey);
  };

  const formatQuantity = (qty, unit) => {
    const numericQty = parseFloat(qty);
    if (unit === "gm" || unit === "ml") {
      if (numericQty >= 1000) {
        return `${(numericQty / 1000).toFixed(1)} ${unit === "gm" ? "kg" : "L"}`;
      }
      return `${numericQty.toFixed(0)} ${unit}`;
    }
    return `${numericQty.toFixed(0)} ${unit || "pieces"}`;
  };

  // Filter users to ONLY show those that have AT LEAST ONE address ready for delivery AND NOT assigned
  const readyUsers = users.map(u => ({
    ...u,
    addresses: u.addresses.filter(a => a.status === 'ready_for_delivery' && a.delivery_boy_id == null)
  })).filter(u => u.addresses.length > 0);

  const filteredReadyUsers = readyUsers.filter(u => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    const userName = (u.user?.name || "").toLowerCase();
    const userPhone = (u.user?.phone || "").toLowerCase();
    const timeSlot = (u.delivery_time_slot || "").toLowerCase();
    
    // Batch names
    const userBatchName = (u.batch_id ? batches.find(b => b.id === u.batch_id)?.name || "" : "").toLowerCase();
    const addressBatchNames = u.addresses.map(a => a.batch_id ? (batches.find(b => b.id === a.batch_id)?.name || "") : "").join(" ").toLowerCase();
    
    // Items & Address
    const itemsText = u.addresses.flatMap(a => (a.items || []).map(i => `${i.name || ''} ${i.hindi_name || ''}`)).join(" ").toLowerCase();
    const addressesText = u.addresses.map(a => a.address || "").join(" ").toLowerCase();
    const hasPackageText = u.hasPackage ? "package yes" : "no";

    return (
      userName.includes(q) ||
      userPhone.includes(q) ||
      timeSlot.includes(q) ||
      userBatchName.includes(q) ||
      addressBatchNames.includes(q) ||
      itemsText.includes(q) ||
      addressesText.includes(q) ||
      hasPackageText.includes(q)
    );
  });

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex flex-col lg:flex-row lg:justify-between lg:items-center mb-6 gap-4 bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Assign Delivery Boy</h2>
          <p className="text-gray-500 text-sm">Assign delivery boys to ready orders</p>
        </div>
        <div className="w-full lg:w-auto flex flex-wrap items-center gap-3">
          {/* Live Search Bar */}
          <div className="relative min-w-[220px] max-w-xs">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search user, batch, items..."
              className="w-full pl-10 pr-8 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-500 text-gray-800 placeholder-gray-400 shadow-sm"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                title="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {selectedUserIds.length > 0 && (
            <select
              className="input-field py-2 px-3 text-sm bg-blue-50 border-blue-200 text-blue-900 rounded-xl outline-none focus:border-blue-500 font-semibold cursor-pointer"
              onChange={(e) => {
                handleBulkAssign(e.target.value);
                e.target.value = "";
              }}
              defaultValue=""
            >
              <option value="" disabled>Assign to Selected ({selectedUserIds.length})...</option>
              {deliveryBoys.length === 0 ? (
                <option value="" disabled>⚠️ No delivery boy has marked attendance</option>
              ) : (
                deliveryBoys.map(boy => (
                  <option key={boy.id} value={boy.id}>{boy.name}</option>
                ))
              )}
            </select>
          )}
          <div className="flex items-center gap-2">
            <span
              className={`text-xs font-semibold px-2.5 py-1.5 rounded-xl border whitespace-nowrap ${
                deliveryBoys.length > 0
                  ? 'bg-green-50 text-green-700 border-green-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
              title={`Date ${date} ke liye sirf unhi delivery boys ka attendance status show ho raha hai`}
            >
              {deliveryBoys.length > 0
                ? `🟢 ${deliveryBoys.length} Present Boy${deliveryBoys.length === 1 ? '' : 's'}`
                : '🔴 0 Delivery Boys Present'}
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="input-field w-full sm:w-auto py-2 px-3 text-sm bg-gray-50 border border-gray-200 rounded-xl"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="text-center text-gray-600 py-10">Loading orders...</div>
      ) : readyUsers.length === 0 ? (
        <div className="bg-white p-8 text-center text-gray-500 font-medium rounded-2xl border border-gray-100">
          No unassigned ready orders found for this date.
        </div>
      ) : filteredReadyUsers.length === 0 ? (
        <div className="bg-white p-8 text-center text-gray-500 font-medium rounded-2xl border border-gray-100">
          No orders matching "<span className="text-gray-800 font-semibold">{searchQuery}</span>"
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left min-w-[700px]">
              <thead className="bg-gray-50/50 text-gray-600 border-b border-gray-100">
                <tr>
                  <th className="p-4 w-12 text-center">
                    <input 
                      type="checkbox" 
                      onChange={handleSelectAll} 
                      checked={filteredReadyUsers.length > 0 && filteredReadyUsers.every(u => selectedUserIds.includes(u.uniqueId || u.user.id))}
                      className="rounded border-gray-300 text-fresh-600 focus:ring-fresh-500 cursor-pointer w-4 h-4"
                    />
                  </th>
                  <th className="p-4 w-10 font-medium"></th>
                  <th className="p-4 font-semibold text-sm">User</th>
                  <th className="p-4 font-semibold text-sm">Package Assigned</th>
                  <th className="p-4 font-semibold text-sm">Requested Time</th>
                  <th className="p-4 font-semibold text-sm">Total Items</th>
                  <th className="p-4 font-semibold text-sm text-right">Batch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-gray-700">
                {filteredReadyUsers.map((u) => {
                  const orderKey = u.uniqueId || `${u.user.id}-${u.order_number || ''}`;
                  return (
                  <React.Fragment key={orderKey}>
                    <tr className="hover:bg-gray-50/50 transition-colors">
                      <td className="p-4 text-center">
                        <input 
                          type="checkbox" 
                          checked={selectedUserIds.includes(orderKey)}
                          onChange={() => handleSelectUser(orderKey)}
                          className="rounded border-gray-300 text-fresh-600 focus:ring-fresh-500 cursor-pointer w-4 h-4"
                        />
                      </td>
                      <td className="p-4 text-gray-400 cursor-pointer text-center" onClick={() => toggleRow(orderKey)}>
                        {expandedId === orderKey ? '▼' : '▶'}
                      </td>
                      <td className="p-4 cursor-pointer" onClick={() => toggleRow(orderKey)}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-gray-900">{u.user.name}</span>
                          {u.order_number && (
                            <span className="text-[10px] bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded border border-blue-200 font-mono font-bold">
                              #{u.order_number}
                            </span>
                          )}
                          {u.order_type && (
                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${u.order_type === 'Subscription' ? 'bg-purple-50 text-purple-700' : 'bg-emerald-50 text-emerald-700'}`}>
                              {u.order_type}
                            </span>
                          )}
                          {u.hasPackage && (() => {
                            const tMeta = getDeliveryTypeMeta(u);
                            return (
                              <span className={`text-[10px] px-2 py-0.5 rounded-full border font-bold inline-flex items-center gap-1 ${tMeta.badgeClass}`}>
                                <span>{tMeta.icon}</span> {tMeta.label}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="text-xs text-gray-500 mt-0.5">{u.user.phone}</div>
                      </td>
                      <td className="p-4 cursor-pointer" onClick={() => toggleRow(orderKey)}>
                        <span className={`px-2.5 py-1 text-xs rounded-md font-medium ${u.hasPackage ? 'bg-purple-50 text-purple-600' : 'bg-gray-100 text-gray-600'}`}>
                          {u.hasPackage ? 'Yes' : 'No'}
                        </span>
                      </td>
                      <td className="p-4 cursor-pointer" onClick={() => toggleRow(orderKey)}>
                        {u.delivery_time_slot ? (
                          <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg text-xs font-bold shadow-sm">
                            ⏱ {u.delivery_time_slot}
                          </span>
                        ) : (
                          <span className="text-gray-400 text-xs italic">—</span>
                        )}
                      </td>
                      <td className="p-4 cursor-pointer" onClick={() => toggleRow(orderKey)}>
                        <span className="bg-gray-100 px-2.5 py-1 rounded-md text-xs font-medium text-gray-700">
                          {u.totalItems.length} items
                        </span>
                      </td>
                      <td className="p-4 text-right">
                        <span className="text-fresh-700 font-medium bg-fresh-50 px-3 py-1.5 rounded-lg text-sm">
                          {u.batch_id ? batches.find(b => b.id === u.batch_id)?.name || 'Assigned' : 'Mixed Batches'}
                        </span>
                      </td>
                    </tr>

                    {expandedId === orderKey && (
                      <tr className="bg-gray-50/30">
                        <td colSpan="7" className="p-0 border-l-2 border-fresh-500">
                          <div className="p-6">
                            <div className="mb-6 space-y-6">
                              <h4 className="text-sm font-bold text-gray-700 flex items-center">
                                <span className="bg-fresh-100 text-fresh-600 p-1.5 rounded-lg mr-2">📍</span>
                                Ready Deliveries by Address
                              </h4>

                              <div className="grid grid-cols-1 gap-6">
                                {u.addresses.filter(a => a.status === 'ready_for_delivery').map((addrGrp, idx) => (
                                  <div key={idx} className="bg-white rounded-xl p-5 border border-gray-200 shadow-sm">
                                    <div className="flex flex-col sm:flex-row justify-between items-start mb-5 gap-3">
                                      <div className="pr-4">
                                        <div className="flex flex-wrap items-center gap-2 mb-1.5">
                                          <p className="text-gray-500 uppercase tracking-wide text-xs font-semibold">Delivery Address</p>
                                          <span className="bg-green-50 text-green-600 text-[10px] px-2 py-0.5 rounded-md font-medium">
                                            Ready for Delivery
                                          </span>
                                        </div>
                                        <p className="font-medium text-gray-900 text-sm">{addrGrp.address}</p>
                                      </div>
                                      
                                      <div className="flex flex-col items-end gap-3">
                                        <div className="text-right flex flex-col items-end gap-1">
                                          <p className="text-gray-500 uppercase tracking-wide text-[10px] font-semibold">Assigned Batch</p>
                                          <span className="text-fresh-700 font-medium bg-fresh-50 px-2.5 py-1 rounded-md text-sm">
                                            {addrGrp.batch_id ? batches.find(b => b.id === addrGrp.batch_id)?.name || 'Assigned' : 'Unassigned'}
                                          </span>
                                          {(addrGrp.delivery_time_slot || u.delivery_time_slot) && (
                                            <span className="text-amber-800 font-bold bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-xs">
                                              ⏱ {addrGrp.delivery_time_slot || u.delivery_time_slot}
                                            </span>
                                          )}
                                        </div>

                                        <div className="text-right">
                                          <p className="text-gray-500 uppercase tracking-wide text-[10px] font-semibold mb-1">Assign Delivery Boy</p>
                                          <select
                                            className="input-field py-1 text-sm bg-blue-50 border-blue-200 text-blue-900 rounded-lg outline-none focus:border-blue-500 min-w-[150px]"
                                            value={addrGrp.delivery_boy_id || ""}
                                            onChange={(e) => handleAssignDeliveryBoy(addrGrp.scheduleIds, addrGrp.retailOrderIds, e.target.value)}
                                          >
                                            <option value="">Unassigned</option>
                                            {deliveryBoys.map(boy => (
                                              <option key={boy.id} value={boy.id}>{boy.name}</option>
                                            ))}
                                            {addrGrp.delivery_boy_id && !deliveryBoys.some(b => b.id === addrGrp.delivery_boy_id) && (
                                              <option value={addrGrp.delivery_boy_id} disabled>
                                                {addrGrp.delivery_boy_name || `Boy #${addrGrp.delivery_boy_id}`} (Absent / No Attendance)
                                              </option>
                                            )}
                                          </select>
                                          <p className="text-[10px] text-gray-500 mt-1 text-right">
                                            {addrGrp.delivery_boy_id ? 'Assigned' : deliveryBoys.length === 0 ? 'No boys present' : 'Select to assign'}
                                          </p>
                                        </div>
                                      </div>
                                    </div>

                                    {addrGrp.items.length > 0 && (
                                      <div className="overflow-x-auto rounded-lg border border-gray-100">
                                        <table className="w-full text-sm text-left min-w-[400px]">
                                          <thead className="bg-gray-50 text-gray-600 text-xs">
                                            <tr>
                                              <th className="p-3 pl-4">Item Name</th>
                                              <th className="p-3 text-purple-600">Package Qty</th>
                                              <th className="p-3 text-blue-600">Retail Qty</th>
                                              <th className="p-3 text-green-600 text-right pr-4">Packed Qty</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-gray-50">
                                            {addrGrp.items.filter(item => parseFloat(item.totalQty || 0) > 0 || parseFloat(item.packageQty || 0) > 0 || parseFloat(item.retailQty || 0) > 0 || parseFloat(item.packedQty || 0) > 0).map((item, i) => (
                                              <tr key={i} className="hover:bg-gray-50 transition-colors text-gray-700">
                                                <td className="p-3 pl-4 font-medium text-gray-900">
                                                  {item.name} {item.hindi_name ? <span className="text-gray-500 font-normal text-xs ml-1">({item.hindi_name})</span> : ""}
                                                </td>
                                                <td className="p-3 text-purple-600 font-medium">
                                                  {item.packageQty > 0 ? formatQuantity(item.packageQty, item.unit) : '-'}
                                                </td>
                                                <td className="p-3 text-blue-600 font-medium">
                                                  {item.retailQty > 0 ? formatQuantity(item.retailQty, item.unit) : '-'}
                                                </td>
                                                <td className="p-3 text-right pr-4 font-bold text-green-600">
                                                  {formatQuantity(item.packedQty, item.unit)}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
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
    </div>
  );
}
