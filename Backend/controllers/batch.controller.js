import { Op } from 'sequelize';
import {
    Batch, DeliverySchedule, Subscription, SubscriptionItem,
    Product, Package, PackageSeasonalConfig, WaterSubscription,
    DeliveryItem, ScheduleSeasonalSelection, RetailOrder, RetailOrderItem,
    BatchProcessingLog, User, PackageSeasonalPool,
    BatchProductTask, TaskWorkerAssignment
} from "../models/index.js";
import { isCancelledSchedule } from "../utils/deliveryType.js";

// POST /api/admin/batches
export const createBatch = async (req, res) => {
    try {
        const { name, status } = req.body;
        if (!name) return res.status(400).json({ success: false, message: "Batch name is required" });

        const batch = await Batch.create({ name, status: status || 'active' });
        res.status(201).json({ success: true, message: "Batch created successfully", batch });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ... skipped down to getProcessingLogs ... (WAIT! I cannot replace a huge block like this. I will do it in two separate calls.)

// GET /api/admin/batches
export const getBatches = async (req, res) => {
    try {
        const batches = await Batch.findAll({
            where: { is_deleted: false },
            order: [['created_at', 'DESC']]
        });
        res.status(200).json({ success: true, batches });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/user/batches
export const getActiveBatches = async (req, res) => {
    try {
        const batches = await Batch.findAll({
            where: { is_deleted: false, status: 'active' },
            order: [['created_at', 'ASC']]
        });
        res.status(200).json({ success: true, batches });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/batches/:id
export const updateBatch = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, status } = req.body;

        const batch = await Batch.findByPk(id);
        if (!batch || batch.is_deleted) return res.status(404).json({ success: false, message: "Batch not found" });

        await batch.update({ name, status });
        res.status(200).json({ success: true, message: "Batch updated successfully", batch });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /api/admin/batches/:id (Soft Delete)
export const deleteBatch = async (req, res) => {
    try {
        const { id } = req.params;
        const batch = await Batch.findByPk(id);

        if (!batch || batch.is_deleted) return res.status(404).json({ success: false, message: "Batch not found" });

        await batch.update({ is_deleted: true });
        res.status(200).json({ success: true, message: "Batch deleted successfully" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// High-performance in-memory cache for computed batch demand
const batchDemandCache = new Map();
const BATCH_DEMAND_CACHE_TTL = 60 * 1000; // 60 seconds TTL

export const invalidateBatchDemandCache = (batch_id = null) => {
    if (!batch_id) {
        batchDemandCache.clear();
    } else {
        const prefix = `${batch_id}_`;
        for (const key of batchDemandCache.keys()) {
            if (key.startsWith(prefix)) {
                batchDemandCache.delete(key);
            }
        }
    }
};

// GET /api/admin/batches/:id/demands
export const computeBatchDemandHelper = async (batch_id, date, options = {}) => {
    const cacheKey = `${batch_id}_${date}`;
    if (!options.bypassCache && batchDemandCache.has(cacheKey)) {
        const cached = batchDemandCache.get(cacheKey);
        if (Date.now() - cached.timestamp < BATCH_DEMAND_CACHE_TTL) {
            return cached.data;
        }
    }

    // 1. Fetch Subscription & Water Deliveries
    const schedules = await DeliverySchedule.findAll({
        where: { batch_id, scheduled_date: date, status: ['pending', 'ready_for_delivery'] },
        include: [
            {
                model: Subscription,
                required: false,
                include: [
                    { model: SubscriptionItem, as: 'Items', include: [{ model: Product }] },
                    { model: Package, include: [{ model: PackageSeasonalConfig, as: 'SeasonalConfig' }, { model: PackageSeasonalPool, as: 'SeasonalPool', include: [{ model: Product }] }] },
                    { model: User, attributes: ['id', 'name', 'disliked_products', 'status'] }
                ]
            },
            {
                model: WaterSubscription,
                required: false,
                include: [{ model: User, attributes: ['id', 'name', 'status'] }] // ensure User is fetched for water sub
            },
            { model: DeliveryItem, as: 'DeliveryItems', required: false, include: [{ model: Product }] },
            { model: ScheduleSeasonalSelection, as: 'SeasonalSelections', required: false, include: [{ model: Product }] }
        ]
    });

    // 2. Fetch Retail Orders
    const retailOrders = await RetailOrder.findAll({
        where: { batch_id, delivery_date: date, delivery_status: ['pending', 'ready_for_delivery'] },
        include: [
            { model: User, attributes: ['id', 'name', 'status'] },
            { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] }
        ]
    });

    // Compute global user bucket map for kitchen vegetable packing
    // Note: Water orders are strictly excluded as water does not undergo kitchen processing (weighing, soaking, cutting, drying, bucket arrange)
    const uniqueUsers = new Set();
    schedules.forEach(schedule => {
        if (isCancelledSchedule(schedule)) return;
        if (schedule.Subscription && schedule.Subscription.User && schedule.Subscription.User.status === 'active') {
            uniqueUsers.add(schedule.Subscription.User.id);
        }
    });

    retailOrders.forEach(order => {
        const hasKitchenItems = (order.Items || []).some(item => (item.Product?.category || '').toLowerCase() !== 'water');
        if (hasKitchenItems && order.User && order.User.status === 'active') {
            uniqueUsers.add(order.User.id);
        }
    });

    const sortedUserIds = Array.from(uniqueUsers).sort((a, b) => a - b);
    const userBucketMap = {};
    sortedUserIds.forEach((uid, index) => {
        userBucketMap[uid] = index + 1; // Sequential kitchen bucket numbers: 1, 2, 3...
    });

    const demandMap = {};
    const addDemand = (p, qty, user = null) => {
        if (!p) return;
        const quantity = parseFloat(qty) || 0;
        if (quantity <= 0) return;

        if (!demandMap[p.id]) {
            demandMap[p.id] = {
                product_name: p.name,
                total_quantity: 0,
                unit: p.unit || 'gm',
                product: p,
                usersMap: {}
            };
        }
        demandMap[p.id].total_quantity += quantity;

        if (user) {
            const uid = user.id || 0;
            const bucketNumber = userBucketMap[uid] || uid;
            if (!demandMap[p.id].usersMap[uid]) {
                demandMap[p.id].usersMap[uid] = { userName: user.name || 'Unknown', quantity: 0, sortId: bucketNumber };
            }
            demandMap[p.id].usersMap[uid].quantity += quantity;
        }
    };

    // (Schedules already fetched above)

    let defaultHealthWater, defaultMiracleWater;
    const waterProducts = await Product.findAll({ where: { category: 'water', status: 'active' } });
    if (waterProducts.length > 0) {
        defaultHealthWater = waterProducts.find(p => p.name.toLowerCase().includes('health'));
        defaultMiracleWater = waterProducts.find(p => p.name.toLowerCase().includes('miracle'));
        if (!defaultHealthWater) defaultHealthWater = waterProducts[0];
        if (!defaultMiracleWater) defaultMiracleWater = waterProducts[0];
    }

    const globalDemandMap = {};
    schedules.forEach(schedule => {
        if (schedule.SeasonalSelections && schedule.SeasonalSelections.length > 0) {
            schedule.SeasonalSelections.forEach(sel => {
                globalDemandMap[sel.product_id] = (globalDemandMap[sel.product_id] || 0) + parseFloat(sel.qty_gm || 0);
            });
        }
    });

    schedules.forEach(schedule => {
        if (isCancelledSchedule(schedule)) return;
        let currentUser = null;
        if (schedule.Subscription && schedule.Subscription.User) currentUser = schedule.Subscription.User;
        else if (schedule.WaterSubscription && schedule.WaterSubscription.User) currentUser = schedule.WaterSubscription.User;

        // Skip deactivated/inactive users
        if (!currentUser || currentUser.status !== 'active') return;

        const dbItems = schedule.DeliveryItems || [];
        if (dbItems.length > 0) {
            const dbProductIds = new Set();
            for (const item of dbItems) {
                if (!item.Product) continue;
                dbProductIds.add(item.product_id);
                if (schedule.is_returned_serving) {
                    if (item.will_purchase) {
                        addDemand(item.Product, parseFloat(item.qty_gm || 0), currentUser);
                    }
                } else {
                    addDemand(item.Product, parseFloat(item.qty_gm || 0), currentUser);
                }
            }
            if (schedule.SeasonalSelections && schedule.SeasonalSelections.length > 0) {
                schedule.SeasonalSelections.forEach(sel => {
                    if (sel.Product && !dbProductIds.has(sel.product_id)) {
                        addDemand(sel.Product, parseFloat(sel.qty_gm || 0), currentUser);
                    }
                });
            }
        } else {
            const sub = schedule.Subscription;
            if (sub && !schedule.is_returned_serving) {
                if (schedule.SeasonalSelections && schedule.SeasonalSelections.length > 0) {
                    schedule.SeasonalSelections.forEach(sel => {
                        if (sel.Product) {
                            addDemand(sel.Product, sel.qty_gm, currentUser);
                        }
                    });
                } else if (sub.Package?.SeasonalConfig) {
                    const seasonalConfig = sub.Package.SeasonalConfig;
                    const maxSelectCount = seasonalConfig.max_select_count || 3;
                    const pool = sub.Package.SeasonalPool || [];
                    const allowedProductIds = pool.map(p => p.product_id);
                    const dislikedProducts = sub.User?.disliked_products || [];

                    const fixedItemsForFilter = sub.Items ? sub.Items.filter(i => i.is_fixed).map(i => i.product_id) : [];
                    const sortedProducts = Object.keys(globalDemandMap)
                        .map(id => parseInt(id))
                        .filter(id => allowedProductIds.includes(id) && !dislikedProducts.includes(id) && !fixedItemsForFilter.includes(id))
                        .map(id => ({
                            product_id: id,
                            demand: globalDemandMap[id]
                        })).sort((a, b) => b.demand - a.demand);

                    const topProducts = sortedProducts.slice(0, maxSelectCount);

                    const pkg = sub.Package;
                    const per_service_amount = (parseFloat(pkg.price) / pkg.services_per_month) * (1 - parseFloat(pkg.margin_percent || 0) / 200);
                    const fixedItems = sub.Items.filter(i => i.is_fixed);
                    let fixedCost = 0;
                    for (const fi of fixedItems) {
                        fixedCost += parseFloat(fi.qty_gm) * parseFloat(fi.Product?.purchase_price_per_gm || fi.Product?.selling_price_per_gm || 0);
                    }
                    const seasonalBudget = per_service_amount - fixedCost;

                    if (topProducts.length > 0 && seasonalBudget > 0) {
                        const budgetPerProduct = seasonalBudget / topProducts.length;
                        for (const tp of topProducts) {
                            const poolItem = pool.find(p => p.product_id === tp.product_id);
                            if (poolItem && poolItem.Product) {
                                const prod = poolItem.Product;
                                const price = parseFloat(prod.purchase_price_per_gm || prod.selling_price_per_gm || 1);
                                const qty = budgetPerProduct / price;
                                addDemand(prod, parseFloat(qty.toFixed(2)), currentUser);
                            }
                        }
                    } else if (pool.length > 0 && seasonalBudget > 0) {
                        const fixedItemsForFilter = sub.Items ? sub.Items.filter(i => i.is_fixed).map(i => i.product_id) : [];
                        const filteredPool = pool.filter(item => !dislikedProducts.includes(item.product_id) && !fixedItemsForFilter.includes(item.product_id));
                        const selectedPoolItems = filteredPool.slice(0, maxSelectCount);
                        const budgetPerProduct = seasonalBudget / (selectedPoolItems.length || 1);
                        for (const item of selectedPoolItems) {
                            if (item.Product) {
                                const prod = item.Product;
                                const price = parseFloat(prod.purchase_price_per_gm || prod.selling_price_per_gm || 1);
                                const qty = budgetPerProduct / price;
                                addDemand(prod, parseFloat(qty.toFixed(2)), currentUser);
                            }
                        }
                    } else if (sub.Items) {
                        sub.Items.forEach(item => {
                            if (item.is_seasonal && item.is_active && item.Product) {
                                addDemand(item.Product, item.qty_gm, currentUser);
                            }
                        });
                    }
                } else if (sub.Items) {
                    sub.Items.forEach(item => {
                        if (item.is_seasonal && item.is_active && item.Product) {
                            addDemand(item.Product, item.qty_gm, currentUser);
                        }
                    });
                }
            }

            if (schedule.WaterSubscription) {
                const ws = schedule.WaterSubscription;
                const qty = ws.container === 'glass' ? 20 : 20;
                const p = ws.water_type === 'health' ? defaultHealthWater : defaultMiracleWater;
                if (p) {
                    addDemand(p, qty, currentUser);
                }
            }
        }
    });

    // Process Retail Orders
    retailOrders.forEach(order => {
        const currentUser = order.User;
        // Skip deactivated/inactive users
        if (!currentUser || currentUser.status !== 'active') return;
        if (order.Items) {
            order.Items.forEach(item => {
                if (item.Product) {
                    addDemand(item.Product, item.quantity, currentUser);
                }
            });
        }
    });

    Object.defineProperty(demandMap, 'totalBuckets', {
        value: sortedUserIds.length,
        enumerable: false,
        writable: true,
        configurable: true
    });

    batchDemandCache.set(cacheKey, { data: demandMap, timestamp: Date.now() });
    return demandMap;
};

export const getBatchDemands = async (req, res) => {
    try {
        const { id: batch_id } = req.params;
        const { date } = req.query;

        if (!date) {
            return res.status(400).json({ success: false, message: "Date is required (YYYY-MM-DD)" });
        }

        const demandMap = await computeBatchDemandHelper(batch_id, date);

        const processingLogs = await BatchProcessingLog.findAll({
            where: { batch_id, date }
        });

        const processMap = {};
        processingLogs.forEach(log => {
            processMap[log.product_id] = (processMap[log.product_id] || 0) + parseFloat(log.processed_qty_gm);
        });

        const demandsArray = [];

        Object.keys(demandMap).forEach(productId => {
            const pData = demandMap[productId];
            const processed = processMap[productId] || 0;
            const remaining_quantity = Math.max(0, pData.total_quantity - processed);

            if (remaining_quantity > 0) {
                const factor = remaining_quantity / 100;
                const soakingTime = parseFloat(pData.product.soaking_time || 0) * factor;
                const cleaningTime = parseFloat(pData.product.cleaning_time || 0) * factor;
                const cuttingTime = parseFloat(pData.product.cutting_time || 0) * factor;
                const dryingTime = parseFloat(pData.product.drying_time || 0) * factor;
                const weightingTime = parseFloat(pData.product.weighting_time || 0) * factor;

                const total_time_minutes = soakingTime + cleaningTime + cuttingTime + dryingTime + weightingTime;

                const wastePercent = parseFloat(pData.product?.waste_percentage || 0);
                const isWater = (pData.product?.category || '').toLowerCase() === 'water';
                const demandWaste = (!isWater && wastePercent > 0) ? (pData.total_quantity * wastePercent / 100) : 0;
                const processingQuantity = (!isWater && wastePercent > 0) ? Math.round(pData.total_quantity + demandWaste) : pData.total_quantity;

                demandsArray.push({
                    product_id: parseInt(productId),
                    product_name: pData.product_name,
                    product_image: pData.product.image_url,
                    hindi_name: pData.product.hindi_name,
                    total_demand: pData.total_quantity,
                    waste_percentage: wastePercent,
                    waste_quantity: demandWaste,
                    processing_quantity: processingQuantity,
                    processed_qty: processed,
                    remaining_quantity: remaining_quantity,
                    unit: pData.unit,
                    total_soaking_time: parseFloat(soakingTime.toFixed(2)),
                    total_cleaning_time: parseFloat(cleaningTime.toFixed(2)),
                    total_cutting_time: parseFloat(cuttingTime.toFixed(2)),
                    total_drying_time: parseFloat(dryingTime.toFixed(2)),
                    total_weighting_time: parseFloat(weightingTime.toFixed(2)),
                    total_time_minutes: parseFloat(total_time_minutes.toFixed(2))
                });
            }
        });

        demandsArray.sort((a, b) => b.remaining_quantity - a.remaining_quantity);

        res.status(200).json({
            success: true,
            date,
            batch_id: parseInt(batch_id),
            demands: demandsArray
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
export const processBatchDemand = async (req, res) => {
    try {
        const { id: batch_id } = req.params;
        const { date, product_id, processed_qty, process_type, type } = req.body;

        if (!date || !product_id || processed_qty === undefined || !process_type) {
            return res.status(400).json({ success: false, message: "date, product_id, process_type, and processed_qty are required" });
        }

        const qty = parseFloat(processed_qty);
        if (qty <= 0) {
            return res.status(400).json({ success: false, message: "processed_qty must be greater than 0" });
        }

        const product = await Product.findByPk(product_id);
        if (!product) {
            return res.status(404).json({ success: false, message: "Product not found" });
        }

        if (type === 'start') {
            let timePer100gm = 0;
            if (process_type === 'soaking') timePer100gm = parseFloat(product.soaking_time || 0);
            else if (process_type === 'cleaning') timePer100gm = parseFloat(product.cleaning_time || 0);
            else if (process_type === 'cutting') timePer100gm = parseFloat(product.cutting_time || 0);
            else if (process_type === 'drying') timePer100gm = parseFloat(product.drying_time || 0);
            else if (process_type === 'weighting') timePer100gm = parseFloat(product.weighting_time || 0);

            const expected_time_taken_minutes = (qty / 100) * timePer100gm;

            const log = await BatchProcessingLog.create({
                batch_id,
                date,
                product_id,
                process_type,
                processed_qty_gm: qty,
                expected_time_taken_minutes: parseFloat(expected_time_taken_minutes.toFixed(2)),
                time_taken_minutes: 0,
                start_time: new Date()
            });
            return res.status(200).json({
                success: true,
                message: "Process started",
                product_image: product.image_url,
                hindi_name: product.hindi_name,
                expected_time_taken_minutes: parseFloat(expected_time_taken_minutes.toFixed(2)),
                start_time: log.start_time,
                is_ended: false,
                log
            });
        } else if (type === 'end') {
            const log = await BatchProcessingLog.findOne({
                where: {
                    batch_id,
                    date,
                    product_id,
                    process_type,
                    end_time: null
                },
                order: [['created_at', 'DESC']]
            });

            if (!log) {
                return res.status(404).json({ success: false, message: "No active process found to end" });
            }

            const endTime = new Date();
            const timeDiffMs = endTime - new Date(log.start_time);
            const timeTakenMinutes = timeDiffMs / 60000;
            const timeTakenSeconds = timeDiffMs / 1000;

            await log.update({
                end_time: endTime,
                time_taken_minutes: parseFloat(timeTakenMinutes.toFixed(2)),
                completed_by_id: req.user ? req.user.id : null
            });

            return res.status(200).json({
                success: true,
                message: "Process ended",
                product_image: product.image_url,
                hindi_name: product.hindi_name,
                expected_time_taken_minutes: log.expected_time_taken_minutes,
                start_time: log.start_time,
                end_time: log.end_time,
                time_taken_seconds: parseFloat(timeTakenSeconds.toFixed(2)),
                is_ended: true,
                log
            });
        }

        // Fallback for auto/manual calculation if type is not start or end
        let timePer100gm = 0;
        if (process_type === 'soaking') timePer100gm = parseFloat(product.soaking_time || 0);
        else if (process_type === 'cleaning') timePer100gm = parseFloat(product.cleaning_time || 0);
        else if (process_type === 'cutting') timePer100gm = parseFloat(product.cutting_time || 0);
        else if (process_type === 'drying') timePer100gm = parseFloat(product.drying_time || 0);
        else if (process_type === 'weighting') timePer100gm = parseFloat(product.weighting_time || 0);

        const time_taken_minutes = (qty / 100) * timePer100gm;

        const log = await BatchProcessingLog.create({
            batch_id,
            date,
            product_id,
            process_type,
            processed_qty_gm: qty,
            time_taken_minutes: parseFloat(time_taken_minutes.toFixed(2))
        });

        res.status(200).json({ success: true, message: "Processed quantity logged", log });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/processing-logs
export const getProcessingLogs = async (req, res) => {
    try {
        const { date } = req.query;
        if (!date) {
            return res.status(400).json({ success: false, message: "Date is required" });
        }

        const logs = await BatchProcessingLog.findAll({
            where: { date },
            include: [
                { model: Product },
                { model: Batch },
                { model: User, as: 'CompletedBy', attributes: ['name'] }
            ],
            order: [['created_at', 'ASC']]
        });

        const productMap = {};

        logs.forEach(log => {
            const pid = log.product_id;
            if (!productMap[pid]) {
                productMap[pid] = {
                    product_id: pid,
                    product_name: log.Product ? log.Product.name : 'Unknown',
                    hindi_name: log.Product ? log.Product.hindi_name : null,
                    image_url: log.Product ? log.Product.image_url : null,
                    unit: log.Product ? log.Product.unit : 'gm',
                    product_details: log.Product, // full joined product
                    processes: {}
                };
            }

            const ptype = log.process_type || 'unknown';
            if (!productMap[pid].processes[ptype]) {
                productMap[pid].processes[ptype] = [];
            }

            const logData = log.toJSON();
            productMap[pid].processes[ptype].push({
                ...logData,
                batch_name: log.Batch ? log.Batch.name : 'Unknown',
                batch_details: log.Batch // full joined batch
            });
        });

        const formattedLogs = Object.values(productMap);

        res.status(200).json({ success: true, date, data: formattedLogs });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/live-workers
export const getLiveWorkers = async (req, res) => {
    try {
        // Find all users with role 'delivery'
        const workers = await User.findAll({
            where: { role: 'delivery' },
            attributes: ['id', 'name', 'phone']
        });

        // For each worker, find their current active task
        const liveWorkers = await Promise.all(workers.map(async (worker) => {
            const assignment = await TaskWorkerAssignment.findOne({
                where: { worker_id: worker.id, left_at: null },
                include: [{
                    model: BatchProductTask,
                    as: 'task',
                    include: [{ model: Product }]
                }]
            });

            if (assignment && assignment.task) {
                const task = assignment.task;
                // Only return active states
                if (['RUNNING', 'PAUSED', 'ALARM', 'NOT_STARTED'].includes(task.status)) {
                    return {
                        workerId: worker.id,
                        workerName: worker.name,
                        workerPhone: worker.phone,
                        taskStatus: task.status,
                        stage: task.stage,
                        productName: task.Product ? task.Product.name : 'Unknown',
                        quantityGrams: task.quantity_grams,
                        startedAt: task.started_at,
                        pausedAt: task.paused_at,
                        remainingSeconds: task.remaining_seconds,
                        dryingMode: task.drying_mode
                    };
                }
            }

            return {
                workerId: worker.id,
                workerName: worker.name,
                workerPhone: worker.phone,
                taskStatus: 'IDLE',
                stage: null,
                productName: null
            };
        }));

        res.status(200).json({ success: true, workers: liveWorkers });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/worker-task-history
export const getWorkerTaskHistory = async (req, res) => {
    try {
        const { date } = req.query;
        if (!date) {
            return res.status(400).json({ success: false, message: "Date is required" });
        }

        // Get all workers (delivery boys)
        const workers = await User.findAll({
            where: { role: 'delivery' },
            attributes: ['id', 'name', 'phone']
        });

        // Parse date boundaries
        const startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(date);
        endOfDay.setHours(23, 59, 59, 999);

        const history = await Promise.all(workers.map(async (worker) => {
            // Find all assignments for this worker today
            const assignments = await TaskWorkerAssignment.findAll({
                where: {
                    worker_id: worker.id,
                    joined_at: {
                        [Op.between]: [startOfDay, endOfDay]
                    }
                },
                include: [{
                    model: BatchProductTask,
                    as: 'task',
                    include: [{ model: Product }]
                }],
                order: [['joined_at', 'ASC']]
            });

            const timeline = assignments.map(a => {
                const task = a.task;
                if (!task) return null;

                let timerStatus = 'N/A';
                if (task.status === 'DONE') {
                    if (task.alarm_fired_at) {
                        timerStatus = 'After Timer (Delayed)';
                    } else {
                        timerStatus = 'Before Timer';
                    }
                }

                let backgroundStatus = false;
                if (a.left_at && ['SOAKING', 'DRYING'].includes(task.stage) && ['RUNNING', 'ALARM', 'DONE'].includes(task.status)) {
                    backgroundStatus = true;
                }

                return {
                    assignmentId: a.id,
                    taskId: task.id,
                    productName: task.Product ? task.Product.name : 'Unknown',
                    stage: task.stage,
                    quantityGrams: task.quantity_grams,
                    assignedAt: a.joined_at,
                    startedAt: task.started_at,
                    leftAt: a.left_at,
                    taskStatus: task.status,
                    taskCompletedAt: task.completed_at,
                    timerStatus: timerStatus,
                    isBackgrounded: backgroundStatus,
                    dryingMode: task.drying_mode
                };
            }).filter(item => item !== null);

            return {
                workerId: worker.id,
                workerName: worker.name,
                workerPhone: worker.phone,
                timeline: timeline
            };
        }));

        res.status(200).json({ success: true, date, history });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
