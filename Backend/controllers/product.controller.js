import fs from "fs";
import path from "path";
import { Op } from "sequelize";
import { Product, PurchaseLog, RetailOrder, RetailOrderItem, DeliverySchedule, Subscription, SubscriptionItem, WaterSubscription, DeliveryItem, ScheduleSeasonalSelection, sequelize, ProductionBatch, Batch, User } from '../models/index.js';
import { invalidateBatchDemandCache } from './batch.controller.js';
import { syncBatchDemand, invalidateBatchDemandSync, getFormattedBatchDemand } from './workerTask.controller.js';
import { emitBatchUpdated } from '../utils/socketEvents.js';

// POST /api/products  (admin)
export const createProduct = async (req, res) => {
    try {
        const { name, hindi_name, category, sub_category, purchase_price_per_gm, selling_price_per_gm, unit, unit_id, description, min_retail_qty, weighing_time_seconds, soaking_time_seconds, cutting_mode, pieces_per_25g, time_per_piece_seconds, time_per_25g_seconds, drying_time_seconds, drying_time_per_piece_seconds, drying_time_per_25g_seconds, margin_percentage, water_capacity_liters, is_qty_double, discount_percentage, is_package_active, waste_percentage, closing_stock_usable_percentage } = req.body;
        if (!name || !category || (!unit && !unit_id)) {
            return res.status(400).json({ success: false, message: "name, category and unit/unit_id are required" });
        }

        let image_url = null;
        if (req.file) {
            image_url = `/uploads/${req.file.filename}`;
        }

        const product = await Product.create({
            name, hindi_name, image_url, category, sub_category,
            purchase_price_per_gm: purchase_price_per_gm || 0,
            selling_price_per_gm: selling_price_per_gm || 0,
            default_margin_percentage: margin_percentage || 0,
            unit, unit_id, description,
            water_capacity_liters: water_capacity_liters || 0,
            min_retail_qty: min_retail_qty || 0,
            weighing_time_seconds: weighing_time_seconds || 0,
            soaking_time_seconds: soaking_time_seconds || 0,
            cutting_mode: cutting_mode || 'PER_25G',
            pieces_per_25g: pieces_per_25g || null,
            time_per_piece_seconds: time_per_piece_seconds || null,
            time_per_25g_seconds: time_per_25g_seconds || null,
            drying_time_seconds: drying_time_seconds || 0,
            drying_time_per_piece_seconds: drying_time_per_piece_seconds || 0,
            drying_time_per_25g_seconds: drying_time_per_25g_seconds || 0,
            is_qty_double: is_qty_double === 'true' || is_qty_double === true,
            discount_percentage: discount_percentage || 0,
            waste_percentage: parseFloat(waste_percentage) || 0,
            closing_stock_usable_percentage: closing_stock_usable_percentage !== undefined && closing_stock_usable_percentage !== '' ? parseFloat(closing_stock_usable_percentage) : 100,
            is_package_active: is_package_active !== undefined ? (is_package_active === 'true' || is_package_active === true || is_package_active === 1 || is_package_active === '1') : true
        });



        res.status(201).json({ success: true, product });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/products
export const getProducts = async (req, res) => {
    try {
        const { category, status } = req.query;
        const where = {};
        if (category) {
            where[Op.and] = [
                sequelize.where(sequelize.fn('LOWER', sequelize.col('Product.category')), category.trim().toLowerCase())
            ];
        }
        if (status) where.status = status;
        // Non-admins only see active products, and never see prices
        const isAdmin = req.user?.role === 'admin';
        if (!isAdmin) where.status = 'active';

        const products = await Product.findAll({
            where,
            include: [{
                model: PurchaseLog,
                as: 'PurchaseLogs', // Assuming standard association, or we might need to check the model definition
                attributes: ['purchase_price_per_kg', 'purchase_date'],
                order: [['purchase_date', 'DESC']],
                limit: 2,
                separate: true
            }]
        });

        // Strip cost price info for non-admins
        const data = products.map(p => {
            const obj = p.toJSON();
            if (!isAdmin) {
                delete obj.purchase_price_per_gm;
            }
            return obj;
        });
        res.status(200).json({ success: true, products: data });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/products/public/vegetables
export const getPublicVegetables = async (req, res) => {
    try {
        const products = await Product.findAll({
            where: {
                status: 'active',
                [Op.or]: [
                    sequelize.where(sequelize.fn('LOWER', sequelize.col('category')), { [Op.like]: '%vegetable%' }),
                    sequelize.where(sequelize.fn('LOWER', sequelize.col('category')), { [Op.like]: '%sabzi%' }),
                    { is_package_active: true }
                ]
            },
            attributes: ['id', 'name', 'hindi_name', 'sub_category', 'image_url', 'category'],
            order: [['name', 'ASC']]
        });
        res.status(200).json({ success: true, products });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
// PUT /api/products/:id  (admin)
export const updateProduct = async (req, res) => {
    try {
        const product = await Product.findByPk(req.params.id);
        if (!product) return res.status(404).json({ success: false, message: "Product not found" });

        const updateData = { ...req.body };

        const numericFields = ['pieces_per_25g', 'time_per_piece_seconds', 'time_per_25g_seconds', 'weighing_time_seconds', 'soaking_time_seconds', 'drying_time_seconds', 'drying_time_per_piece_seconds', 'drying_time_per_25g_seconds'];
        for (const field of numericFields) {
            if (updateData[field] === "") {
                updateData[field] = null;
            }
        }

        if (updateData.margin_percentage !== undefined) {
            updateData.default_margin_percentage = updateData.margin_percentage;
            delete updateData.margin_percentage;
        }

        if (updateData.is_qty_double !== undefined) {
            updateData.is_qty_double = updateData.is_qty_double === 'true' || updateData.is_qty_double === true;
        }

        if (updateData.discount_percentage !== undefined) {
            updateData.discount_percentage = parseFloat(updateData.discount_percentage) || 0;
        }

        if (updateData.waste_percentage !== undefined) {
            updateData.waste_percentage = parseFloat(updateData.waste_percentage) || 0;
        }

        if (updateData.closing_stock_usable_percentage !== undefined) {
            updateData.closing_stock_usable_percentage = updateData.closing_stock_usable_percentage !== '' ? parseFloat(updateData.closing_stock_usable_percentage) : 100;
        }

        if (updateData.is_package_active !== undefined) {
            updateData.is_package_active = updateData.is_package_active === 'true' || updateData.is_package_active === true || updateData.is_package_active === 1 || updateData.is_package_active === '1';
        }

        if (req.file) {
            // New image uploaded, set new image url
            updateData.image_url = `/uploads/${req.file.filename}`;

            // Delete old image if it exists and starts with /uploads/
            if (product.image_url && product.image_url.startsWith("/uploads/")) {
                const oldImagePath = path.join(process.cwd(), product.image_url);
                if (fs.existsSync(oldImagePath)) {
                    fs.unlinkSync(oldImagePath);
                }
            }
        }

        await product.update(updateData);

        res.status(200).json({ success: true, product });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/products/:id/package-status  (admin)
export const togglePackageStatus = async (req, res) => {
    try {
        const product = await Product.findByPk(req.params.id);
        if (!product) return res.status(404).json({ success: false, message: "Product not found" });

        const is_package_active = req.body.is_package_active !== undefined
            ? (req.body.is_package_active === true || req.body.is_package_active === 'true' || req.body.is_package_active === 1 || req.body.is_package_active === '1')
            : !product.is_package_active;

        await product.update({ is_package_active });
        res.status(200).json({
            success: true,
            message: `Product ${product.name} package availability updated to ${is_package_active ? 'ON' : 'OFF'}`,
            product
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /api/products/:id  (admin - soft delete)
export const deleteProduct = async (req, res) => {
    try {
        const product = await Product.findByPk(req.params.id);
        if (!product) return res.status(404).json({ success: false, message: "Product not found" });
        await product.update({ status: 'inactive' });
        res.status(200).json({ success: true, message: "Product deactivated" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/products/purchase (worker / admin)
export const createPurchase = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { product_id, quantity, purchase_price_per_kg, selling_price_per_kg } = req.body;
        if (!product_id || !quantity) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "product_id and quantity are required" });
        }

        const product = await Product.findByPk(product_id, { transaction: t });
        if (!product) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Product not found" });
        }

        const qtyVal = parseFloat(quantity);
        const purchasePricePerKg = (purchase_price_per_kg !== undefined && purchase_price_per_kg !== null && purchase_price_per_kg !== "")
            ? parseFloat(purchase_price_per_kg)
            : 0;
        const sellingPricePerKg = selling_price_per_kg ? parseFloat(selling_price_per_kg) : null;

        let baseQty = qtyVal;
        if (product.unit === 'gm') {
            baseQty = qtyVal * 1000;
        } else if (product.unit === 'ml') {
            baseQty = qtyVal * 1000;
        }

        const totalAmount = qtyVal * purchasePricePerKg;
        const currentStock = parseFloat(product.current_stock || 0);

        // Check if a purchase log was already created today for this product
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date();
        endOfDay.setHours(23, 59, 59, 999);

        const existingLog = await PurchaseLog.findOne({
            where: {
                product_id,
                purchase_date: {
                    [Op.between]: [startOfDay, endOfDay]
                }
            },
            transaction: t
        });

        let log;
        if (existingLog) {
            const oldQty = parseFloat(existingLog.quantity || 0);
            const diff = baseQty - oldQty;
            const updatedCurrentStock = currentStock + diff;
            const updatedTotalPurchased = parseFloat(product.total_purchased_qty || 0) + diff;

            const productUpdate = {
                current_stock: updatedCurrentStock,
                total_purchased_qty: updatedTotalPurchased
            };

            const finalPricePerKg = purchasePricePerKg > 0 ? purchasePricePerKg : parseFloat(existingLog.purchase_price_per_kg || 0);
            const isPiece = product.unit === 'piece' || product.unit === 'pcs' || (product.category || '').toLowerCase() === 'water';
            // Only update product base prices if they are not already set (protect original product creation prices)
            if (finalPricePerKg > 0 && (!product.purchase_price_per_gm || parseFloat(product.purchase_price_per_gm) === 0)) {
                productUpdate.purchase_price_per_gm = isPiece ? finalPricePerKg : finalPricePerKg / 1000;
            }
            if (sellingPricePerKg !== null && (!product.selling_price_per_gm || parseFloat(product.selling_price_per_gm) === 0)) {
                productUpdate.selling_price_per_gm = sellingPricePerKg / (isPiece ? 1 : 1000);
            }

            await product.update(productUpdate, { transaction: t });

            const finalTotal = qtyVal * finalPricePerKg;
            await existingLog.update({
                quantity: baseQty,
                purchase_price_per_kg: finalPricePerKg,
                selling_price_per_kg: sellingPricePerKg || existingLog.selling_price_per_kg,
                total_amount: finalTotal
            }, { transaction: t });

            log = existingLog;
        } else {
            const updatedTotalPurchased = parseFloat(product.total_purchased_qty || 0) + baseQty;
            const updatedCurrentStock = currentStock + baseQty;

            const updateData = {
                total_purchased_qty: updatedTotalPurchased,
                current_stock: updatedCurrentStock
            };

            const isPiece = product.unit === 'piece' || product.unit === 'pcs' || (product.category || '').toLowerCase() === 'water';
            // Only update product base prices if they are not already set (protect original product creation prices)
            if (purchasePricePerKg > 0 && (!product.purchase_price_per_gm || parseFloat(product.purchase_price_per_gm) === 0)) {
                updateData.purchase_price_per_gm = isPiece ? purchasePricePerKg : purchasePricePerKg / 1000;
            }
            if (sellingPricePerKg !== null && (!product.selling_price_per_gm || parseFloat(product.selling_price_per_gm) === 0)) {
                updateData.selling_price_per_gm = sellingPricePerKg / (isPiece ? 1 : 1000);
            }

            await product.update(updateData, { transaction: t });

            log = await PurchaseLog.create({
                product_id,
                quantity: baseQty,
                purchase_price_per_kg: purchasePricePerKg,
                selling_price_per_kg: sellingPricePerKg || 0,
                total_amount: totalAmount
            }, { transaction: t });

            // Auto-create a Production Batch so workers have pending tasks
            await ProductionBatch.create({
                product_id,
                date: new Date().toISOString().split('T')[0],
                total_qty_kg: qtyVal,
                pending_qty_kg: qtyVal,
                status: 'pending'
            }, { transaction: t });
        }

        await t.commit();

        // Invalidate demand cache & immediately await demand sync for active batches BEFORE notifying sockets
        try {
            invalidateBatchDemandCache();
            invalidateBatchDemandSync();
            const activeBatches = await Batch.findAll({
                where: { status: 'active', is_deleted: false },
                attributes: ['id']
            });
            await Promise.all(activeBatches.map(async (b) => {
                await syncBatchDemand(b.id, { force: true });
                const demand = await getFormattedBatchDemand(b.id);
                emitBatchUpdated({ batchId: b.id, reason: 'purchase_recorded', demand });
            }));
        } catch (syncErr) {
            console.error("Demand cache/sync error on recordPurchase:", syncErr);
        }

        // Notify socket clients about new production batch & demand update
        if (req.app.get('io')) {
            req.app.get('io').emit('production:update', { timestamp: new Date() });
            req.app.get('io').emit('demand:update', { timestamp: new Date() });
        }
        res.status(201).json({ success: true, message: "Purchase recorded successfully", log, product });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/products/purchase/:id/price (admin)
export const updatePurchasePrice = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { id } = req.params;
        const { total_price, purchase_price_per_kg } = req.body;

        const log = await PurchaseLog.findByPk(id, {
            include: [{ model: Product }],
            transaction: t
        });

        if (!log) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Purchase log not found" });
        }

        const isGm = log.Product?.unit === 'gm' || log.Product?.unit === 'ml';
        const displayQty = isGm ? parseFloat(log.quantity) / 1000 : parseFloat(log.quantity);

        let finalPricePerKg = 0;
        let finalTotal = 0;

        if (total_price !== undefined && total_price !== null && displayQty > 0) {
            finalTotal = parseFloat(total_price);
            finalPricePerKg = Math.round((finalTotal / displayQty) * 100) / 100;
        } else if (purchase_price_per_kg !== undefined && purchase_price_per_kg !== null) {
            finalPricePerKg = parseFloat(purchase_price_per_kg);
            finalTotal = Math.round((displayQty * finalPricePerKg) * 100) / 100;
        }

        await log.update({
            purchase_price_per_kg: finalPricePerKg,
            total_amount: finalTotal
        }, { transaction: t });

        // Update product's purchase_price_per_gm so package calculator & costing reflect new rate
        if (log.Product && finalPricePerKg > 0) {
            const isPiece = log.Product.unit === 'piece' || log.Product.unit === 'pcs' || (log.Product.category || '').toLowerCase() === 'water';
            await log.Product.update({
                purchase_price_per_gm: isPiece ? finalPricePerKg : finalPricePerKg / 1000
            }, { transaction: t });
        }

        await t.commit();
        res.status(200).json({ success: true, message: "Purchase price updated successfully", log });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/products/purchases (worker / admin)
export const getPurchases = async (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        let whereClause = {};

        if (startDate && endDate) {
            const endOfDay = new Date(endDate);
            endOfDay.setHours(23, 59, 59, 999);
            whereClause.purchase_date = {
                [Op.between]: [new Date(startDate), endOfDay]
            };
        }

        const purchases = await PurchaseLog.findAll({
            where: whereClause,
            include: [{ model: Product, attributes: ['id', 'name', 'unit', 'category', 'selling_price_per_gm'] }],
            order: [['purchase_date', 'DESC']]
        });

        // If not admin, sanitize prices so worker only sees quantity/has_price
        const isAdmin = req.user && req.user.role === 'admin';
        const sanitized = purchases.map(p => {
            const data = p.toJSON();
            const hasPrice = parseFloat(p.total_amount || 0) > 0 || parseFloat(p.purchase_price_per_kg || 0) > 0;
            data.has_price = hasPrice;
            if (!isAdmin) {
                delete data.purchase_price_per_kg;
                delete data.total_amount;
            }
            return data;
        });

        res.status(200).json({ success: true, purchases: sanitized });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/products/stock-summary (admin)
export const getStockSummary = async (req, res) => {
    try {
        const { startDate, endDate } = req.query;

        let products = await Product.findAll({
            attributes: ['id', 'name', 'category', 'unit', 'purchase_price_per_gm', 'selling_price_per_gm', 'total_purchased_qty', 'total_sold_qty', 'current_stock', 'status'],
            raw: true
        });

        if (startDate && endDate) {
            const startDateTime = new Date(startDate);
            startDateTime.setHours(0, 0, 0, 0);
            const endDateTime = new Date(endDate);
            endDateTime.setHours(23, 59, 59, 999);

            // 1. Calculate Purchased Qty and Average Buy Rate
            const purchases = await PurchaseLog.findAll({
                where: { purchase_date: { [Op.between]: [startDateTime, endDateTime] } },
                attributes: [
                    'product_id',
                    [sequelize.fn('SUM', sequelize.col('quantity')), 'total_qty'],
                    [sequelize.fn('SUM', sequelize.col('total_amount')), 'total_amount']
                ],
                group: ['product_id'],
                raw: true
            });

            const purchaseMap = {};
            purchases.forEach(p => {
                const totalQty = parseFloat(p.total_qty || 0);
                const totalAmt = parseFloat(p.total_amount || 0);
                const avgBuyRatePerGm = totalQty > 0 ? (totalAmt / totalQty) : 0;
                purchaseMap[p.product_id] = {
                    totalQty,
                    avgBuyRatePerGm
                };
            });

            // Calculate Yesterday's Purchased Qty
            const prevDayStart = new Date(startDate);
            prevDayStart.setDate(prevDayStart.getDate() - 1);
            prevDayStart.setHours(0, 0, 0, 0);

            const prevDayEnd = new Date(startDate);
            prevDayEnd.setDate(prevDayEnd.getDate() - 1);
            prevDayEnd.setHours(23, 59, 59, 999);

            const yesterdayPurchases = await PurchaseLog.findAll({
                where: { purchase_date: { [Op.between]: [prevDayStart, prevDayEnd] } },
                attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('quantity')), 'total_qty']],
                group: ['product_id'],
                raw: true
            });

            const yesterdayPurchaseMap = {};
            yesterdayPurchases.forEach(p => {
                yesterdayPurchaseMap[p.product_id] = parseFloat(p.total_qty || 0);
            });

            // 2. Calculate Sold Qty (delivered orders only)
            // 2a. Retail Orders (active users only, delivered orders)
            const retailItems = await RetailOrderItem.findAll({
                include: [{
                    model: RetailOrder,
                    where: {
                        delivery_date: { [Op.between]: [startDate, endDate] },
                        delivery_status: 'delivered'
                    },
                    include: [{
                        model: User,
                        where: { status: 'active' },
                        attributes: []
                    }],
                    attributes: []
                }],
                attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('quantity')), 'totalQty']],
                group: ['product_id'],
                raw: true
            });

            const salesMap = {};
            retailItems.forEach(item => {
                salesMap[item.product_id] = (salesMap[item.product_id] || 0) + parseFloat(item.totalQty || 0);
            });

            // 2b. Package Deliveries (DeliveryItem) - delivered schedules only
            const deliveryItems = await DeliveryItem.findAll({
                include: [{
                    model: DeliverySchedule,
                    where: {
                        scheduled_date: { [Op.between]: [startDate, endDate] },
                        status: 'delivered'
                    },
                    attributes: []
                }],
                attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('qty_gm')), 'totalQty']],
                group: ['product_id'],
                raw: true
            });

            deliveryItems.forEach(item => {
                salesMap[item.product_id] = (salesMap[item.product_id] || 0) + parseFloat(item.totalQty || 0);
            });

            // 2c. Package Deliveries (Seasonal Selections) - delivered schedules only
            const seasonalItems = await ScheduleSeasonalSelection.findAll({
                include: [{
                    model: DeliverySchedule,
                    where: {
                        scheduled_date: { [Op.between]: [startDate, endDate] },
                        status: 'delivered'
                    },
                    attributes: []
                }],
                attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('qty_gm')), 'totalQty']],
                group: ['product_id'],
                raw: true
            });

            seasonalItems.forEach(item => {
                salesMap[item.product_id] = (salesMap[item.product_id] || 0) + parseFloat(item.totalQty || 0);
            });

            // Apply to products:
            // When total_purchased_qty === 0, Current Avg Buy Rate = 0
            // When total_sold_qty === 0, Current Avg Sell Rate = 0
            products = products.map(p => {
                const pData = purchaseMap[p.id] || { totalQty: 0, avgBuyRatePerGm: 0 };
                const purchased = pData.totalQty;
                const sold = salesMap[p.id] || 0;
                const yesterday_purchased = yesterdayPurchaseMap[p.id] || 0;

                const avgBuyRate = purchased > 0 ? (pData.avgBuyRatePerGm || p.purchase_price_per_gm) : 0;
                const avgSellRate = sold > 0 ? (p.selling_price_per_gm || 0) : 0;

                return {
                    ...p,
                    total_purchased_qty: purchased,
                    total_sold_qty: sold,
                    yesterday_purchased_qty: yesterday_purchased,
                    purchase_price_per_gm: avgBuyRate,
                    selling_price_per_gm: avgSellRate
                };
            });
        } else {
            // No date filter specified:
            products = products.map(p => {
                const purchased = parseFloat(p.total_purchased_qty || 0);
                const sold = parseFloat(p.total_sold_qty || 0);
                return {
                    ...p,
                    purchase_price_per_gm: purchased > 0 ? p.purchase_price_per_gm : 0,
                    selling_price_per_gm: sold > 0 ? p.selling_price_per_gm : 0
                };
            });
        }

        res.status(200).json({ success: true, products });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/products/sales (admin)
export const getProductSales = async (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        if (!startDate || !endDate) {
            return res.status(400).json({ success: false, message: "startDate and endDate are required" });
        }

        // Fetch all products
        const products = await Product.findAll({
            attributes: ['id', 'name', 'unit', 'category']
        });

        const productSalesMap = {};
        products.forEach(p => {
            productSalesMap[p.id] = {
                id: p.id,
                name: p.name,
                unit: p.unit,
                category: p.category,
                totalQty: 0,
                retailQty: 0,
                packageQty: 0
            };
        });

        // 1. Retail Orders (active users only)
        const retailItems = await RetailOrderItem.findAll({
            include: [{
                model: RetailOrder,
                where: { delivery_date: { [Op.between]: [startDate, endDate] } },
                include: [{
                    model: User,
                    where: { status: 'active' },
                    attributes: []
                }],
                attributes: []
            }],
            attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('quantity')), 'totalQty']],
            group: ['product_id']
        });

        retailItems.forEach(item => {
            const pid = item.product_id;
            const qty = parseFloat(item.dataValues.totalQty || 0);
            if (productSalesMap[pid]) {
                productSalesMap[pid].retailQty += qty;
                productSalesMap[pid].totalQty += qty;
            }
        });

        // 2. Package Deliveries (DeliveryItem)
        const deliveryItems = await DeliveryItem.findAll({
            include: [{
                model: DeliverySchedule,
                where: { scheduled_date: { [Op.between]: [startDate, endDate] } },
                attributes: []
            }],
            attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('qty_gm')), 'totalQty']],
            group: ['product_id']
        });

        deliveryItems.forEach(item => {
            const pid = item.product_id;
            const qty = parseFloat(item.dataValues.totalQty || 0);
            if (productSalesMap[pid]) {
                productSalesMap[pid].packageQty += qty;
                productSalesMap[pid].totalQty += qty;
            }
        });

        // 3. Package Deliveries (Seasonal Selections)
        const seasonalItems = await ScheduleSeasonalSelection.findAll({
            include: [{
                model: DeliverySchedule,
                where: { scheduled_date: { [Op.between]: [startDate, endDate] } },
                attributes: []
            }],
            attributes: ['product_id', [sequelize.fn('SUM', sequelize.col('qty_gm')), 'totalQty']],
            group: ['product_id']
        });

        seasonalItems.forEach(item => {
            const pid = item.product_id;
            const qty = parseFloat(item.dataValues.totalQty || 0);
            if (productSalesMap[pid]) {
                productSalesMap[pid].packageQty += qty;
                productSalesMap[pid].totalQty += qty;
            }
        });

        // Convert map to array and filter out products with 0 total qty (optional)
        // Let's filter out products with 0 qty to make it cleaner
        const salesData = Object.values(productSalesMap)
            .filter(p => p.totalQty > 0)
            .sort((a, b) => b.totalQty - a.totalQty);

        res.status(200).json({ success: true, data: salesData });
    } catch (error) {
        console.error("Error in getProductSales:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/products/:id/retail-price
export const updateRetailPrice = async (req, res) => {
    try {
        const { id } = req.params;
        const { markup_percentage } = req.body;

        if (markup_percentage === undefined) {
            return res.status(400).json({ success: false, message: "markup_percentage is required" });
        }

        const product = await Product.findByPk(id);
        if (!product) {
            return res.status(404).json({ success: false, message: "Product not found" });
        }

        const percentage = parseFloat(markup_percentage);
        const purchasePrice = parseFloat(product.purchase_price_per_gm || 0);

        const newSellingPrice = purchasePrice * (percentage / 100);

        await product.update({
            selling_price_per_gm: newSellingPrice
        });

        // Update today's purchase log so frontend knows the margin is set
        const todayStart = new Date();
        todayStart.setMinutes(todayStart.getMinutes() + 330);
        todayStart.setUTCHours(0, 0, 0, 0);
        todayStart.setMinutes(todayStart.getMinutes() - 330);

        const todayEnd = new Date();
        todayEnd.setMinutes(todayEnd.getMinutes() + 330);
        todayEnd.setUTCHours(23, 59, 59, 999);
        todayEnd.setMinutes(todayEnd.getMinutes() - 330);

        const recentLog = await PurchaseLog.findOne({
            where: {
                product_id: id,
                purchase_date: {
                    [Op.between]: [todayStart, todayEnd]
                }
            },
            order: [['purchase_date', 'DESC']]
        });

        if (recentLog) {
            await recentLog.update({
                selling_price_per_kg: newSellingPrice * (product.unit === 'piece' ? 1 : 1000)
            });
        }

        res.status(200).json({ success: true, message: "Retail price updated successfully", product });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/products/:id/purchase-history
export const getProductPurchaseHistory = async (req, res) => {
    try {
        const { id } = req.params;
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        thirtyDaysAgo.setHours(0, 0, 0, 0);

        const logs = await PurchaseLog.findAll({
            where: {
                product_id: id,
                purchase_date: {
                    [Op.gte]: thirtyDaysAgo
                }
            },
            order: [['purchase_date', 'ASC']]
        });

        res.status(200).json({ success: true, logs });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
