import { useEffect, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api from "../../api/axios";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { Download, Search, X } from "lucide-react";
import * as XLSX from "xlsx";
import useAuthStore from "../../store/authStore";

const UNITS = ["gm", "ml", "piece"];

const emptyForm = {
  name: "", hindi_name: "", category: "vegetable", sub_category: "",
  purchase_price_input: "", margin_percentage: "", unit: "gm", unit_id: "",
  description: "", min_retail_qty: "", water_capacity_liters: "",
  weighing_time_seconds: 0, soaking_time_seconds: 0, cutting_mode: "PER_25G",
  pieces_per_25g: "", time_per_piece_seconds: "", time_per_25g_seconds: "", drying_time_seconds: 0,
  drying_time_per_piece_seconds: 0, drying_time_per_25g_seconds: 0, image: null, existing_image_url: "", is_qty_double: false, is_package_active: true, discount_percentage: "",
  waste_percentage: "", closing_stock_usable_percentage: "100"
};

const showKgToggle = (category, unit) =>
  (category || "").toLowerCase().trim() !== "water" && (unit || "").toLowerCase().trim() === "gm";

export default function AdminProducts() {
  const topRef = useRef(null);
  const { token, user: currentUser } = useAuthStore();
  const isAdmin = !!(token && currentUser?.role === "admin");
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState("");
  const [filterCategory, setFilterCategory] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [priceUnit, setPriceUnit] = useState("kg");
  const [unitsList, setUnitsList] = useState([]);
  const [dbCategories, setDbCategories] = useState([]);
  const [dbSubCategories, setDbSubCategories] = useState([]);

  const location = useLocation();
  const navigate = useNavigate();
  // Tabs: "catalog" | "purchase" | "stock" | "logs"
  const [activeTab, setActiveTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("tab");
    if (!isAdmin) return "purchase";
    return requested || "catalog";
  });

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const tab = params.get("tab");
    if (!isAdmin) {
      if (tab && tab !== "purchase") {
        navigate("/login", { replace: true });
      } else {
        setActiveTab("purchase");
      }
    } else if (tab) {
      setActiveTab(tab);
    }
  }, [location.search, isAdmin, navigate]);

  // Purchase Entry Form State
  const [demands, setDemands] = useState([]);
  const [completedDemands, setCompletedDemands] = useState([]);

  const [purchaseForm, setPurchaseForm] = useState({
    product_id: "",
    quantity: "",
    total_price: ""
  });
  const [purchaseLogs, setPurchaseLogs] = useState([]);
  const [stockSummary, setStockSummary] = useState([]);
  const [demandStatusFilter, setDemandStatusFilter] = useState("all");
  const [priceModal, setPriceModal] = useState({
    isOpen: false,
    logId: null,
    productId: null,
    productName: "",
    quantityDisplay: "",
    quantityKg: 0,
    unit: "gm",
    totalPrice: "",
    submitting: false
  });

  const getStartOfWeek = () => {
    const d = new Date();
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    d.setDate(diff);
    return d.toISOString().split('T')[0];
  };
  const getEndOfWeek = () => {
    const d = new Date();
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    d.setDate(diff + 6);
    return d.toISOString().split('T')[0];
  };

  const getToday = () => {
    const d = new Date();
    return d.toISOString().split('T')[0];
  };

  const [stockStartDate, setStockStartDate] = useState(getToday());
  const [stockEndDate, setStockEndDate] = useState(getToday());

  const [logStartDate, setLogStartDate] = useState(getToday());
  const [logEndDate, setLogEndDate] = useState(getToday());
  const [demandDate, setDemandDate] = useState(getToday());
  const [logCategory, setLogCategory] = useState("regular");

  const [demandSearch, setDemandSearch] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [logSearch, setLogSearch] = useState("");

  const [submittingPurchase, setSubmittingPurchase] = useState(false);
  const [selectedDemand, setSelectedDemand] = useState(null);

  // Product Purchase Stats Modal State
  const [selectedProductStats, setSelectedProductStats] = useState(null);
  const [productStatsData, setProductStatsData] = useState([]);
  const [productStatsLoading, setProductStatsLoading] = useState(false);

  const handleOpenProductStats = async (product) => {
    setSelectedProductStats(product);
    setProductStatsLoading(true);
    try {
      const r = await api.get(`/products/${product.id}/purchase-history`);
      const logs = r.data.logs || [];
      const chartData = logs.map(log => ({
        date: new Date(log.purchase_date).toLocaleDateString("en-IN", { day: 'numeric', month: 'short' }),
        price: parseFloat(log.purchase_price_per_kg)
      }));
      setProductStatsData(chartData);
    } catch (err) {
      console.error(err);
    } finally {
      setProductStatsLoading(false);
    }
  };

  // Products awaiting retail price update
  const [pendingRetailPricing, setPendingRetailPricing] = useState([]);

  useEffect(() => {
    if (purchaseLogs.length === 0) return;
    const todayStr = new Date().toISOString().split('T')[0];
    const todaysLogs = purchaseLogs.filter(log => {
      if (!log.purchase_date) return false;
      return new Date(log.purchase_date).toISOString().split('T')[0] === todayStr;
    });

    const completedIds = todaysLogs.map(log => log.product_id);
    setCompletedDemands(prev => [...new Set([...prev, ...completedIds])]);

    const pending = todaysLogs
      .filter(log => parseFloat(log.selling_price_per_kg) === 0)
      .map(log => {
        const product = products.find(p => p.id === log.product_id);
        return {
          product_id: log.product_id,
          name: log.Product?.name || product?.name || "Unknown",
          calculated_purchase_price: parseFloat(log.purchase_price_per_kg),
          margin_percentage: product?.default_margin_percentage ? product.default_margin_percentage.toString() : "",
          unit: log.Product?.unit || product?.unit || "gm",
          log_id: log.id
        };
      });

    setPendingRetailPricing(prev => {
      const existingIds = prev.map(p => p.product_id);
      const newPending = pending.filter(p => !existingIds.includes(p.product_id));
      return [...prev, ...newPending];
    });
  }, [purchaseLogs, products]);

  const fetchProducts = () => {
    api.get("/products").then(r => setProducts(r.data.products || [])).finally(() => setLoading(false));
  };

  const fetchUnits = () => {
    api.get("/units").then(r => {
      const activeUnits = r.data.units || [];
      setUnitsList(activeUnits);
      if (activeUnits.length > 0) {
        // Find default unit 'gm' if possible, else first one
        const gmUnit = activeUnits.find(u => u.abbreviation === 'gm');
        if (gmUnit) {
          emptyForm.unit = gmUnit.abbreviation;
          emptyForm.unit_id = gmUnit.id;
        } else {
          emptyForm.unit = activeUnits[0].abbreviation;
          emptyForm.unit_id = activeUnits[0].id;
        }
      }
    });
  };

  const fetchPurchaseLogs = () => {
    let url = "/products/purchases";
    if (logStartDate && logEndDate) {
      url += `?startDate=${logStartDate}&endDate=${logEndDate}`;
    }
    api.get(url).then(r => setPurchaseLogs(r.data.purchases || []));
  };

  const fetchStockSummary = () => {
    let url = "/products/stock-summary";
    if (stockStartDate && stockEndDate) {
      url += `?startDate=${stockStartDate}&endDate=${stockEndDate}`;
    }
    api.get(url).then(r => setStockSummary(r.data.products || []));
  };

  const fetchDemands = () => {
    api.get(`/admin/demands?date=${demandDate}`).then(r => setDemands(r.data.demands || [])).catch(err => console.error(err));
  };

  const fetchCategories = () => {
    api.get("/categories").then(r => {
      const cats = (r.data.categories || []).filter(c => c.status === "active");
      setDbCategories(cats);
      if (cats.length > 0 && !emptyForm.category) {
        emptyForm.category = cats[0].name;
      }
    });
  };

  const fetchSubCategories = () => {
    api.get("/sub-categories").then(r => {
      setDbSubCategories((r.data.subCategories || []).filter(sc => sc.status === "active"));
    });
  };

  useEffect(() => {
    fetchProducts();
    fetchDemands();
    fetchPurchaseLogs();
    if (isAdmin) {
      fetchStockSummary();
      fetchUnits();
      fetchCategories();
      fetchSubCategories();
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin && activeTab === "logs") fetchPurchaseLogs();
    if (isAdmin && activeTab === "stock") fetchStockSummary();
    if (isAdmin && activeTab === "catalog") fetchProducts();
    if (activeTab === "purchase") {
      fetchDemands();
      fetchPurchaseLogs();
    }
  }, [activeTab, demandDate, isAdmin]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const tab = params.get("tab");
    if (!isAdmin) {
      if (tab && tab !== "purchase") {
        navigate("/login", { replace: true });
      } else if (activeTab !== "purchase") {
        setActiveTab("purchase");
      }
    } else {
      if (tab && tab !== activeTab) {
        setActiveTab(tab);
      } else if (!tab && activeTab !== "catalog") {
        setActiveTab("catalog");
      }
    }
  }, [location.search, isAdmin, activeTab, navigate]);

  // Catalog Form Change
  const handleFormChange = (field, value) => {
    setForm(prev => {
      const updated = { ...prev, [field]: value };
      if (field === "category" || field === "unit") {
        const cat = field === "category" ? value : prev.category;
        const unt = field === "unit" ? value : prev.unit;
        if (!showKgToggle(cat, unt)) {
          setPriceUnit("gm");
        }
        if (field === "category") {
          updated.sub_category = "";
        }
      }
      return updated;
    });
  };

  // Submit Catalog Product
  const handleSubmit = async (e) => {
    e.preventDefault();
    setMsg("");

    const purchaseInput = parseFloat(form.purchase_price_input) || 0;
    const marginPercentage = parseFloat(form.margin_percentage) || 0;

    const useKg = showKgToggle(form.category, form.unit) && priceUnit === "kg";
    const purchase_price_per_gm = useKg ? purchaseInput / 1000 : purchaseInput;

    // Calculate selling price based on purchase price and margin percentage (markup)
    const selling_price_per_gm = purchase_price_per_gm * (1 + (marginPercentage / 100));

    const payload = new FormData();
    payload.append("name", form.name);
    payload.append("hindi_name", form.hindi_name || "");
    payload.append("category", form.category);
    payload.append("sub_category", form.sub_category || "");
    payload.append("purchase_price_per_gm", purchase_price_per_gm);
    payload.append("selling_price_per_gm", selling_price_per_gm);
    payload.append("unit", form.unit);
    if (form.unit_id) payload.append("unit_id", form.unit_id);
    if (form.description) payload.append("description", form.description);
    payload.append("min_retail_qty", form.min_retail_qty || 0);
    payload.append("water_capacity_liters", form.water_capacity_liters || 0);
    payload.append("weighing_time_seconds", form.weighing_time_seconds || 0);
    payload.append("soaking_time_seconds", form.soaking_time_seconds || 0);
    payload.append("cutting_mode", form.cutting_mode || "PER_25G");
    payload.append("pieces_per_25g", form.pieces_per_25g || "");
    payload.append("time_per_piece_seconds", form.time_per_piece_seconds || "");
    payload.append("time_per_25g_seconds", form.time_per_25g_seconds || "");
    payload.append("drying_time_seconds", form.drying_time_seconds || 0);
    payload.append("drying_time_per_piece_seconds", form.drying_time_per_piece_seconds || 0);
    payload.append("drying_time_per_25g_seconds", form.drying_time_per_25g_seconds || 0);
    payload.append("margin_percentage", marginPercentage);
    payload.append("discount_percentage", form.discount_percentage || 0);
    payload.append("is_qty_double", form.is_qty_double);
    payload.append("is_package_active", form.is_package_active !== false);
    payload.append("waste_percentage", form.waste_percentage !== undefined && form.waste_percentage !== "" ? form.waste_percentage : 0);
    payload.append("closing_stock_usable_percentage", form.closing_stock_usable_percentage !== undefined && form.closing_stock_usable_percentage !== "" ? form.closing_stock_usable_percentage : 100);

    if (form.image) {
      payload.append("image", form.image);
    }

    try {
      if (editing) {
        await api.put(`/products/${editing}`, payload, { headers: { "Content-Type": "multipart/form-data" } });
        setMsg("✅ Product updated");
      } else {
        await api.post("/products", payload, { headers: { "Content-Type": "multipart/form-data" } });
        setMsg("✅ Product created");
      }
      setForm(emptyForm);
      setEditing(null);
      setPriceUnit("kg");
      fetchProducts();
      fetchStockSummary();
    } catch (err) {
      setMsg(`❌ ${err.response?.data?.message}`);
    }
  };

  const handleTogglePackageStatus = async (p) => {
    const nextVal = p.is_package_active === false ? true : false;
    try {
      await api.patch(`/products/${p.id}/package-status`, { is_package_active: nextVal });
      setMsg(`✅ Package status for "${p.name}" is now ${nextVal ? "ON (Available in Packages & Retail)" : "OFF (Available in Retail only)"}`);
      fetchProducts();
    } catch (err) {
      setMsg(`❌ Failed to update package status: ${err.response?.data?.message || err.message}`);
    }
  };

  const handleToggleStatus = async (p) => {
    if (!confirm(`Are you sure you want to ${p.status === "active" ? "disable" : "enable"} ${p.name}?`)) return;
    try {
      const newStatus = p.status === "active" ? "inactive" : "active";
      const payload = new FormData();
      payload.append("status", newStatus);
      await api.put(`/products/${p.id}`, payload, { headers: { "Content-Type": "multipart/form-data" } });
      setMsg(`✅ Product ${p.name} is now ${newStatus}`);
      fetchProducts();
      fetchStockSummary();
    } catch (err) {
      setMsg(`❌ Failed to update status: ${err.response?.data?.message || err.message}`);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm("Deactivate this product?")) return;
    try {
      await api.delete(`/products/${id}`);
      setMsg("✅ Product deactivated");
      fetchProducts();
      fetchStockSummary();
    } catch (err) {
      setMsg(`❌ ${err.response?.data?.message}`);
    }
  };

  const startEdit = (p) => {
    setEditing(p.id);
    const cat = p.category;
    const unt = p.unit;
    const canUseKg = showKgToggle(cat, unt);
    const mode = canUseKg ? "kg" : "gm";
    setPriceUnit(mode);

    const buyPrice = parseFloat(p.purchase_price_per_gm) || 0;
    const sellPrice = parseFloat(p.selling_price_per_gm) || 0;

    let uId = p.unit_id;
    if (!uId && unt) {
      const matchedUnit = unitsList.find(u => u.abbreviation === unt || u.name === unt);
      if (matchedUnit) uId = matchedUnit.id;
    }

    setForm({
      name: p.name,
      hindi_name: p.hindi_name || "",
      category: cat,
      sub_category: p.sub_category || "",
      purchase_price_input: buyPrice > 0
        ? (canUseKg ? (buyPrice * 1000).toFixed(2) : buyPrice)
        : "",
      margin_percentage: (p.default_margin_percentage && parseFloat(p.default_margin_percentage) !== 0)
        ? parseFloat(p.default_margin_percentage).toString()
        : (buyPrice > 0 ? (((sellPrice - buyPrice) / buyPrice) * 100).toFixed(1) : ""),
      unit: unt || "",
      unit_id: uId || "",
      description: p.description || "",
      min_retail_qty: p.min_retail_qty || "",
      water_capacity_liters: p.water_capacity_liters || "",
      weighing_time_seconds: p.weighing_time_seconds || 0,
      soaking_time_seconds: p.soaking_time_seconds || 0,
      cutting_mode: p.cutting_mode || "PER_25G",
      pieces_per_25g: p.pieces_per_25g || "",
      time_per_piece_seconds: p.time_per_piece_seconds || "",
      time_per_25g_seconds: p.time_per_25g_seconds || "",
      drying_time_seconds: p.drying_time_seconds || 0,
      drying_time_per_piece_seconds: p.drying_time_per_piece_seconds || 0,
      drying_time_per_25g_seconds: p.drying_time_per_25g_seconds || 0,
      image: null,
      existing_image_url: p.image_url || "",
      is_qty_double: p.is_qty_double || false,
      is_package_active: p.is_package_active !== false,
      discount_percentage: p.discount_percentage || "",
      waste_percentage: p.waste_percentage !== null && p.waste_percentage !== undefined ? p.waste_percentage : "",
      closing_stock_usable_percentage: p.closing_stock_usable_percentage !== null && p.closing_stock_usable_percentage !== undefined ? p.closing_stock_usable_percentage : "100"
    });
    topRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const calculateActualAvg = (productId, productName, unit) => {
    const logs = purchaseLogs.filter(log => log.product_id === productId);
    if (logs.length === 0) {
      alert(`No purchase logs found for ${productName}.`);
      return;
    }
    const totalAmount = logs.reduce((sum, log) => sum + parseFloat(log.total_amount), 0);
    const totalQty = logs.reduce((sum, log) => sum + parseFloat(log.quantity), 0);
    const avgPerBase = totalAmount / totalQty;

    alert(`Actual Average Cost for ${productName}:\n₹${avgPerBase.toFixed(2)} per ${unit === 'piece' ? 'pc' : 'kg/L'}\n(Based on ${totalQty.toFixed(2)} total quantity and ₹${totalAmount.toFixed(2)} total cost)`);
  };

  // Submit Purchase Entry (Worker logs weight; Admin can log weight or weight+price)
  const handlePurchaseSubmit = async (e) => {
    e.preventDefault();
    setMsg("");
    setSubmittingPurchase(true);

    try {
      const productObj = products.find(p => p.id === parseInt(purchaseForm.product_id));
      const curCat = (productObj?.category || '').toLowerCase();
      const curUnit = (productObj?.unit || '').toLowerCase().trim();
      const isWaterOrPiece = curCat === 'water' || curUnit === 'piece' || curUnit === 'pcs' || curUnit === 'pc';
      const isGm = !isWaterOrPiece && (curUnit === 'gm' || curUnit === 'ml');

      let qty = parseFloat(purchaseForm.quantity);
      if (isGm) {
        qty = qty / 1000;
      }

      const total = parseFloat(purchaseForm.total_price);
      // Calculate per base unit price (per kg or per piece) if entered by admin
      let calculated_purchase_price = 0;
      if (qty > 0 && !isNaN(total) && total > 0) {
        calculated_purchase_price = total / qty;
      }

      await api.post("/products/purchase", {
        product_id: parseInt(purchaseForm.product_id),
        quantity: qty,
        purchase_price_per_kg: calculated_purchase_price
      });

      setMsg(isAdmin && calculated_purchase_price > 0 
        ? "✅ Purchase entry logged and stock updated!" 
        : (isWaterOrPiece 
            ? "✅ Product ke pcs log ho gaye aur stock update ho gaya! (Admin price add karega)"
            : "✅ Sabji ka wajan log ho gaya aur stock update ho gaya! (Admin price add karega)"));

      setCompletedDemands([...completedDemands, parseInt(purchaseForm.product_id)]);
      if (calculated_purchase_price > 0) {
        setPendingRetailPricing([...pendingRetailPricing, {
          product_id: purchaseForm.product_id,
          name: productObj ? productObj.name : "Unknown",
          calculated_purchase_price: calculated_purchase_price,
          margin_percentage: productObj?.default_margin_percentage ? productObj.default_margin_percentage.toString() : ""
        }]);
      }

      setPurchaseForm({
        product_id: "",
        quantity: "",
        total_price: ""
      });
      fetchPurchaseLogs();
      fetchDemands();
      if (isAdmin) fetchStockSummary();
    } catch (err) {
      setMsg(`❌ ${err.response?.data?.message || "Failed to log purchase"}`);
    } finally {
      setSubmittingPurchase(false);
    }
  };

  const handleOpenPriceModal = (product, log) => {
    const isWater = (product?.category || '').toLowerCase() === 'water';
    const isPiece = product?.unit === 'piece' || product?.unit === 'pcs' || product?.unit === 'pc';
    const isWaterOrPiece = isWater || isPiece;
    const isGm = !isWaterOrPiece && (product?.unit === 'gm' || product?.unit === 'ml');
    const qty = parseFloat(log?.quantity || 0);
    const displayQty = isGm ? `${qty / 1000} ${product?.unit === 'gm' ? 'kg' : 'L'}` : `${qty} pcs`;
    const qtyKg = isGm ? qty / 1000 : qty;
    setPriceModal({
      isOpen: true,
      logId: log.id,
      productId: product?.id,
      productName: product?.name || "Product",
      quantityDisplay: displayQty,
      quantityKg: qtyKg,
      unit: isWaterOrPiece ? 'piece' : (product?.unit || "gm"),
      totalPrice: log.total_amount && parseFloat(log.total_amount) > 0 ? String(log.total_amount) : "",
      submitting: false
    });
  };

  const handleSavePrice = async (e) => {
    e.preventDefault();
    if (!priceModal.totalPrice || parseFloat(priceModal.totalPrice) <= 0) {
      alert("Kripya valid total price enter karein");
      return;
    }
    setPriceModal(prev => ({ ...prev, submitting: true }));
    try {
      await api.put(`/products/purchase/${priceModal.logId}/price`, {
        total_price: parseFloat(priceModal.totalPrice)
      });
      setMsg("✅ Purchase price successfully update ho gaya!");
      setPriceModal({
        isOpen: false,
        logId: null,
        productId: null,
        productName: "",
        quantityDisplay: "",
        quantityKg: 0,
        unit: "gm",
        totalPrice: "",
        submitting: false
      });
      fetchPurchaseLogs();
      fetchDemands();
      if (isAdmin) fetchStockSummary();
    } catch (err) {
      alert(err.response?.data?.message || "Failed to update price");
    } finally {
      setPriceModal(prev => ({ ...prev, submitting: false }));
    }
  };

  const normalizeCat = (c) => (c || "").trim().toLowerCase().replace(/s$/, "").replace(/_/g, " ");

  const filteredProducts = products.filter(p => {
    const matchCategory = filterCategory === "all" ||
      (p.category || "").trim().toLowerCase() === filterCategory.trim().toLowerCase() ||
      normalizeCat(p.category) === normalizeCat(filterCategory);
    const matchStatus = statusFilter === "all" || p.status === statusFilter;
    const matchSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.hindi_name && p.hindi_name.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchCategory && matchStatus && matchSearch;
  });

  // Live preview values
  const purchaseInput = parseFloat(form.purchase_price_input) || 0;
  const marginPercentage = parseFloat(form.margin_percentage) || 0;
  const useKgMode = showKgToggle(form.category, form.unit) && priceUnit === "kg";

  const purchasePerGm = useKgMode ? purchaseInput / 1000 : purchaseInput;
  const purchasePerKg = useKgMode ? purchaseInput : purchaseInput * 1000;

  const sellingPerGm = purchasePerGm * (marginPercentage / 100);
  const sellingPerKg = purchasePerKg * (marginPercentage / 100);

  const profit = marginPercentage;

  const isWater = (form.category || "").toLowerCase().trim() === "water";
  const isPiece = (form.unit || "").toLowerCase().trim() === "piece" || (form.unit || "").toLowerCase().trim() === "pc";
  const priceLabel = isWater
    ? "Price per Bottle / Ltr (₹)"
    : isPiece
      ? "Price per Piece (₹)"
      : (form.unit && form.unit !== "gm" ? `Price / ${form.unit} (₹)` : `Price / ${priceUnit === "kg" ? "kg" : "gm"} (₹)`);

  // Helper for displaying quantity per unit (kg or count)
  const formatQuantity = (qtyInBase, unit) => {
    const qty = parseFloat(qtyInBase || 0);
    const u = (unit || '').toLowerCase().trim();
    if (u === 'gm' || u === 'g') {
      return `${(qty / 1000).toFixed(2)} kg`;
    }
    if (u === 'ml') {
      return `${(qty / 1000).toFixed(2)} L`;
    }
    return `${qty.toFixed(0)} ${unit || 'pcs'}`;
  };

  const getPricePerKgDisplay = (pricePerBase, unit) => {
    const prc = parseFloat(pricePerBase || 0);
    const u = (unit || '').toLowerCase().trim();
    if (u === 'gm' || u === 'g') {
      return `₹${(prc * 1000).toFixed(2)} / kg`;
    }
    if (u === 'ml') {
      return `₹${(prc * 1000).toFixed(2)} / L`;
    }
    return `₹${prc.toFixed(2)} / ${unit || 'pc'}`;
  };

  // Export Stock Demands to Excel
  const handleExportDemandsToExcel = () => {
    const pendingList = demands.filter(d => !completedDemands.includes(d.id));
    let itemsToExport = pendingList.length > 0 ? pendingList : demands;
    const q = demandSearch.trim().toLowerCase();
    if (q) {
      itemsToExport = itemsToExport.filter(d =>
        (d.name || "").toLowerCase().includes(q) ||
        String(d.id).includes(q) ||
        (d.unit || "").toLowerCase().includes(q)
      );
    }

    if (!itemsToExport || itemsToExport.length === 0) {
      alert(`No demand data found to export for ${demandDate || "the selected date"}.`);
      return;
    }

    const data = itemsToExport.map((d, index) => {
      const pkgQty = d.total_package_qty || 0;
      const rtlQty = d.total_retail_qty || 0;
      const retQty = d.total_return_qty || 0;
      const totalDemand = d.actual_demand !== undefined ? d.actual_demand : (pkgQty + rtlQty + retQty);
      const unitLower = (d.unit || "").toLowerCase().trim();
      const isGmOrMl = unitLower === "gm" || unitLower === "g" || unitLower === "ml";
      const matchingProduct = products.find(p => p.id === d.id);

      const closingStock = d.yesterday_closing_stock || 0;
      const usableClosing = d.usable_closing_stock !== undefined ? d.usable_closing_stock : closingStock;
      const wastePercent = d.waste_percentage !== undefined ? d.waste_percentage : (matchingProduct?.waste_percentage || 0);
      const usablePercent = d.closing_stock_usable_percentage !== undefined ? d.closing_stock_usable_percentage : (matchingProduct?.closing_stock_usable_percentage !== undefined ? matchingProduct.closing_stock_usable_percentage : 100);
      const demandWaste = d.demand_waste_qty || 0;
      const oldStockWaste = d.old_stock_waste_qty || 0;
      const totalEstimatedWaste = d.total_estimated_waste_qty || (demandWaste + oldStockWaste);
      const targetPurchase = d.target_purchase_qty !== undefined ? d.target_purchase_qty : Math.max(0, (totalDemand + demandWaste) - usableClosing);

      const fmt = (val) => isGmOrMl ? `${(val / 1000).toFixed(2)} ${unitLower === 'ml' ? 'L' : 'kg'} (${Math.round(val)}g)` : `${val} pcs`;

      const selectedDateStr = demandDate || new Date().toISOString().split('T')[0];
      const log = purchaseLogs.find(l => l.product_id === d.id && l.purchase_date && new Date(l.purchase_date).toISOString().split('T')[0] === selectedDateStr);
      let purchasedDisplay = "Not logged";
      if (log) {
        const pQty = parseFloat(log.quantity || 0);
        purchasedDisplay = isGmOrMl ? `${(pQty / 1000).toFixed(2)} ${unitLower === 'ml' ? 'L' : 'kg'} (${Math.round(pQty)}g)` : `${pQty} pcs`;
      }

      const workerProcessing = (isGmOrMl ? (totalDemand + demandWaste) : totalDemand);

      return {
        "S.No.": index + 1,
        "Product Name": d.name || "—",
        "Hindi Name": matchingProduct?.hindi_name || d.hindi_name || "—",
        "Unit": d.unit || "gm",
        "Customer Demand": fmt(totalDemand),
        "Waste %": `${wastePercent}%`,
        "Demand Waste": fmt(demandWaste),
        "Worker Processing Weight": fmt(workerProcessing),
        "Yesterday Closing Stock": fmt(closingStock),
        "Closing Usable %": `${usablePercent}%`,
        "Usable Old Stock": fmt(usableClosing),
        "Target Mandi Buy": fmt(targetPurchase),
        "Old Stock Waste": fmt(oldStockWaste),
        "Total Est. Waste": fmt(totalEstimatedWaste),
        "Purchased Qty": purchasedDisplay,
        "Status": !log ? "Pending Weight" : (parseFloat(log.purchase_price_per_kg || 0) > 0 ? "Completed" : "Awaiting Price")
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    worksheet["!cols"] = [
      { wch: 8 },   // S.No.
      { wch: 26 },  // Product Name
      { wch: 22 },  // Hindi Name
      { wch: 8 },   // Unit
      { wch: 18 },  // Customer Demand
      { wch: 10 },  // Waste %
      { wch: 16 },  // Demand Waste
      { wch: 22 },  // Worker Processing Weight
      { wch: 22 },  // Yesterday Closing Stock
      { wch: 16 },  // Closing Usable %
      { wch: 18 },  // Usable Old Stock
      { wch: 22 },  // Target Mandi Buy
      { wch: 16 },  // Old Stock Waste
      { wch: 18 },  // Total Est. Waste
      { wch: 18 },  // Purchased Qty
      { wch: 16 }   // Status
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Stock Demand");
    XLSX.writeFile(workbook, `Stock_Demand_${demandDate || "report"}.xlsx`);
  };

  // Export Stock Inventory Summary to Excel
  const handleExportStockSummaryToExcel = () => {
    const nonWater = stockSummary.filter(p => (p.category || '').toLowerCase().trim() !== 'water');
    const q = stockSearch.trim().toLowerCase();
    const itemsToExport = q
      ? nonWater.filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        String(p.id).includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.unit || '').toLowerCase().includes(q)
      )
      : nonWater;

    if (itemsToExport.length === 0) {
      alert("No stock inventory data found to export.");
      return;
    }

    const data = itemsToExport.map((p, idx) => ({
      "S.No.": idx + 1,
      "Product ID": p.id,
      "Product Name": p.name,
      "Category": p.category || "—",
      "Previous Day Qty": formatQuantity(p.yesterday_purchased_qty, p.unit),
      "Total Purchased Qty": formatQuantity(p.total_purchased_qty, p.unit),
      "Total Sold Qty": formatQuantity(p.total_sold_qty, p.unit),
      "Current Remaining Stock": formatQuantity(p.current_stock, p.unit),
      "Avg Buy Rate": getPricePerKgDisplay(p.purchase_price_per_gm, p.unit),
      "Avg Sell Rate": getPricePerKgDisplay(p.selling_price_per_gm, p.unit),
      "Status": parseFloat(p.current_stock || 0) > 0 ? "In Stock" : "Out of Stock"
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    worksheet["!cols"] = [
      { wch: 8 },
      { wch: 12 },
      { wch: 24 },
      { wch: 16 },
      { wch: 18 },
      { wch: 20 },
      { wch: 16 },
      { wch: 24 },
      { wch: 20 },
      { wch: 20 },
      { wch: 14 }
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Stock Inventory");
    XLSX.writeFile(workbook, `Stock_Inventory_${stockStartDate}_to_${stockEndDate}.xlsx`);
  };

  // Export Purchase Logs to Excel
  const handleExportPurchaseLogsToExcel = () => {
    const filtered = purchaseLogs.filter(log => (logCategory === 'water' ? (log.Product?.category || '').toLowerCase().trim() === 'water' : (log.Product?.category || '').toLowerCase().trim() !== 'water'));
    const q = logSearch.trim().toLowerCase();
    const itemsToExport = q
      ? filtered.filter(log => {
        const prodName = (log.Product?.name || '').toLowerCase();
        const prodCat = (log.Product?.category || '').toLowerCase();
        const prodUnit = (log.Product?.unit || '').toLowerCase();
        const logId = String(log.id);
        const prodId = String(log.product_id || log.Product?.id || '');
        return (
          prodName.includes(q) ||
          prodCat.includes(q) ||
          prodUnit.includes(q) ||
          logId.includes(q) ||
          prodId.includes(q)
        );
      })
      : filtered;

    if (itemsToExport.length === 0) {
      alert("No purchase logs found to export.");
      return;
    }

    const data = filtered.map((log, idx) => {
      const dateStr = new Date(log.purchase_date).toLocaleString("en-IN", {
        day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
      });
      return {
        "S.No.": idx + 1,
        "Purchase Date": dateStr,
        "Product Name": log.Product?.name || "Unknown Product",
        "Category": log.Product?.category || "—",
        "Quantity Purchased": formatQuantity(log.quantity, log.Product?.unit),
        "Purchase Price / Unit": `₹${parseFloat(log.purchase_price_per_kg).toFixed(2)} / ${log.Product?.unit === 'piece' ? 'pc' : 'kg/L'}`,
        "Total Paid Amount": `₹${parseFloat(log.total_amount).toFixed(2)}`
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    worksheet["!cols"] = [
      { wch: 8 },
      { wch: 22 },
      { wch: 24 },
      { wch: 16 },
      { wch: 20 },
      { wch: 22 },
      { wch: 18 }
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Purchase Logs");
    XLSX.writeFile(workbook, `Purchase_Logs_${logStartDate}_to_${logEndDate}.xlsx`);
  };

  if (loading) return <div className="flex items-center justify-center h-64 text-gray-600">Loading...</div>;

  return (
    <div ref={topRef} className="space-y-6 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="page-header">Products & Stock Inventory 🥦</h1>
          <p className="page-sub">Catalog and Stock Purchase logs management</p>
        </div>

        {/* Tab Buttons */}
        <div className="flex overflow-x-auto bg-gray-100 p-1 rounded-xl border border-gray-300 w-full md:w-fit whitespace-nowrap">
          {[
            { id: "catalog", label: "Product Catalog", icon: "🥦" },
            { id: "purchase", label: "Log Purchase", icon: "➕" },
            // { id: "retail_pricing", label: "Retail Pricing", icon: "🏷️" },
            { id: "stock", label: "Stock Inventory", icon: "📦" },
            { id: "logs", label: "Purchase Logs", icon: "📋" }
          ].filter(tab => isAdmin || tab.id === "purchase").map(tab => (
            <button
              key={tab.id}
              onClick={() => { setActiveTab(tab.id); setMsg(""); navigate(`?tab=${tab.id}`, { replace: true }); }}
              className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all ${activeTab === tab.id
                ? "bg-fresh-600 text-gray-900 shadow-md shadow-fresh-900/20"
                : "text-gray-600 hover:text-gray-900"
                }`}
            >
              <span>{tab.icon}</span>
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {msg && (
        <div className={`rounded-xl px-4 py-3 text-sm ${msg.startsWith("✅") ? "bg-fresh-100/30 text-fresh-600 border border-fresh-700/50" : "bg-red-900/30 text-red-600 border border-red-700/50"}`}>
          {msg}
        </div>
      )}

      {/* ─── TAB 1: CATALOG MANAGEMENT ───────────────────────────────── */}
      {activeTab === "catalog" && (
        <div className="space-y-6">
          {/* Form Card */}
          <div className="card">
            <h3 className="font-semibold text-gray-900 mb-5">{editing ? "Edit Product Details" : "Add New Product to System"}</h3>
            <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="label">Product Name</label>
                <input
                  className="input"
                  placeholder={isWater ? "Alkaline Health Water (Glass)" : "Tomato"}
                  value={form.name}
                  onChange={e => handleFormChange("name", e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="label">Hindi Name (Optional)</label>
                <input
                  className="input"
                  placeholder="e.g. टमाटर"
                  value={form.hindi_name || ""}
                  onChange={e => handleFormChange("hindi_name", e.target.value)}
                />
              </div>

              <div>
                <label className="label">Product Image (Optional)</label>
                {editing && form.existing_image_url && (
                  <div className="mb-2 flex items-center gap-3">
                    <img
                      src={`${import.meta.env.VITE_API_URL}${form.existing_image_url}`}
                      alt="Current Product"
                      className="h-12 w-12 object-cover rounded-lg border border-gray-200 shadow-sm"
                    />
                    <span className="text-xs text-gray-500 font-medium">Current Image</span>
                  </div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="block w-full text-sm text-gray-600
                    file:mr-4 file:py-2 file:px-4
                    file:rounded-md file:border-0
                    file:text-sm file:font-semibold
                    file:bg-gray-700 file:text-gray-900
                    hover:file:bg-gray-600
                    cursor-pointer bg-white border border-gray-300 rounded-lg p-1.5 focus:border-fresh-500 focus:outline-none transition-colors"
                  onChange={e => handleFormChange("image", e.target.files[0])}
                />
              </div>

              <div>
                <label className="label">Category</label>
                <select className="input" value={form.category} onChange={e => handleFormChange("category", e.target.value)}>
                  <option value="">Select Category</option>
                  {dbCategories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>

              <div>
                <label className="label">Sub-Category</label>
                <select
                  className="input"
                  value={form.sub_category}
                  onChange={e => handleFormChange("sub_category", e.target.value)}
                >
                  <option value="">Select Sub-Category</option>
                  {dbSubCategories
                    .filter(sc => {
                      const selectedCat = dbCategories.find(c => c.name === form.category);
                      return selectedCat && sc.category_id === selectedCat.id;
                    })
                    .map(sc => <option key={sc.id} value={sc.name}>{sc.name}</option>)
                  }
                </select>
              </div>

              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-1">
                  <label className="label mb-0">
                    {isWater ? "Avg Cost Price per Bottle (₹)" : isPiece ? "Avg Cost Price per Piece (₹)" : `Avg Cost ${priceLabel}`}
                  </label>
                  {showKgToggle(form.category, form.unit) && (
                    <div className="flex items-center bg-gray-100 rounded-lg p-0.5 border border-gray-300 w-fit">
                      <button
                        type="button"
                        onClick={() => {
                          if (priceUnit === "kg") {
                            const newPurchase = purchaseInput ? (purchaseInput / 1000).toFixed(4) : "";
                            setForm(f => ({ ...f, purchase_price_input: newPurchase }));
                          } else {
                            const newPurchase = purchaseInput ? (purchaseInput * 1000).toFixed(2) : "";
                            setForm(f => ({ ...f, purchase_price_input: newPurchase }));
                          }
                          setPriceUnit(p => p === "kg" ? "gm" : "kg");
                        }}
                        className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-all duration-200 ${priceUnit === "kg" ? "bg-fresh-600 text-gray-900" : "text-gray-600 hover:text-gray-900"}`}
                      >
                        /kg
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (priceUnit === "gm") return;
                          const newPurchase = purchaseInput ? (purchaseInput / 1000).toFixed(4) : "";
                          setForm(f => ({ ...f, purchase_price_input: newPurchase }));
                          setPriceUnit("gm");
                        }}
                        className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-all duration-200 ${priceUnit === "gm" ? "bg-gray-600 text-gray-900" : "text-gray-600 hover:text-gray-900"}`}
                      >
                        /gm
                      </button>
                    </div>
                  )}
                </div>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  className="input"
                  placeholder={useKgMode ? "e.g. 15 (per kg)" : "e.g. 0.015 (per gm)"}
                  value={form.purchase_price_input}
                  onChange={e => handleFormChange("purchase_price_input", e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="label">
                  Retail Margin Percentage (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  className="input"
                  placeholder="e.g. 10 (for 10% margin)"
                  value={form.margin_percentage}
                  onChange={e => handleFormChange("margin_percentage", e.target.value)}
                  required
                />
              </div>

              {/*
              <div>
                <label className="label">
                  Discount Percentage (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  className="input"
                  placeholder="e.g. 5 (for 5% discount)"
                  value={form.discount_percentage}
                  onChange={e => handleFormChange("discount_percentage", e.target.value)}
                />
              </div>
              */}

              <div>
                <label className="label">Unit</label>
                <select className="input" value={form.unit_id || ""} onChange={e => {
                  const selId = parseInt(e.target.value);
                  const selUnit = unitsList.find(u => u.id === selId);
                  if (selUnit) {
                    handleFormChange("unit_id", selUnit.id);
                    handleFormChange("unit", selUnit.abbreviation);
                  }
                }}>
                  <option value="" disabled>Select Unit</option>
                  {unitsList.map(u => <option key={u.id} value={u.id}>{u.name} ({u.abbreviation})</option>)}
                </select>
              </div>

              {!isWater && (
                <div>
                  <label className="label">Min Retail Qty ({form.unit})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="input"
                    placeholder="e.g. 0.5 (for 500gm)"
                    value={form.min_retail_qty}
                    onChange={e => handleFormChange("min_retail_qty", e.target.value)}
                  />
                  <div className="mt-3 flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="is_qty_double"
                      checked={form.is_qty_double}
                      onChange={e => handleFormChange("is_qty_double", e.target.checked)}
                      className="w-4 h-4 text-fresh-600 bg-gray-100 border-gray-300 rounded focus:ring-fresh-500 cursor-pointer"
                    />
                    <label htmlFor="is_qty_double" className="text-sm text-gray-700 font-medium cursor-pointer">
                      Restrict to Multiples (e.g. 500g, 1kg)
                    </label>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="is_package_active"
                      checked={form.is_package_active !== false}
                      onChange={e => handleFormChange("is_package_active", e.target.checked)}
                      className="w-4 h-4 text-purple-600 bg-gray-100 border-gray-300 rounded focus:ring-purple-500 cursor-pointer"
                    />
                    <label htmlFor="is_package_active" className="text-sm text-gray-700 font-medium cursor-pointer flex flex-wrap items-center gap-1.5">
                      <span>📦 Include in Subscription Packages (Package Status: ON)</span>
                      <span className="text-xs text-gray-400 font-normal">(Uncheck to turn OFF in Packages while keeping in Retail)</span>
                    </label>
                  </div>
                </div>
              )}

              {isWater && (
                <div>
                  <label className="label">Bottle Capacity (Liters)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    className="input"
                    placeholder="e.g. 2"
                    value={form.water_capacity_liters}
                    onChange={e => handleFormChange("water_capacity_liters", e.target.value)}
                    required={isWater}
                  />
                </div>
              )}

              {!isWater && (
                <div className="md:col-span-2 lg:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-amber-50/70 border border-amber-200/90 shadow-xs">
                  <div>
                    <label className="label text-xs font-bold text-amber-950 flex items-center gap-1.5">
                      <span>🗑️ Expected Waste (%)</span>
                      <span className="text-[10px] text-amber-700 font-normal">(Demand par expected waste, e.g. 10%)</span>
                    </label>
                    <div className="relative mt-1">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        className="input bg-white pr-8"
                        placeholder="e.g. 10"
                        value={form.waste_percentage}
                        onChange={e => handleFormChange("waste_percentage", e.target.value)}
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-semibold text-xs">%</span>
                    </div>
                    <p className="text-[11px] text-amber-800 mt-1">
                      Target purchase calculate karte samay total demand me ye % judega.
                    </p>
                  </div>

                  <div>
                    <label className="label text-xs font-bold text-amber-950 flex items-center gap-1.5">
                      <span>📦 Closing Stock Usable (%)</span>
                      <span className="text-[10px] text-amber-700 font-normal">(Kal ke bache batch ka kitna % use hoga, e.g. 75%)</span>
                    </label>
                    <div className="relative mt-1">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        className="input bg-white pr-8"
                        placeholder="e.g. 75 (Default 100%)"
                        value={form.closing_stock_usable_percentage}
                        onChange={e => handleFormChange("closing_stock_usable_percentage", e.target.value)}
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-semibold text-xs">%</span>
                    </div>
                    <p className="text-[11px] text-amber-800 mt-1">
                      Kal ke closing stock ka sirf itna % use hoga, baki waste me count hoga.
                    </p>
                  </div>
                </div>
              )}

              <div className="md:col-span-2 lg:col-span-3">
                <label className="label">Product Description</label>
                <textarea
                  className="input min-h-[80px]"
                  placeholder="Enter product description, benefits, etc."
                  value={form.description}
                  onChange={e => handleFormChange("description", e.target.value)}
                />
              </div>

              {/* Time Fields */}
              {!isWater && (
                <div className="md:col-span-2 lg:col-span-3 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 pt-4 pb-4 border-y border-gray-200 mt-4 bg-gray-50 px-4 rounded-xl shadow-inner">
                  <div className="col-span-2 md:col-span-4 lg:col-span-7 mb-2">
                    <h4 className="text-sm font-bold text-gray-800">Batch Processing Time Config</h4>
                  </div>

                  <div>
                    <label className="label text-[11px] mb-1">Weighing (sec)</label>
                    <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 60"
                      value={form.weighing_time_seconds} onChange={e => handleFormChange("weighing_time_seconds", e.target.value)} />
                  </div>
                  <div>
                    <label className="label text-[11px] mb-1">Soaking (sec)</label>
                    <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 600"
                      value={form.soaking_time_seconds} onChange={e => handleFormChange("soaking_time_seconds", e.target.value)} />
                  </div>
                  <div>
                    <label className="label text-[11px] mb-1">Cutting Mode</label>
                    <select className="input text-sm p-1.5" value={form.cutting_mode} onChange={e => handleFormChange("cutting_mode", e.target.value)}>
                      <option value="PER_25G">Per 25g (Weight)</option>
                      <option value="PER_PIECE">Per Piece</option>
                    </select>
                  </div>

                  {form.cutting_mode === 'PER_25G' && (
                    <div>
                      <label className="label text-[11px] mb-1" title="Time to cut 25g in seconds">Cut Time/25g (sec)</label>
                      <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 10"
                        value={form.time_per_25g_seconds} onChange={e => handleFormChange("time_per_25g_seconds", e.target.value)} />
                    </div>
                  )}

                  {form.cutting_mode === 'PER_PIECE' && (
                    <>
                      <div>
                        <label className="label text-[11px] mb-1">Pieces per 25g</label>
                        <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 0.25 (1/4th)"
                          value={form.pieces_per_25g} onChange={e => handleFormChange("pieces_per_25g", e.target.value)} />
                      </div>
                      <div>
                        <label className="label text-[11px] mb-1">Time per Piece (sec)</label>
                        <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 5"
                          value={form.time_per_piece_seconds} onChange={e => handleFormChange("time_per_piece_seconds", e.target.value)} />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="label text-[11px] mb-1">Drying (Machine sec)</label>
                    <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 300"
                      value={form.drying_time_seconds} onChange={e => handleFormChange("drying_time_seconds", e.target.value)} />
                  </div>
                  <div>
                    <label className="label text-[11px] mb-1">Drying (Piece sec)</label>
                    <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 10"
                      value={form.drying_time_per_piece_seconds} onChange={e => handleFormChange("drying_time_per_piece_seconds", e.target.value)} />
                  </div>
                  <div>
                    <label className="label text-[11px] mb-1">Drying (25g sec)</label>
                    <input type="number" step="any" min="0" className="input text-sm p-1.5" placeholder="e.g. 15"
                      value={form.drying_time_per_25g_seconds} onChange={e => handleFormChange("drying_time_per_25g_seconds", e.target.value)} />
                  </div>
                </div>
              )}



              <div className="md:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-4 pt-3">
                <button type="submit" className="btn-primary px-8">
                  {editing ? "Update Catalog Details" : "Create Product in Catalog"}
                </button>
                {editing && (
                  <button
                    type="button"
                    onClick={() => { setEditing(null); setForm(emptyForm); setPriceUnit("kg"); }}
                    className="btn-secondary"
                  >
                    Cancel
                  </button>
                )}
                {profit && (
                  <span className="text-fresh-600 text-sm">
                    Est. Profit margin: <strong>{profit}%</strong>
                  </span>
                )}
              </div>
            </form>
          </div>

          {/* Table Card */}
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4 pb-4 border-b border-gray-200">
              <h3 className="font-semibold text-gray-900">Catalog Products ({filteredProducts.length})</h3>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  placeholder="Search products..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-fresh-500 focus:border-fresh-500 outline-none w-full sm:w-48"
                />

                <div className="flex items-center bg-gray-100 rounded-lg p-1 border border-gray-200">
                  <button
                    onClick={() => setStatusFilter("all")}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${statusFilter === "all" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
                  >All</button>
                  <button
                    onClick={() => setStatusFilter("active")}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${statusFilter === "active" ? "bg-green-100 text-green-700 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
                  >Active</button>
                  <button
                    onClick={() => setStatusFilter("inactive")}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${statusFilter === "inactive" ? "bg-red-100 text-red-700 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
                  >Disabled</button>
                </div>

                <div className="flex flex-wrap gap-1 bg-gray-50 p-1 rounded-xl border border-gray-200">
                  <button
                    type="button"
                    onClick={() => setFilterCategory("all")}
                    className={`px-3 py-1.5 text-xs font-semibold capitalize rounded-lg transition-all ${filterCategory === "all" ? "bg-fresh-600 text-gray-900" : "text-gray-600 hover:text-gray-900"}`}
                  >
                    All Cats
                  </button>
                  {dbCategories.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setFilterCategory(c.name)}
                      className={`px-3 py-1.5 text-xs font-semibold capitalize rounded-lg transition-all ${filterCategory === c.name ? "bg-fresh-600 text-gray-900" : "text-gray-600 hover:text-gray-900"}`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="table-header">
                    <th className="text-left p-3 rounded-tl-xl">Name</th>
                    <th className="text-left p-3">Category</th>
                    <th className="text-right p-3">Avg Cost Price</th>
                    <th className="text-right p-3">Default Sell Price</th>
                    <th className="text-right p-3">Margin</th>
                    <th className="text-center p-3">Waste %</th>
                    <th className="text-center p-3">Closing Usable %</th>
                    {/* <th className="text-right p-3">Discount</th> */}
                    <th className="text-center p-3">Qty Double</th>
                    <th className="text-right p-3">Base Unit</th>
                    <th className="text-center p-3">Package Status</th>
                    <th className="text-center p-3">Status</th>
                    <th className="text-right p-3 rounded-tr-xl">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map(p => {
                    const margin = p.selling_price_per_gm && p.purchase_price_per_gm
                      ? (((p.selling_price_per_gm - p.purchase_price_per_gm) / p.purchase_price_per_gm) * 100).toFixed(1)
                      : "—";

                    return (
                      <tr key={p.id} className="table-row">
                        <td
                          className="p-3 text-gray-900 font-medium cursor-pointer hover:bg-gray-50 transition-colors"
                          onClick={() => handleOpenProductStats(p)}
                          title="Click to view purchase history graph"
                        >
                          <div className="flex items-center gap-3">
                            {p.image_url ? (
                              <img src={`${import.meta.env.VITE_API_URL}${p.image_url}`} alt={p.name} className="w-10 h-10 rounded-lg object-cover border border-gray-200 shadow-sm" />
                            ) : (
                              <div className="w-10 h-10 rounded-lg bg-gray-50 border border-gray-200 flex items-center justify-center text-lg shadow-sm">🥦</div>
                            )}
                            <div>
                              <span>{p.name}</span>
                              {p.hindi_name && <span className="text-gray-500 font-normal ml-1">({p.hindi_name})</span>}
                            </div>
                          </div>
                        </td>
                        <td className="p-3"><span className="badge-blue badge">{p.category}</span></td>
                        <td className="p-3 text-right">
                          <p className="text-gray-700 font-semibold">{getPricePerKgDisplay(p.purchase_price_per_gm, p.unit)}</p>

                          {p.PurchaseLogs && p.PurchaseLogs.length >= 2 && (() => {
                            const latestPrice = parseFloat(p.PurchaseLogs[0].purchase_price_per_kg);
                            const prevPrice = parseFloat(p.PurchaseLogs[1].purchase_price_per_kg);
                            const diff = latestPrice - prevPrice;
                            const isUp = diff > 0;
                            const isDown = diff < 0;

                            if (!isUp && !isDown) return null;

                            return (
                              <div className="flex items-center justify-end gap-1 font-bold text-[11px] mt-1">
                                {isUp && <span className="text-green-500 flex items-center">↑ ₹{Math.abs(diff).toFixed(2)}</span>}
                                {isDown && <span className="text-red-500 flex items-center">↓ ₹{Math.abs(diff).toFixed(2)}</span>}
                              </div>
                            );
                          })()}

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              calculateActualAvg(p.id, p.name, p.unit);
                            }}
                            className="mt-1 px-2 py-0.5 text-[10px] bg-gray-100 text-blue-400 rounded hover:bg-gray-700 transition-colors"
                          >
                            📊 Check Actual Avg
                          </button>
                        </td>
                        <td className="p-3 text-right">
                          <p className="text-gray-900 font-semibold">{getPricePerKgDisplay(p.selling_price_per_gm, p.unit)}</p>
                          <p className="text-gray-500 text-[10px]">₹{p.selling_price_per_gm} / {p.unit}</p>
                        </td>
                        <td className="p-3 text-right text-fresh-600">{margin}%</td>
                        <td className="p-3 text-center">
                          {p.waste_percentage !== null && p.waste_percentage !== undefined && parseFloat(p.waste_percentage) > 0 ? (
                            <span className="px-2 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded text-[11px] font-bold">
                              {parseFloat(p.waste_percentage)}%
                            </span>
                          ) : (
                            <span className="text-gray-400 text-xs">0%</span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          {p.closing_stock_usable_percentage !== null && p.closing_stock_usable_percentage !== undefined ? (
                            <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[11px] font-bold">
                              {parseFloat(p.closing_stock_usable_percentage)}%
                            </span>
                          ) : (
                            <span className="text-gray-400 text-xs">100%</span>
                          )}
                        </td>
                        {/* <td className="p-3 text-right text-orange-500">{p.discount_percentage && parseFloat(p.discount_percentage) > 0 ? `${parseFloat(p.discount_percentage)}%` : '—'}</td> */}
                        <td className="p-3 text-center">
                          {p.is_qty_double ? (
                            <span className="px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded text-[10px] font-bold">YES</span>
                          ) : (
                            <span className="px-2 py-0.5 bg-gray-100 text-gray-500 rounded text-[10px] font-bold">NO</span>
                          )}
                        </td>
                        <td className="p-3 text-right text-gray-500">{p.unit}</td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleTogglePackageStatus(p)}
                            title={`Click to turn ${p.is_package_active === false ? "ON" : "OFF"} Package availability`}
                            className={`px-2.5 py-1 text-[10px] font-bold rounded-full uppercase tracking-wider transition-all shadow-sm ${p.is_package_active !== false
                              ? "bg-purple-100 text-purple-700 hover:bg-purple-200 border border-purple-200"
                              : "bg-gray-100 text-gray-500 hover:bg-gray-200 border border-gray-300"
                              }`}
                          >
                            {p.is_package_active !== false ? "📦 In Package: ON" : "🚫 In Package: OFF"}
                          </button>
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => handleToggleStatus(p)}
                            title={`Click to ${p.status === "active" ? "disable" : "enable"}`}
                            className={`px-3 py-1 text-[10px] font-bold rounded-full uppercase tracking-wider transition-all shadow-sm ${p.status === "active"
                              ? "bg-green-100 text-green-700 hover:bg-green-200 border border-green-200"
                              : "bg-red-100 text-red-700 hover:bg-red-200 border border-red-200"
                              }`}
                          >
                            {p.status === "active" ? "Active" : "Disabled"}
                          </button>
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button onClick={() => startEdit(p)} className="text-xs text-fresh-600 hover:text-fresh-700 font-medium">Edit</button>
                            <button onClick={() => handleToggleStatus(p)} className={`text-xs font-medium ${p.status === "active" ? "text-red-600 hover:text-red-400" : "text-green-600 hover:text-green-400"}`}>
                              {p.status === "active" ? "Disable" : "Enable"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ─── TAB 2: LOG STOCK PURCHASE ───────────────────────────────── */}
      {activeTab === "purchase" && (
        <div className="card">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
            <div>
              <h3 className="font-semibold text-gray-900 mb-2">Stock Demand List & Purchase Entry</h3>
              <p className="text-gray-600 text-xs">
                {isAdmin
                  ? "Worker mandi se laye huye maal ka total wajan (quantity) enter karega, aur Admin yahan total price enter karega."
                  : "Mandi se kharidi gayi sabji ka total wajan (quantity) yahan enter karein. Total price admin baad me enter karega."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {/* Demand Product Search */}
              <div className="relative min-w-[200px] max-w-xs">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                <input
                  type="text"
                  value={demandSearch}
                  onChange={(e) => setDemandSearch(e.target.value)}
                  placeholder="Search products in demand..."
                  className="w-full pl-10 pr-8 py-1.5 text-sm bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-500 text-gray-800 placeholder-gray-400 shadow-sm"
                />
                {demandSearch && (
                  <button
                    type="button"
                    onClick={() => setDemandSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                    title="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 bg-gray-50 p-1.5 rounded-xl border border-gray-200">
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider pl-2">Filter Date:</label>
                <input
                  type="date"
                  value={demandDate}
                  onChange={(e) => setDemandDate(e.target.value)}
                  className="input py-1 px-2 text-sm bg-white"
                />
              </div>
              <button
                type="button"
                onClick={handleExportDemandsToExcel}
                className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-medium px-3.5 py-2 rounded-xl text-sm transition-all shadow-sm shadow-emerald-600/20 cursor-pointer"
                title="Download Stock Demand Excel Sheet"
              >
                <Download size={16} />
                <span>Export to Excel</span>
              </button>
            </div>
          </div>

          {(() => {
            const selectedDateStr = demandDate || new Date().toISOString().split('T')[0];
            const dateLogs = purchaseLogs.filter(log => {
              if (!log.purchase_date) return false;
              return new Date(log.purchase_date).toISOString().split('T')[0] === selectedDateStr;
            });

            const getProductLog = (prodId) => dateLogs.find(l => l.product_id === prodId);

            const getLogStatus = (log) => {
              if (!log) return "pending_weight";
              const hasPrice = log.has_price || (parseFloat(log.total_amount || 0) > 0 || parseFloat(log.purchase_price_per_kg || 0) > 0);
              if (!hasPrice) return "awaiting_price";
              return "completed";
            };

            const pendingWeightCount = demands.filter(d => getLogStatus(getProductLog(d.id)) === "pending_weight").length;
            const awaitingPriceCount = demands.filter(d => getLogStatus(getProductLog(d.id)) === "awaiting_price").length;
            const completedCount = demands.filter(d => getLogStatus(getProductLog(d.id)) === "completed").length;

            const q = demandSearch.trim().toLowerCase();
            const filtered = demands.filter(d => {
              const log = getProductLog(d.id);
              const status = getLogStatus(log);
              if (demandStatusFilter !== "all" && status !== demandStatusFilter) return false;
              if (!q) return true;
              return (
                (d.name || "").toLowerCase().includes(q) ||
                String(d.id).includes(q) ||
                (d.unit || "").toLowerCase().includes(q)
              );
            });

            return (
              <>
                {/* Status Filter Tabs */}
                <div className="flex gap-2 mb-4 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setDemandStatusFilter("all")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${demandStatusFilter === "all" ? "bg-fresh-600 text-white shadow-xs" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                  >
                    All Demands ({demands.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemandStatusFilter("pending_weight")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${demandStatusFilter === "pending_weight" ? "bg-gray-800 text-white shadow-xs" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                  >
                    ⏳ Pending Weight ({pendingWeightCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemandStatusFilter("awaiting_price")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${demandStatusFilter === "awaiting_price" ? "bg-amber-600 text-white shadow-xs" : "bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200"}`}
                  >
                    ⚠️ Awaiting Admin Price ({awaitingPriceCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemandStatusFilter("completed")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${demandStatusFilter === "completed" ? "bg-emerald-600 text-white shadow-xs" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"}`}
                  >
                    ✓ Completed ({completedCount})
                  </button>
                </div>

                <div className="overflow-x-auto mb-8">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="table-header">
                        <th className="text-left p-3 rounded-tl-xl">Product</th>
                        <th className="text-right p-3">Customer Demand</th>
                        <th className="text-center p-3">Est. Waste</th>
                        <th className="text-center p-3 bg-amber-50 text-amber-900 font-bold border-x border-amber-200">Worker Processing Wt.</th>
                        <th className="text-center p-3">Closing Stock (Usable)</th>
                        <th className="text-center p-3 bg-emerald-50 text-emerald-800 font-bold">Target Mandi Buy</th>
                        <th className="text-center p-3">Purchased Qty / Weight</th>
                        <th className="text-center p-3">Status</th>
                        {isAdmin && <th className="text-right p-3">Purchase Price</th>}
                        <th className="text-right p-3 rounded-tr-xl">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {demands.length === 0 ? (
                        <tr>
                          <td colSpan={isAdmin ? "10" : "9"} className="text-center py-6 text-gray-500">No stock demand found for {selectedDateStr}.</td>
                        </tr>
                      ) : filtered.length === 0 ? (
                        <tr>
                          <td colSpan={isAdmin ? "10" : "9"} className="text-center py-6 text-gray-500">
                            No items found matching the selected filter.
                          </td>
                        </tr>
                      ) : (
                        filtered.map(d => {
                          const matchingProduct = products.find(p => p.id === d.id);
                          const cat = (d.category || matchingProduct?.category || '').toLowerCase();
                          const u = (d.unit || matchingProduct?.unit || '').toLowerCase().trim();
                          const isWater = cat === 'water';
                          const isPiece = u === 'piece' || u === 'pcs' || u === 'pc';
                          const isWaterOrPiece = isWater || isPiece;
                          const isGm = !isWaterOrPiece && (u === 'gm' || u === 'ml');

                          const totalQty = (d.total_package_qty || 0) + (d.total_retail_qty || 0) + (d.total_return_qty || 0);
                          const rawDemand = d.actual_demand !== undefined ? d.actual_demand : totalQty;

                          const wastePct = d.waste_percentage !== undefined ? d.waste_percentage : (matchingProduct?.waste_percentage || 0);
                          const usablePct = d.closing_stock_usable_percentage !== undefined ? d.closing_stock_usable_percentage : (matchingProduct?.closing_stock_usable_percentage !== undefined ? matchingProduct.closing_stock_usable_percentage : 100);

                          const closingStock = d.yesterday_closing_stock || 0;
                          const usableClosing = d.usable_closing_stock !== undefined ? d.usable_closing_stock : (closingStock * (usablePct / 100));
                          const demandWaste = d.demand_waste_qty !== undefined ? d.demand_waste_qty : (rawDemand * (wastePct / 100));
                          const oldStockWaste = d.old_stock_waste_qty !== undefined ? d.old_stock_waste_qty : Math.max(0, closingStock - usableClosing);
                          const totalEstimatedWaste = d.total_estimated_waste_qty !== undefined ? d.total_estimated_waste_qty : (demandWaste + oldStockWaste);
                          const targetPurchase = d.target_purchase_qty !== undefined ? d.target_purchase_qty : Math.max(0, (rawDemand + demandWaste) - usableClosing);
                          const workerProcessingWeight = (!isWater && wastePct > 0) ? (rawDemand + demandWaste) : rawDemand;

                          const displayUnit = isGm ? (u === 'gm' ? 'kg' : 'L') : 'pcs';

                          const formatQtyDisplay = (valInBase) => {
                            if (isGm) {
                              const inKg = (valInBase / 1000).toFixed(2);
                              return `${inKg} ${displayUnit}`;
                            }
                            return `${valInBase} pcs`;
                          };

                          const log = getProductLog(d.id);
                          const status = getLogStatus(log);

                          let purchasedWeightDisplay = "-";
                          if (log) {
                            const pQty = parseFloat(log.quantity || 0);
                            purchasedWeightDisplay = isGm ? `${(pQty / 1000).toFixed(2)} ${displayUnit}` : `${pQty} pcs`;
                          }

                          return (
                            <tr key={d.id} className="table-row">
                              <td className="p-3 text-gray-900 font-medium">
                                <div>
                                  <span className="font-semibold text-gray-900">{d.name}</span>
                                  {(d.hindi_name || matchingProduct?.hindi_name) && (
                                    <span className="text-gray-500 text-xs ml-1">({d.hindi_name || matchingProduct?.hindi_name})</span>
                                  )}
                                </div>
                              </td>
                              <td
                                className="p-3 text-right font-bold text-blue-600 cursor-pointer hover:underline"
                                title="Click to view customer demand breakdown"
                                onClick={() => setSelectedDemand(d)}
                              >
                                <div>{formatQtyDisplay(rawDemand)}</div>
                                {isGm && <span className="text-[10px] text-gray-400 block font-normal">({Math.round(rawDemand)}g)</span>}
                              </td>
                              <td className="p-3 text-center">
                                {totalEstimatedWaste > 0 ? (
                                  <div className="text-xs">
                                    <span className="font-semibold text-amber-700">{formatQtyDisplay(totalEstimatedWaste)}</span>
                                    <div className="text-[10px] text-gray-500">
                                      +{formatQtyDisplay(demandWaste)} ({wastePct}% dem)
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-gray-400 text-xs">0%</span>
                                )}
                              </td>
                              <td className="p-3 text-center bg-amber-50/70 border-x border-amber-200/80">
                                <div className="inline-block px-2.5 py-1 bg-amber-100 text-amber-950 border border-amber-300 rounded-lg shadow-2xs font-extrabold text-sm" title="Worker cuts and processes this full weight">
                                  {formatQtyDisplay(workerProcessingWeight)}
                                </div>
                                {isGm && (
                                  <span className="text-[10px] text-amber-800 block font-medium mt-0.5">
                                    ({Math.round(workerProcessingWeight)}g)
                                  </span>
                                )}
                              </td>
                              <td className="p-3 text-center">
                                {closingStock > 0 ? (
                                  <div className="text-xs">
                                    <span className="font-semibold text-gray-800">{formatQtyDisplay(closingStock)}</span>
                                    <div className="text-[10px] text-indigo-700 font-medium">
                                      Usable: {formatQtyDisplay(usableClosing)} ({usablePct}%)
                                    </div>
                                    {oldStockWaste > 0 && (
                                      <div className="text-[10px] text-rose-500">
                                        Old waste: {formatQtyDisplay(oldStockWaste)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-gray-400 text-xs">0 (Nil)</span>
                                )}
                              </td>
                              <td className="p-3 text-center bg-emerald-50/70 border-x border-emerald-100">
                                <div className="inline-block px-2.5 py-1 bg-emerald-100/90 text-emerald-900 border border-emerald-300 rounded-lg shadow-2xs font-extrabold text-sm" title="Admin Mandi Purchase Target">
                                  {formatQtyDisplay(targetPurchase)}
                                </div>
                                {isGm && (
                                  <span className="text-[10px] text-emerald-700 block font-medium mt-0.5">
                                    ({Math.round(targetPurchase)}g)
                                  </span>
                                )}
                              </td>
                              <td className="p-3 text-center">
                                {log ? (
                                  <span className="font-semibold text-gray-900 bg-gray-100 px-2.5 py-1 rounded-lg">
                                    {purchasedWeightDisplay}
                                  </span>
                                ) : (
                                  <span className="text-gray-400 italic text-xs">Not logged</span>
                                )}
                              </td>
                              <td className="p-3 text-center">
                                {status === "pending_weight" && (
                                  <span className="text-[11px] font-semibold bg-gray-100 text-gray-600 px-2.5 py-1 rounded-full border border-gray-200">
                                    {isWaterOrPiece ? "⏳ Pending Pcs" : "⏳ Pending Weight"}
                                  </span>
                                )}
                                {status === "awaiting_price" && (
                                  <span className="text-[11px] font-semibold bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full border border-amber-200">
                                    ⚠️ Awaiting Price
                                  </span>
                                )}
                                {status === "completed" && (
                                  <span className="text-[11px] font-semibold bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-full border border-emerald-200">
                                    ✓ Completed
                                  </span>
                                )}
                              </td>
                              {isAdmin && (
                                <td className="p-3 text-right">
                                  {log && (parseFloat(log.total_amount || 0) > 0 || parseFloat(log.purchase_price_per_kg || 0) > 0) ? (
                                    <div>
                                      <span className="font-bold text-emerald-700">₹{parseFloat(log.total_amount).toFixed(2)}</span>
                                      <span className="text-[10px] text-gray-500 block">(₹{parseFloat(log.purchase_price_per_kg).toFixed(2)}/{isWaterOrPiece ? 'pc' : (isGm ? 'kg' : 'pc')})</span>
                                    </div>
                                  ) : log ? (
                                    <span className="text-amber-600 font-medium text-xs italic">Awaiting price</span>
                                  ) : (
                                    <span className="text-gray-400">-</span>
                                  )}
                                </td>
                              )}
                              <td className="p-3 text-right">
                                {status === "pending_weight" && (
                                  <button
                                    onClick={() => {
                                      setPurchaseForm({
                                        product_id: d.id,
                                        quantity: isGm ? Math.round(targetPurchase) : targetPurchase,
                                        total_price: ""
                                      });
                                    }}
                                    className="bg-red-600 hover:bg-red-700 text-white font-semibold py-1.5 px-3 rounded-lg text-xs shadow-xs transition-colors cursor-pointer"
                                  >
                                    {isAdmin ? (isWaterOrPiece ? "Log Pcs" : "Log Weight") : (isWaterOrPiece ? "Submit Pcs" : "Submit Weight")}
                                  </button>
                                )}
                                {status === "awaiting_price" && (
                                  <div className="flex items-center justify-end gap-1.5">
                                    {isAdmin ? (
                                      <button
                                        onClick={() => handleOpenPriceModal(matchingProduct, log)}
                                        className="bg-orange-500 hover:bg-orange-600 text-white font-semibold py-1.5 px-3 rounded-lg text-xs border border-orange-500 flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
                                      >
                                        <span>₹ Enter Price</span>
                                      </button>
                                    ) : (
                                      <span className="text-xs text-orange-700 font-semibold bg-orange-50 px-2.5 py-1 rounded-lg border border-orange-200">
                                        Price Pending
                                      </span>
                                    )}
                                    <button
                                      onClick={() => {
                                        const pQty = parseFloat(log.quantity || 0);
                                        setPurchaseForm({
                                          product_id: d.id,
                                          quantity: isGm ? pQty : pQty,
                                          total_price: ""
                                        });
                                      }}
                                      className="btn-secondary py-1 px-2 text-xs"
                                      title={isWaterOrPiece ? "Edit Pcs" : "Edit Weight"}
                                    >
                                      ✏️
                                    </button>
                                  </div>
                                )}
                                {status === "completed" && (
                                  <div className="flex items-center justify-end gap-2">
                                    <span className="bg-emerald-600 text-white font-semibold py-1 px-2.5 rounded-lg text-xs shadow-xs inline-flex items-center gap-1">
                                      ✓ Done
                                    </span>
                                    {isAdmin && (
                                      <button
                                        onClick={() => handleOpenPriceModal(matchingProduct, log)}
                                        className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 font-semibold py-1 px-2.5 rounded-lg text-xs transition-colors cursor-pointer"
                                        title="Edit Price"
                                      >
                                        Edit Price
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            );
          })()}

          {/* Modal 1: Log Weight / Pcs Modal (Used by Worker or Admin) */}
          {purchaseForm.product_id && (() => {
            const currentDemand = demands.find(d => d.id === parseInt(purchaseForm.product_id));
            const currentProduct = products.find(p => p.id === parseInt(purchaseForm.product_id));
            const curCategory = (currentDemand?.category || currentProduct?.category || '').toLowerCase();
            const curUnit = (currentDemand?.unit || currentProduct?.unit || '').toLowerCase().trim();
            const isCurWater = curCategory === 'water';
            const isCurPiece = curUnit === 'piece' || curUnit === 'pcs' || curUnit === 'pc';
            const isCurWaterOrPiece = isCurWater || isCurPiece;
            const isCurGm = !isCurWaterOrPiece && (curUnit === 'gm' || curUnit === 'ml');

            const currentDemandRaw = currentDemand?.actual_demand !== undefined 
              ? currentDemand.actual_demand 
              : ((currentDemand?.total_package_qty || 0) + (currentDemand?.total_retail_qty || 0) + (currentDemand?.total_return_qty || 0));
            
            const currentWastePct = currentDemand?.waste_percentage !== undefined 
              ? currentDemand.waste_percentage 
              : (currentProduct?.waste_percentage || 0);

            const currentUsablePct = currentDemand?.closing_stock_usable_percentage !== undefined 
              ? currentDemand.closing_stock_usable_percentage 
              : (currentProduct?.closing_stock_usable_percentage !== undefined ? currentProduct.closing_stock_usable_percentage : 100);

            const currentClosingBase = currentDemand?.yesterday_closing_stock || 0;
            const currentUsableBase = currentDemand?.usable_closing_stock !== undefined 
              ? currentDemand.usable_closing_stock 
              : (currentClosingBase * (currentUsablePct / 100));

            const currentDemandWaste = currentDemand?.demand_waste_qty !== undefined 
              ? currentDemand.demand_waste_qty 
              : (currentDemandRaw * (currentWastePct / 100));

            const currentOldWaste = currentDemand?.old_stock_waste_qty !== undefined 
              ? currentDemand.old_stock_waste_qty 
              : Math.max(0, currentClosingBase - currentUsableBase);

            const currentTotalWaste = currentDemand?.total_estimated_waste_qty !== undefined 
              ? currentDemand.total_estimated_waste_qty 
              : (currentDemandWaste + currentOldWaste);

            const targetPurchaseBase = currentDemand?.target_purchase_qty !== undefined 
              ? currentDemand.target_purchase_qty 
              : Math.max(0, (currentDemandRaw + currentDemandWaste) - currentUsableBase);

            return (
              <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
                <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-slide-up border border-gray-200 flex flex-col max-h-[90vh]">
                  <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/50 shrink-0">
                    <div>
                      <h4 className="font-bold text-lg text-gray-900">
                        {isAdmin 
                          ? (isCurWaterOrPiece ? "Log Purchase Quantity (Pcs)" : "Log Purchase Weight") 
                          : (isCurWaterOrPiece ? "Log Purchased Quantity (Worker)" : "Log Purchased Weight (Worker)")}
                      </h4>
                      <p className="text-sm text-gray-500">{currentDemand?.name || currentProduct?.name || "Product"}</p>
                    </div>
                    <button type="button" onClick={() => setPurchaseForm({ product_id: "", quantity: "", total_price: "" })} className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500">✕</button>
                  </div>
                  <div className="p-6 overflow-y-auto">
                    <form onSubmit={handlePurchaseSubmit} className="space-y-4">
                      {/* Calculation Breakdown Card */}
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2 text-xs">
                        <div className="flex justify-between items-center border-b border-emerald-200/80 pb-2">
                          <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                            <span>📊 Procurement & Processing Calculation</span>
                          </span>
                          <span className="font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded text-xs">
                            Mandi Target: {isCurGm ? `${(targetPurchaseBase / 1000).toFixed(2)} ${curUnit === 'ml' ? 'L' : 'kg'} (${Math.round(targetPurchaseBase)}g)` : `${targetPurchaseBase} pcs`}
                          </span>
                        </div>
                        <div className="space-y-1.5 text-gray-700">
                          <div className="flex justify-between">
                            <span>1. Customer Orders (Deliverable):</span>
                            <span className="font-semibold text-gray-900">{isCurGm ? `${(currentDemandRaw / 1000).toFixed(2)} kg (${Math.round(currentDemandRaw)}g)` : `${currentDemandRaw} pcs`}</span>
                          </div>
                          <div className="flex justify-between text-amber-900">
                            <span>2. Expected Waste ({currentWastePct}%):</span>
                            <span className="font-semibold">+{isCurGm ? `${(currentDemandWaste / 1000).toFixed(2)} kg (${Math.round(currentDemandWaste)}g)` : `${currentDemandWaste} pcs`}</span>
                          </div>
                          <div className="flex justify-between text-amber-950 bg-amber-50/80 px-2 py-1 rounded border border-amber-200/80 font-bold">
                            <span>↳ ⚙️ Worker Processing Weight:</span>
                            <span className="text-amber-900">{isCurGm ? `${((currentDemandRaw + currentDemandWaste) / 1000).toFixed(2)} kg (${Math.round(currentDemandRaw + currentDemandWaste)}g)` : `${currentDemandRaw} pcs`}</span>
                          </div>
                          <div className="flex justify-between text-indigo-900">
                            <span>3. Yesterday Closing Stock:</span>
                            <span className="font-semibold">{isCurGm ? `${(currentClosingBase / 1000).toFixed(2)} kg (${Math.round(currentClosingBase)}g)` : `${currentClosingBase} pcs`}</span>
                          </div>
                          <div className="flex justify-between text-indigo-800 bg-white/70 px-2 py-1 rounded border border-indigo-100 font-medium">
                            <span>↳ Usable from Shop Stock ({currentUsablePct}%):</span>
                            <span className="font-bold text-indigo-900">-{isCurGm ? `${(currentUsableBase / 1000).toFixed(2)} kg (${Math.round(currentUsableBase)}g)` : `${currentUsableBase} pcs`}</span>
                          </div>
                          {currentOldWaste > 0 && (
                            <div className="flex justify-between text-rose-700 text-[11px] px-2">
                              <span>↳ Old Discarded Stock Waste:</span>
                              <span>+{isCurGm ? `${(currentOldWaste / 1000).toFixed(2)} kg (${Math.round(currentOldWaste)}g)` : `${currentOldWaste} pcs`}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-emerald-950 font-bold pt-1.5 border-t border-emerald-200/80">
                            <span>🎯 Mandi Se Kharidna Hai:</span>
                            <span className="text-emerald-800 font-extrabold text-sm">{isCurGm ? `${(targetPurchaseBase / 1000).toFixed(2)} ${curUnit === 'ml' ? 'L' : 'kg'} (${Math.round(targetPurchaseBase)}g)` : `${targetPurchaseBase} pcs`}</span>
                          </div>
                        </div>
                      </div>

                      {!isAdmin && (
                        <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800">
                          ⚖️ <b>Worker Note:</b> {isCurWaterOrPiece ? "Market se jitne pcs/bottles liye hain sirf wahi quantity enter karein." : "Market se jitna saman/wajan liya hai sirf wahi enter karein."} Total price enter karne ki zaroorat nahi hai.
                        </div>
                      )}
                      <div>
                        <label className="label">
                          Quantity Purchased ({isCurWaterOrPiece ? "pcs" : (curUnit === 'ml' ? 'mL' : (curUnit === 'kg' ? 'kg' : 'g'))})
                        </label>
                        <input
                          type="number"
                          step={isCurWaterOrPiece ? "1" : "any"}
                          min="0.001"
                          placeholder={isCurWaterOrPiece ? "e.g. 5" : "e.g. 2000"}
                          className="input text-base font-semibold"
                          value={purchaseForm.quantity}
                          onChange={e => setPurchaseForm({ ...purchaseForm, quantity: e.target.value })}
                          required
                          autoFocus
                        />
                        <p className="text-[11px] text-gray-500 mt-1 flex justify-between items-center">
                          <span>Target Purchase: <b>{isCurGm ? `${(targetPurchaseBase / 1000).toFixed(2)} ${curUnit === 'ml' ? 'L' : 'kg'} (${Math.round(targetPurchaseBase)}g)` : `${targetPurchaseBase} pcs`}</b></span>
                          <span className="text-gray-400">Demand: {isCurGm ? `${(currentDemandRaw / 1000).toFixed(2)} ${curUnit === 'ml' ? 'L' : 'kg'}` : `${currentDemandRaw} pcs`}</span>
                        </p>
                      </div>

                      {/* Total Price ONLY shown if logged in as Admin */}
                      {isAdmin && (
                        <div>
                          <label className="label">
                            Total Price (₹) <span className="text-gray-400 font-normal text-xs">(Optional - Admin can enter now or later)</span>
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="e.g. 500"
                            className="input"
                            value={purchaseForm.total_price}
                            onChange={e => setPurchaseForm({ ...purchaseForm, total_price: e.target.value })}
                          />
                        </div>
                      )}

                      {isAdmin && parseFloat(purchaseForm.quantity) > 0 && parseFloat(purchaseForm.total_price) > 0 && (
                        <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 flex justify-between items-center text-sm">
                          <span className="text-gray-600">Calculated Rate:</span>
                          <span className="font-bold text-blue-700">
                            ₹{(() => {
                              const q = isCurGm ? parseFloat(purchaseForm.quantity) / 1000 : parseFloat(purchaseForm.quantity);
                              return (parseFloat(purchaseForm.total_price) / q).toFixed(2);
                            })()} / {isCurWaterOrPiece ? 'pc' : 'kg/L'}
                          </span>
                        </div>
                      )}

                      <div className="pt-4 border-t border-gray-200 mt-6 flex justify-end gap-3">
                        <button type="button" onClick={() => setPurchaseForm({ product_id: "", quantity: "", total_price: "" })} className="btn-secondary py-2 px-4">Cancel</button>
                        <button
                          type="submit"
                          disabled={submittingPurchase}
                          className="btn-primary py-2 px-6"
                        >
                          {submittingPurchase ? "Saving..." : (isCurWaterOrPiece ? "Submit Pcs & Update Stock" : "Submit Weight & Update Stock")}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Modal 2: Admin Enter Price Modal */}
          {priceModal.isOpen && (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
              <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-slide-up border border-gray-200 flex flex-col">
                <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                  <div>
                    <h4 className="font-bold text-lg text-gray-900">Enter Purchase Price</h4>
                    <p className="text-sm text-gray-500">{priceModal.productName}</p>
                  </div>
                  <button type="button" onClick={() => setPriceModal(prev => ({ ...prev, isOpen: false }))} className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500">✕</button>
                </div>
                <div className="p-6">
                  <form onSubmit={handleSavePrice} className="space-y-4">
                    <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 flex justify-between items-center">
                      <span className="text-xs text-gray-600 font-medium">Purchased Quantity (by Worker):</span>
                      <span className="text-sm font-bold text-gray-900">{priceModal.quantityDisplay}</span>
                    </div>

                    <div>
                      <label className="label">
                        Total Amount Paid (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="e.g. 500"
                        className="input text-lg font-bold text-fresh-700"
                        value={priceModal.totalPrice}
                        onChange={e => setPriceModal({ ...priceModal, totalPrice: e.target.value })}
                        required
                        autoFocus
                      />
                    </div>

                    {parseFloat(priceModal.totalPrice) > 0 && priceModal.quantityKg > 0 && (
                      <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 flex justify-between items-center text-sm">
                        <span className="text-gray-600">Calculated Rate:</span>
                        <span className="font-bold text-blue-700">
                          ₹{(parseFloat(priceModal.totalPrice) / priceModal.quantityKg).toFixed(2)} / {priceModal.unit === 'piece' ? 'pc' : (priceModal.unit === 'ml' ? 'L' : 'kg')}
                        </span>
                      </div>
                    )}

                    <div className="pt-4 border-t border-gray-200 mt-6 flex justify-end gap-3">
                      <button type="button" onClick={() => setPriceModal(prev => ({ ...prev, isOpen: false }))} className="btn-secondary py-2 px-4">Cancel</button>
                      <button
                        type="submit"
                        disabled={priceModal.submitting}
                        className="btn-primary py-2 px-6"
                      >
                        {priceModal.submitting ? "Saving..." : "Save Price & Complete"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── TAB: RETAIL PRICING ───────────────────────────────── */}
      {activeTab === "retail_pricing" && (
        <div className="card">
          <h3 className="font-semibold text-gray-900 mb-4">Set Retail Pricing</h3>
          <p className="text-gray-600 text-xs mb-6">
            Enter the retail margin percentage for products whose purchase logs were recently added.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="table-header">
                  <th className="text-left p-3 rounded-tl-xl">Product Name</th>
                  <th className="text-right p-3">Cost Price (₹)</th>
                  <th className="text-center p-3">Margin Percentage (%)</th>
                  <th className="text-right p-3">Calculated Retail Price</th>
                  <th className="text-center p-3 rounded-tr-xl">Action</th>
                </tr>
              </thead>
              <tbody>
                {pendingRetailPricing.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="text-center py-6 text-gray-500">No pending retail pricing tasks.</td>
                  </tr>
                ) : (
                  pendingRetailPricing.map((item, idx) => {
                    const margin = parseFloat(item.margin_percentage) || 0;
                    const retailPrice = item.calculated_purchase_price * (margin / 100);
                    return (
                      <tr key={idx} className="table-row">
                        <td className="p-3 font-medium text-gray-900">{item.name}</td>
                        <td className="p-3 text-right">₹{item.calculated_purchase_price.toFixed(2)}</td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            step="0.1"
                            className="input w-24 mx-auto text-center"
                            placeholder="%"
                            value={item.margin_percentage || ""}
                            onChange={e => {
                              const newArr = [...pendingRetailPricing];
                              newArr[idx].margin_percentage = e.target.value;
                              setPendingRetailPricing(newArr);
                            }}
                          />
                        </td>
                        <td className="p-3 text-right font-bold text-fresh-600">
                          ₹{retailPrice.toFixed(2)}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={async () => {
                              try {
                                await api.put(`/products/${item.product_id}/retail-price`, {
                                  markup_percentage: margin
                                });
                                setMsg(`✅ Retail price set for ${item.name}`);
                                setPendingRetailPricing(pendingRetailPricing.filter((_, i) => i !== idx));
                                fetchProducts();
                              } catch (err) {
                                setMsg(`❌ Failed to update retail price: ${err.response?.data?.message || err.message}`);
                              }
                            }}
                            className="btn-primary py-1 px-3 text-xs"
                            disabled={!item.margin_percentage}
                          >
                            Set Price
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 3: STOCK & INVENTORY SUMMARY ────────────────────────── */}
      {activeTab === "stock" && (
        <div className="card">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-4 gap-4 pb-3 border-b border-gray-100">
            <div>
              <h3 className="font-semibold text-gray-900 text-base">Current Stock Levels</h3>
              <p className="text-gray-500 text-xs mt-0.5">Real-time inventory levels, purchased & sold quantities</p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Stock Inventory Search */}
              <div className="relative min-w-[200px] max-w-xs">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Search stock by name, ID, category..."
                  className="w-full pl-10 pr-8 py-1.5 text-sm bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-500 text-gray-800 placeholder-gray-400 shadow-sm"
                />
                {stockSearch && (
                  <button
                    type="button"
                    onClick={() => setStockSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                    title="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 bg-gray-50 p-1 rounded-xl border border-gray-200">
                <input
                  type="date"
                  className="input py-1 px-2 text-sm bg-white border-0"
                  value={stockStartDate}
                  onChange={e => setStockStartDate(e.target.value)}
                />
                <span className="text-gray-400 text-xs">to</span>
                <input
                  type="date"
                  className="input py-1 px-2 text-sm bg-white border-0"
                  value={stockEndDate}
                  onChange={e => setStockEndDate(e.target.value)}
                />
              </div>
              <button
                onClick={fetchStockSummary}
                className="btn-primary py-1.5 px-3.5 text-sm"
              >
                Filter
              </button>
              <button
                type="button"
                onClick={handleExportStockSummaryToExcel}
                className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-medium px-3.5 py-1.5 text-sm rounded-xl transition-all shadow-sm cursor-pointer"
                title="Export Stock Levels to Excel"
              >
                <Download size={15} />
                <span>Export</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="table-header">
                  <th className="text-left p-3 rounded-tl-xl">Product ID & Name</th>
                  <th className="text-left p-3">Category</th>
                  <th className="text-right p-3">Previous Day Qty</th>
                  <th className="text-right p-3">Total Purchased Qty</th>
                  <th className="text-right p-3">Total Sold Qty</th>
                  <th className="text-right p-3">Current Remaining Stock</th>
                  <th className="text-right p-3">Current Avg Buy Rate</th>
                  <th className="text-right p-3">Current Avg Sell Rate</th>
                  <th className="text-center p-3 rounded-tr-xl">Status</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const baseList = stockSummary.filter(p => (p.category || '').toLowerCase().trim() !== 'water');
                  const q = stockSearch.trim().toLowerCase();
                  const filtered = baseList.filter(p => {
                    if (!q) return true;
                    return (
                      (p.name || '').toLowerCase().includes(q) ||
                      String(p.id).includes(q) ||
                      (p.category || '').toLowerCase().includes(q) ||
                      (p.unit || '').toLowerCase().includes(q)
                    );
                  });

                  if (baseList.length === 0) {
                    return (
                      <tr>
                        <td colSpan="9" className="text-center py-6 text-gray-500">No stock levels found in database.</td>
                      </tr>
                    );
                  }

                  if (filtered.length === 0) {
                    return (
                      <tr>
                        <td colSpan="9" className="text-center py-6 text-gray-500">
                          No stock inventory matching "<span className="text-gray-700 font-semibold">{stockSearch}</span>"
                        </td>
                      </tr>
                    );
                  }

                  return filtered.map(p => {
                    const currentStockVal = parseFloat(p.current_stock || 0);
                    const isLow = currentStockVal <= (p.unit === 'gm' ? 2000 : 2); // Less than 2kg or 2 pieces is low stock

                    return (
                      <tr key={p.id} className="table-row">
                        <td className="p-3">
                          <p className="text-gray-900 font-medium">{p.name}</p>
                          <p className="text-gray-600 text-[10px]">ID: {p.id}</p>
                        </td>
                        <td className="p-3"><span className="badge-blue badge">{p.category}</span></td>
                        <td className="p-3 text-right font-medium text-purple-400">{formatQuantity(p.yesterday_purchased_qty, p.unit)}</td>
                        <td className="p-3 text-right font-medium text-blue-400">{formatQuantity(p.total_purchased_qty, p.unit)}</td>
                        <td className="p-3 text-right font-medium text-orange-400">{formatQuantity(p.total_sold_qty, p.unit)}</td>
                        <td className={`p-3 text-right font-bold ${isLow ? 'text-red-600' : 'text-fresh-600'}`}>
                          {formatQuantity(p.current_stock, p.unit)}
                          {isLow && <span className="block text-[8px] text-red-500 font-bold uppercase animate-pulse">Low Stock</span>}
                        </td>
                        <td className="p-3 text-right text-gray-700 font-semibold">{getPricePerKgDisplay(p.purchase_price_per_gm, p.unit)}</td>
                        <td className="p-3 text-right text-gray-900 font-semibold">{getPricePerKgDisplay(p.selling_price_per_gm, p.unit)}</td>
                        <td className="p-3 text-center">
                          <span className={`badge ${currentStockVal > 0 ? "badge-green" : "badge-red"}`}>
                            {currentStockVal > 0 ? "In Stock" : "Out of Stock"}
                          </span>
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 4: PURCHASE HISTORY LOGS ────────────────────────────────── */}
      {activeTab === "logs" && (
        <div className="card">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-4 gap-4 pb-3 border-b border-gray-100">
            <div>
              <h3 className="font-semibold text-gray-900 text-base">Stock Purchase Transactions Logs</h3>
              <p className="text-gray-500 text-xs mt-0.5">Historical log of all stock and bulk purchase entries</p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Purchase Logs Search */}
              <div className="relative min-w-[200px] max-w-xs">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search logs by product, ID, category..."
                  className="w-full pl-10 pr-8 py-1.5 text-sm bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-500 text-gray-800 placeholder-gray-400 shadow-sm"
                />
                {logSearch && (
                  <button
                    type="button"
                    onClick={() => setLogSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                    title="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 bg-gray-50 p-1 rounded-xl border border-gray-200">
                <input
                  type="date"
                  className="input py-1 px-2 text-sm bg-white border-0"
                  value={logStartDate}
                  onChange={e => setLogStartDate(e.target.value)}
                />
                <span className="text-gray-400 text-xs">to</span>
                <input
                  type="date"
                  className="input py-1 px-2 text-sm bg-white border-0"
                  value={logEndDate}
                  onChange={e => setLogEndDate(e.target.value)}
                />
              </div>
              <button
                onClick={fetchPurchaseLogs}
                className="btn-primary py-1.5 px-3.5 text-sm"
              >
                Filter
              </button>
              <button
                type="button"
                onClick={handleExportPurchaseLogsToExcel}
                className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-medium px-3.5 py-1.5 text-sm rounded-xl transition-all shadow-sm cursor-pointer"
                title="Export Purchase Logs to Excel"
              >
                <Download size={15} />
                <span>Export</span>
              </button>
            </div>
          </div>
          <div className="flex border-b border-gray-200 mb-4">
            <button
              onClick={() => setLogCategory("regular")}
              className={`py-2 px-6 font-semibold text-sm ${logCategory === "regular" ? "border-b-2 border-fresh-600 text-fresh-700" : "text-gray-500 hover:text-gray-700"}`}
            >
              Vegetables / Fruits
            </button>
            <button
              onClick={() => setLogCategory("water")}
              className={`py-2 px-6 font-semibold text-sm ${logCategory === "water" ? "border-b-2 border-fresh-600 text-fresh-700" : "text-gray-500 hover:text-gray-700"}`}
            >
              Water
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="table-header">
                  <th className="text-left p-3 rounded-tl-xl">Purchase Date</th>
                  <th className="text-left p-3">Product Name</th>
                  <th className="text-left p-3">Category</th>
                  <th className="text-right p-3">Quantity Purchased</th>
                  <th className="text-right p-3">Purchase Price / Unit</th>
                  <th className="text-right p-3 rounded-tr-xl">Total Paid Amount</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const baseLogs = purchaseLogs.filter(log =>
                    logCategory === 'water'
                      ? (log.Product?.category || '').toLowerCase().trim() === 'water'
                      : (log.Product?.category || '').toLowerCase().trim() !== 'water'
                  );
                  const q = logSearch.trim().toLowerCase();
                  const filtered = baseLogs.filter(log => {
                    if (!q) return true;
                    const prodName = (log.Product?.name || '').toLowerCase();
                    const prodCat = (log.Product?.category || '').toLowerCase();
                    const prodUnit = (log.Product?.unit || '').toLowerCase();
                    const logId = String(log.id);
                    const prodId = String(log.product_id || log.Product?.id || '');
                    return (
                      prodName.includes(q) ||
                      prodCat.includes(q) ||
                      prodUnit.includes(q) ||
                      logId.includes(q) ||
                      prodId.includes(q)
                    );
                  });

                  if (baseLogs.length === 0) {
                    return (
                      <tr>
                        <td colSpan="6" className="text-center py-6 text-gray-500">No purchase logs found. Go to "Log Purchase" to add one.</td>
                      </tr>
                    );
                  }

                  if (filtered.length === 0) {
                    return (
                      <tr>
                        <td colSpan="6" className="text-center py-6 text-gray-500">
                          No purchase logs matching "<span className="text-gray-700 font-semibold">{logSearch}</span>"
                        </td>
                      </tr>
                    );
                  }

                  return filtered.map(log => {
                    const dateStr = new Date(log.purchase_date).toLocaleString("en-IN", {
                      day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
                    });

                    return (
                      <tr key={log.id} className="table-row">
                        <td className="p-3 text-gray-600">{dateStr}</td>
                        <td className="p-3">
                          <p className="text-gray-900 font-medium">{log.Product?.name || "Unknown Product"}</p>
                          <p className="text-gray-500 text-[10px]">Log #{log.id} {log.product_id ? `• Prod #${log.product_id}` : ''}</p>
                        </td>
                        <td className="p-3"><span className="badge-blue badge">{log.Product?.category || "—"}</span></td>
                        <td className="p-3 text-right font-medium text-blue-400">
                          {formatQuantity(log.quantity, log.Product?.unit)}
                        </td>
                        <td className="p-3 text-right text-gray-700">
                          ₹{parseFloat(log.purchase_price_per_kg).toFixed(2)} / {log.Product?.unit === 'piece' ? 'pc' : 'kg/L'}
                        </td>
                        <td className="p-3 text-right font-bold text-gradient">₹{parseFloat(log.total_amount).toFixed(2)}</td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Demand Breakdown Modal */}
      {selectedDemand && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-slide-up border border-gray-200 flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/50 shrink-0">
              <div>
                <h3 className="font-bold text-lg text-gray-900">Demand Breakdown</h3>
                <p className="text-sm text-gray-500">{selectedDemand.name}</p>
              </div>
              <button
                onClick={() => setSelectedDemand(null)}
                className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500"
              >
                ✕
              </button>
            </div>

            <div className="p-5 max-h-[60vh] overflow-y-auto space-y-6">
              {/* Target & Waste Calculation Summary Card */}
              {(() => {
                const isGm = selectedDemand.unit === 'gm' || selectedDemand.unit === 'ml';
                const rawDemand = selectedDemand.actual_demand !== undefined 
                  ? selectedDemand.actual_demand 
                  : ((selectedDemand.total_package_qty || 0) + (selectedDemand.total_retail_qty || 0) + (selectedDemand.total_return_qty || 0));
                const wastePct = selectedDemand.waste_percentage || 0;
                const usablePct = selectedDemand.closing_stock_usable_percentage !== undefined ? selectedDemand.closing_stock_usable_percentage : 100;
                const closingBase = selectedDemand.yesterday_closing_stock || 0;
                const usableBase = selectedDemand.usable_closing_stock !== undefined ? selectedDemand.usable_closing_stock : (closingBase * (usablePct / 100));
                const demandWaste = selectedDemand.demand_waste_qty !== undefined ? selectedDemand.demand_waste_qty : (rawDemand * (wastePct / 100));
                const oldWaste = selectedDemand.old_stock_waste_qty !== undefined ? selectedDemand.old_stock_waste_qty : Math.max(0, closingBase - usableBase);
                const targetPurchase = selectedDemand.target_purchase_qty !== undefined ? selectedDemand.target_purchase_qty : Math.max(0, (rawDemand + demandWaste) - usableBase);

                const workerProcessingWeight = (!isGm ? rawDemand : Math.round(rawDemand + demandWaste));

                return (
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2 text-xs">
                    <div className="flex justify-between items-center border-b border-emerald-200/80 pb-2">
                      <span className="font-bold text-emerald-950">📊 Target Purchase & Worker Processing Breakdown</span>
                      <span className="font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded text-xs">
                        Mandi Target: {isGm ? `${(targetPurchase / 1000).toFixed(2)} ${selectedDemand.unit === 'ml' ? 'L' : 'kg'} (${Math.round(targetPurchase)}g)` : `${targetPurchase} pcs`}
                      </span>
                    </div>
                    <div className="space-y-1.5 text-gray-700">
                      <div className="flex justify-between">
                        <span>1. Customer Orders (Deliverable):</span>
                        <span className="font-semibold text-gray-900">{isGm ? `${(rawDemand / 1000).toFixed(2)} kg (${Math.round(rawDemand)}g)` : `${rawDemand} pcs`}</span>
                      </div>
                      <div className="flex justify-between text-amber-900">
                        <span>2. Expected Waste ({wastePct}%):</span>
                        <span className="font-semibold">+{isGm ? `${(demandWaste / 1000).toFixed(2)} kg (${Math.round(demandWaste)}g)` : `${demandWaste} pcs`}</span>
                      </div>
                      <div className="flex justify-between text-amber-950 bg-amber-50/80 px-2 py-1 rounded border border-amber-200/80 font-bold">
                        <span>↳ ⚙️ Worker Processing Weight:</span>
                        <span className="text-amber-900">{isGm ? `${(workerProcessingWeight / 1000).toFixed(2)} kg (${workerProcessingWeight}g)` : `${rawDemand} pcs`}</span>
                      </div>
                      <div className="flex justify-between text-indigo-900">
                        <span>3. Yesterday Closing Stock:</span>
                        <span className="font-semibold">{isGm ? `${(closingBase / 1000).toFixed(2)} kg (${Math.round(closingBase)}g)` : `${closingBase} pcs`}</span>
                      </div>
                      <div className="flex justify-between text-indigo-800 bg-white/70 px-2 py-1 rounded border border-indigo-100 font-medium">
                        <span>↳ Usable from Shop Stock ({usablePct}%):</span>
                        <span className="font-bold text-indigo-900">-{isGm ? `${(usableBase / 1000).toFixed(2)} kg (${Math.round(usableBase)}g)` : `${usableBase} pcs`}</span>
                      </div>
                      {oldWaste > 0 && (
                        <div className="flex justify-between text-rose-700 text-[11px] px-2">
                          <span>↳ Old Discarded Stock Waste:</span>
                          <span>+{isGm ? `${(oldWaste / 1000).toFixed(2)} kg (${Math.round(oldWaste)}g)` : `${oldWaste} pcs`}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-emerald-950 font-bold pt-1.5 border-t border-emerald-200/80">
                        <span>🎯 Mandi Se Kharidna Hai:</span>
                        <span className="text-emerald-800 font-extrabold text-sm">{isGm ? `${(targetPurchase / 1000).toFixed(2)} ${selectedDemand.unit === 'ml' ? 'L' : 'kg'} (${Math.round(targetPurchase)}g)` : `${targetPurchase} pcs`}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Package Demands */}
              {selectedDemand.package_details && selectedDemand.package_details.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 mb-3 uppercase tracking-wider flex items-center gap-2">
                    <span className="bg-blue-100 text-blue-600 p-1 rounded">📦</span>
                    Package Demands
                  </h4>
                  <div className="space-y-3">
                    {selectedDemand.package_details.map((detail, idx) => {
                      const qtyVal = parseFloat(detail.qty);
                      const isGm = selectedDemand.unit === 'gm' || selectedDemand.unit === 'ml';
                      const dispQty = isGm && qtyVal >= 1000 ? `${(qtyVal / 1000).toFixed(1)} ${selectedDemand.unit === 'gm' ? 'kg' : 'L'}` : `${qtyVal} ${selectedDemand.unit === 'piece' ? 'pcs' : selectedDemand.unit}`;

                      return (
                        <div key={idx} className="bg-gray-50 p-3 rounded-lg border border-gray-200">
                          <div className="flex justify-between items-center mb-2">
                            <span className="font-bold text-gray-900">{dispQty}</span>
                            <span className="text-xs bg-gray-200 px-2 py-1 rounded text-gray-600 font-medium">Requested by {detail.count} user(s)</span>
                          </div>
                          {detail.orders && detail.orders.length > 0 && (
                            <div className="mt-2 pl-2 border-l-2 border-gray-300 space-y-1">
                              {detail.orders.map((u, i) => (
                                <div key={i} className="text-xs text-gray-500 flex justify-between">
                                  <span>{u.userName}</span>
                                  <span className="text-gray-400">{u.phone}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Retail Demands */}
              {selectedDemand.retail_details && selectedDemand.retail_details.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 mb-3 uppercase tracking-wider flex items-center gap-2">
                    <span className="bg-purple-100 text-purple-600 p-1 rounded">🛒</span>
                    Retail Demands
                  </h4>
                  <div className="space-y-3">
                    {selectedDemand.retail_details.map((detail, idx) => {
                      const qtyVal = parseFloat(detail.qty);
                      const isGm = selectedDemand.unit === 'gm' || selectedDemand.unit === 'ml';
                      const dispQty = isGm && qtyVal >= 1000 ? `${(qtyVal / 1000).toFixed(1)} ${selectedDemand.unit === 'gm' ? 'kg' : 'L'}` : `${qtyVal} ${selectedDemand.unit === 'piece' ? 'pcs' : selectedDemand.unit}`;

                      return (
                        <div key={idx} className="bg-purple-50 p-3 rounded-lg border border-purple-100">
                          <div className="flex justify-between items-center mb-2">
                            <span className="font-bold text-gray-900">{dispQty}</span>
                            <span className="text-xs bg-purple-200 px-2 py-1 rounded text-purple-700 font-medium">Requested by {detail.count} user(s)</span>
                          </div>
                          {detail.orders && detail.orders.length > 0 && (
                            <div className="mt-2 pl-2 border-l-2 border-purple-200 space-y-1">
                              {detail.orders.map((u, i) => (
                                <div key={i} className="text-xs text-gray-500 flex justify-between">
                                  <span>{u.userName}</span>
                                  <span className="text-gray-400">{u.phone}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(!selectedDemand.package_details?.length && !selectedDemand.retail_details?.length) && (
                <div className="text-center text-gray-500 py-4">No detailed breakdown available.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Product Stats Modal */}
      {selectedProductStats && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden animate-slide-up border border-gray-200 flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/50 shrink-0">
              <div>
                <h3 className="font-bold text-lg text-gray-900">Purchase History (Last 30 Days)</h3>
                <p className="text-sm text-gray-500">{selectedProductStats.name}</p>
              </div>
              <button
                onClick={() => setSelectedProductStats(null)}
                className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500"
              >
                ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              {productStatsLoading ? (
                <div className="flex justify-center items-center h-48 text-gray-500">Loading graph...</div>
              ) : (
                <div className="space-y-6">
                  {/* Chart */}
                  {productStatsData.length > 0 && (
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={productStatsData} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                          <XAxis dataKey="date" tick={{ fontSize: 12 }} stroke="#9ca3af" />
                          <YAxis tick={{ fontSize: 12 }} stroke="#9ca3af" />
                          <Tooltip
                            contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                            formatter={(value) => [`₹${value}`, 'Price']}
                          />
                          <Line
                            type="monotone"
                            dataKey="price"
                            stroke="#0ea5e9"
                            strokeWidth={3}
                            dot={{ r: 4, strokeWidth: 2 }}
                            activeDot={{ r: 6 }}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
