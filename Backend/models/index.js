import { Sequelize, DataTypes } from 'sequelize';
import { sequelize } from '../confiq/db.js';

// 1. USERS
const User = sequelize.define('User', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100) },
  phone: { type: DataTypes.STRING(15), unique: true },
  email: { type: DataTypes.STRING(100), allowNull: true },
  password_hash: { type: DataTypes.STRING(255) },
  actual_password: { type: DataTypes.STRING(255), allowNull: true },
  gender: { type: DataTypes.ENUM('male', 'female', 'other'), allowNull: true },
  role: { type: DataTypes.ENUM('admin', 'user', 'delivery'), defaultValue: 'user' },
  wallet_balance: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  due_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  postpaid_debt: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' },
  otp: { type: DataTypes.STRING(6), allowNull: true },
  otp_expiry: { type: DataTypes.DATE, allowNull: true },
  is_verified: { type: DataTypes.BOOLEAN, defaultValue: false },
  delivery_zones: { type: DataTypes.JSON, allowNull: true },
  last_assigned_at: { type: DataTypes.DATE, allowNull: true },
  disliked_products: { type: DataTypes.JSON, allowNull: true, defaultValue: [] },
  delivery_profile: { type: DataTypes.JSON, allowNull: true },
  referral_code: { type: DataTypes.STRING(20), allowNull: true },
  total_free_servings: { type: DataTypes.INTEGER, defaultValue: 0 },
  discount_percentage: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 }
}, { tableName: 'users', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 1.1 FRANCHISE
const Franchise = sequelize.define('Franchise', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  full_name: { type: DataTypes.STRING(100), allowNull: false },
  mobile_number: { type: DataTypes.STRING(15), allowNull: false },
  email: { type: DataTypes.STRING(100), allowNull: true },
  city: { type: DataTypes.STRING(100), allowNull: false },
  investment_capacity: { type: DataTypes.STRING(100), allowNull: true },
  message: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'inactive' }
}, { tableName: 'franchises', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 1.5. UNITS
const Unit = sequelize.define('Unit', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(50), allowNull: false },
  abbreviation: { type: DataTypes.STRING(20), allowNull: false },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' }
}, { tableName: 'units', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 1.6. CATEGORIES
const Category = sequelize.define('Category', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' }
}, { tableName: 'categories', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 1.7. SUB_CATEGORIES
const SubCategory = sequelize.define('SubCategory', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  category_id: { type: DataTypes.INTEGER, allowNull: true }, // linking to Category.id
  description: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' }
}, { tableName: 'sub_categories', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 2. PRODUCTS
const Product = sequelize.define('Product', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100) },
  hindi_name: { type: DataTypes.STRING(100), allowNull: true },
  image_url: { type: DataTypes.STRING(255), allowNull: true },
  category: { type: DataTypes.STRING(100) },
  sub_category: { type: DataTypes.STRING(100) },
  description: { type: DataTypes.TEXT, allowNull: true },
  purchase_price_per_gm: { type: DataTypes.DECIMAL(10, 4) },
  selling_price_per_gm: { type: DataTypes.DECIMAL(10, 4) },
  unit: { type: DataTypes.STRING(20), allowNull: true }, // keeping as string for backward compatibility during migration
  unit_id: { type: DataTypes.INTEGER, allowNull: true },
  water_capacity_liters: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  min_retail_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  default_margin_percentage: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' },
  is_package_active: { type: DataTypes.BOOLEAN, defaultValue: true },
  total_purchased_qty: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0 },
  total_sold_qty: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0 },
  current_stock: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0 },

  // Legacy time fields
  soaking_time: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  cleaning_time: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  cutting_time: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  drying_time: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  weighting_time: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },

  // New Time & Production fields
  plan_weight_g: { type: DataTypes.DECIMAL(10, 2), defaultValue: 500 },
  soak_time_min: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  weigh_time_min: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  is_piece_based: { type: DataTypes.BOOLEAN, defaultValue: true },
  clean_cut_time_per_piece_min: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  clean_cut_time_per_25g_min: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  dry_cycle_time_min: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  dry_capacity_kg_per_load: { type: DataTypes.DECIMAL(10, 2), defaultValue: 5 },
  dry_machine_count: { type: DataTypes.INTEGER, defaultValue: 1 },
  wrap_time_per_plan_min: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  pack_time_per_plan_min: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },

  // Exact processing configuration per instructions
  weighing_time_seconds: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 0 },
  soaking_time_seconds: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 0 },
  cutting_mode: { type: DataTypes.ENUM('PER_PIECE', 'PER_25G'), allowNull: true, defaultValue: 'PER_25G' },
  pieces_per_25g: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  time_per_piece_seconds: { type: DataTypes.INTEGER, allowNull: true },
  time_per_25g_seconds: { type: DataTypes.INTEGER, allowNull: true },
  drying_time_seconds: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 0 },
  drying_time_per_piece_seconds: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 0 },
  drying_time_per_25g_seconds: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 0 },
  is_qty_double: { type: DataTypes.BOOLEAN, defaultValue: false },
  discount_percentage: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  waste_percentage: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  closing_stock_usable_percentage: { type: DataTypes.DECIMAL(5, 2), defaultValue: 100 }
}, { tableName: 'products', timestamps: true, createdAt: 'created_at', updatedAt: false });

// 3. PACKAGES
const Package = sequelize.define('Package', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100) },
  num_persons: { type: DataTypes.INTEGER },
  num_persons_max: { type: DataTypes.INTEGER, allowNull: true },
  services_per_month: { type: DataTypes.INTEGER },
  price: { type: DataTypes.DECIMAL(10, 2) },
  type: { type: DataTypes.ENUM('standard', 'custom', 'yearly', 'sample') },
  target_user_id: { type: DataTypes.INTEGER, allowNull: true },
  target_mobile_number: { type: DataTypes.STRING(15), allowNull: true },
  margin_percent: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  creation_source: { type: DataTypes.STRING(255), defaultValue: 'manual' },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' },
  image_url: { type: DataTypes.STRING(255), allowNull: true }
}, { tableName: 'packages', timestamps: true, createdAt: 'created_at', updatedAt: false });


// 4. PACKAGE_FIXED_ITEMS
const PackageFixedItem = sequelize.define('PackageFixedItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  default_qty_gm: { type: DataTypes.DECIMAL(10, 2) },
  purchase_price_per_gm: { type: DataTypes.DECIMAL(10, 4), allowNull: true }
}, { tableName: 'package_fixed_items', timestamps: false });

// 5. PACKAGE_SEASONAL_POOL
const PackageSeasonalPool = sequelize.define('PackageSeasonalPool', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  purchase_price_per_gm: { type: DataTypes.DECIMAL(10, 4), allowNull: true }
}, { tableName: 'package_seasonal_pool', timestamps: false });

// 6. PACKAGE_SEASONAL_CONFIG
const PackageSeasonalConfig = sequelize.define('PackageSeasonalConfig', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  max_select_count: { type: DataTypes.INTEGER },
  seasonal_quantities: { type: DataTypes.JSON }
}, { tableName: 'package_seasonal_config', timestamps: false });

// 7. SUBSCRIPTIONS
const Subscription = sequelize.define('Subscription', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  start_date: { type: DataTypes.DATEONLY },
  end_date: { type: DataTypes.DATEONLY },
  status: { type: DataTypes.ENUM('active', 'paused', 'completed', 'cancelled') },
  type: { type: DataTypes.ENUM('monthly', 'yearly') },
  yearly_amount_paid: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  services_completed: { type: DataTypes.INTEGER, defaultValue: 0 },
  total_services: { type: DataTypes.INTEGER },
  address_id: { type: DataTypes.INTEGER, allowNull: true },
  renewal_count: { type: DataTypes.INTEGER, defaultValue: 1 },
  locked_price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  postpaid_serving_given: { type: DataTypes.BOOLEAN, defaultValue: false },
  batch_id: { type: DataTypes.INTEGER, allowNull: true },
  delivery_time_slot: { type: DataTypes.STRING(100), allowNull: true },
  free_servings_awarded: { type: DataTypes.INTEGER, defaultValue: 0 }
}, { tableName: 'subscriptions', timestamps: true, createdAt: 'created_at', updatedAt: false });

// 8. SUBSCRIPTION_ITEMS
const SubscriptionItem = sequelize.define('SubscriptionItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  qty_gm: { type: DataTypes.DECIMAL(10, 2) },
  is_fixed: { type: DataTypes.BOOLEAN },
  is_seasonal: { type: DataTypes.BOOLEAN },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'subscription_items', timestamps: false });

// 9. DELIVERY_SCHEDULE
const DeliverySchedule = sequelize.define('DeliverySchedule', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  scheduled_date: { type: DataTypes.DATEONLY },
  status: { type: DataTypes.ENUM('pending', 'ready_for_delivery', 'delivered', 'skipped', 'returned') },
  actual_delivery_date: { type: DataTypes.DATEONLY, allowNull: true },
  is_locked: { type: DataTypes.BOOLEAN, defaultValue: false },
  delivery_boy_id: { type: DataTypes.INTEGER, allowNull: true },
  delivery_photo_url: { type: DataTypes.STRING(255), allowNull: true },
  delivery_remark: { type: DataTypes.STRING(255), allowNull: true },
  delivery_latitude: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
  delivery_longitude: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
  batch_id: { type: DataTypes.INTEGER, allowNull: true },
  delivery_time_slot: { type: DataTypes.STRING(100), allowNull: true },
  is_returned_serving: { type: DataTypes.BOOLEAN, defaultValue: false },
  is_missing_delivery: { type: DataTypes.BOOLEAN, defaultValue: false },
  delivery_type: { type: DataTypes.ENUM('regular', 'missing_delivery', 'return_item', 'return_order'), defaultValue: 'regular' },
  delivered_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'delivery_schedule', timestamps: false });

// 10. DELIVERY_ITEMS
const DeliveryItem = sequelize.define('DeliveryItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  qty_gm: { type: DataTypes.DECIMAL(10, 2) },
  delivered_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  return_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  return_reason: { type: DataTypes.STRING(255), allowNull: true },
  return_photo_url: { type: DataTypes.STRING(255), allowNull: true },
  return_status: { type: DataTypes.ENUM('none', 'requested', 'approved', 'rejected'), defaultValue: 'none' },
  returned_by: { type: DataTypes.ENUM('user', 'admin', 'delivery_boy'), defaultValue: 'user' },
  packed_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true }
}, { tableName: 'delivery_items', timestamps: false });

// 10b. SCHEDULE_SEASONAL_SELECTIONS
const ScheduleSeasonalSelection = sequelize.define('ScheduleSeasonalSelection', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  qty_gm: { type: DataTypes.DECIMAL(10, 2) },
  is_auto: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'schedule_seasonal_selections', timestamps: false });


// 11. WALLET_TRANSACTIONS
const WalletTransaction = sequelize.define('WalletTransaction', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  amount: { type: DataTypes.DECIMAL(10, 2) },
  type: { type: DataTypes.ENUM('credit', 'debit') },
  reason: { type: DataTypes.STRING(255) },
  reference_id: { type: DataTypes.INTEGER, allowNull: true },
  photo_url: { type: DataTypes.STRING(255), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'wallet_transactions', timestamps: true, createdAt: 'created_at', updatedAt: false });

// 12. PAUSE_LOG
const PauseLog = sequelize.define('PauseLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  pause_start: { type: DataTypes.DATEONLY },
  pause_end: { type: DataTypes.DATEONLY },
  requested_days: { type: DataTypes.INTEGER },
  actual_days_used: { type: DataTypes.INTEGER },
  type: { type: DataTypes.ENUM('monthly', 'yearly') },
  status: { type: DataTypes.ENUM('active', 'completed', 'cancelled') }
}, { tableName: 'pause_log', timestamps: false });

// 13. WATER_SUBSCRIPTIONS
const WaterSubscription = sequelize.define('WaterSubscription', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  product_id: { type: DataTypes.INTEGER, allowNull: true },
  water_type: { type: DataTypes.ENUM('health', 'miracle') },
  container: { type: DataTypes.ENUM('glass', 'plastic') },
  capacity_liters: { type: DataTypes.DECIMAL(10, 2), defaultValue: 2 },
  bottles_per_delivery: { type: DataTypes.INTEGER, defaultValue: 1 },
  frequency: { type: DataTypes.ENUM('daily', 'alternate') },
  price_per_bottle: { type: DataTypes.DECIMAL(10, 2) },
  status: { type: DataTypes.ENUM('active', 'paused', 'completed', 'cancelled'), defaultValue: 'active' },
  start_date: { type: DataTypes.DATEONLY, allowNull: true },
  end_date: { type: DataTypes.DATEONLY, allowNull: true },
  type: { type: DataTypes.ENUM('monthly', 'yearly'), defaultValue: 'monthly' },
  yearly_amount_paid: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  services_completed: { type: DataTypes.INTEGER, defaultValue: 0 },
  total_services: { type: DataTypes.INTEGER, defaultValue: 0 },
  address_id: { type: DataTypes.INTEGER, allowNull: true },
  delivery_time_slot: { type: DataTypes.STRING(100), allowNull: true },
  batch_id: { type: DataTypes.INTEGER, allowNull: true },
  discount_percentage: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  discount_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  final_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  per_delivery_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true }
}, { tableName: 'water_subscriptions', timestamps: true, createdAt: 'created_at', updatedAt: false });

// 13.5. USER_WATER_DISCOUNTS
const UserWaterDiscount = sequelize.define('UserWaterDiscount', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  product_id: { type: DataTypes.INTEGER, allowNull: false },
  bottles_count: { type: DataTypes.INTEGER, allowNull: false },
  discount_percentage: { type: DataTypes.DECIMAL(5, 2), allowNull: false }
}, {
  tableName: 'user_water_discounts',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    {
      unique: true,
      fields: ['user_id', 'product_id', 'bottles_count']
    }
  ]
});

// 14. NOTIFICATIONS
const Notification = sequelize.define('Notification', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  title: { type: DataTypes.STRING(150) },
  message: { type: DataTypes.TEXT },
  type: { type: DataTypes.ENUM('reminder', 'alert', 'recharge') },
  scheduled_at: { type: DataTypes.DATE },
  sent_at: { type: DataTypes.DATE, allowNull: true },
  is_read: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'notifications', timestamps: false });

// 14.5. REFERRAL_LOGS
const ReferralLog = sequelize.define('ReferralLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  referrer_id: { type: DataTypes.INTEGER, allowNull: true },
  referred_user_id: { type: DataTypes.INTEGER, allowNull: false },
  is_salesman: { type: DataTypes.BOOLEAN, defaultValue: false },
  awarded_free_serving: { type: DataTypes.BOOLEAN, defaultValue: false },
  subscription_id: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'referral_logs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 15. CREDIT_LOG
const CreditLog = sequelize.define('CreditLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  month: { type: DataTypes.STRING(20) },
  due_amount: { type: DataTypes.DECIMAL(10, 2) },
  status: { type: DataTypes.ENUM('pending', 'paid') },
  admin_override: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'credit_log', timestamps: false });

// 16. ADDRESSES
const Address = sequelize.define('Address', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  address_line: { type: DataTypes.STRING(255) },
  city: { type: DataTypes.STRING(50) },
  pincode: { type: DataTypes.STRING(10) },
  landmark: { type: DataTypes.STRING(100) },
  latitude: { type: DataTypes.DECIMAL(10, 8), allowNull: true },
  longitude: { type: DataTypes.DECIMAL(11, 8), allowNull: true },
  is_default: { type: DataTypes.BOOLEAN, defaultValue: true },
  zone: { type: DataTypes.STRING(100), allowNull: true }
}, { tableName: 'addresses', timestamps: false });

// 17. PAYMENT_TRANSACTIONS
const PaymentTransaction = sequelize.define('PaymentTransaction', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  amount: { type: DataTypes.DECIMAL(10, 2) },
  payment_method: { type: DataTypes.ENUM('wallet', 'razorpay', 'phonepe', 'admin_assigned') },
  gateway_txn_id: { type: DataTypes.STRING(100), allowNull: true },
  status: { type: DataTypes.ENUM('success', 'failed', 'pending') },
  type: { type: DataTypes.ENUM('package_purchase', 'recharge', 'extra_item', 'yearly_booking') }
}, { tableName: 'payment_transactions', timestamps: true, createdAt: 'created_at', updatedAt: false });


// Define Associations

// Units -> Products
Product.belongsTo(Unit, { foreignKey: 'unit_id', as: 'UnitInfo' });
Unit.hasMany(Product, { foreignKey: 'unit_id', as: 'Products' });

// Packages -> target_user_id
Package.belongsTo(User, { as: 'TargetUser', foreignKey: 'target_user_id' });

// PackageFixedItem
PackageFixedItem.belongsTo(Package, { foreignKey: 'package_id' });
PackageFixedItem.belongsTo(Product, { foreignKey: 'product_id' });
Package.hasMany(PackageFixedItem, { foreignKey: 'package_id', as: 'FixedItems' });

// PackageSeasonalPool
PackageSeasonalPool.belongsTo(Package, { foreignKey: 'package_id' });
PackageSeasonalPool.belongsTo(Product, { foreignKey: 'product_id' });
Package.hasMany(PackageSeasonalPool, { foreignKey: 'package_id', as: 'SeasonalPool' });

// PackageSeasonalConfig
PackageSeasonalConfig.belongsTo(Package, { foreignKey: 'package_id' });
Package.hasOne(PackageSeasonalConfig, { foreignKey: 'package_id', as: 'SeasonalConfig' });

// Subscriptions
Subscription.belongsTo(User, { foreignKey: 'user_id' });
Subscription.belongsTo(Package, { foreignKey: 'package_id' });
User.hasMany(Subscription, { foreignKey: 'user_id' });

// SubscriptionItems
SubscriptionItem.belongsTo(Subscription, { foreignKey: 'subscription_id' });
SubscriptionItem.belongsTo(Product, { foreignKey: 'product_id' });
Subscription.hasMany(SubscriptionItem, { foreignKey: 'subscription_id', as: 'Items' });

// DeliverySchedule
DeliverySchedule.belongsTo(Subscription, { foreignKey: 'subscription_id' });
Subscription.hasMany(DeliverySchedule, { foreignKey: 'subscription_id', as: 'Schedules' });
DeliverySchedule.belongsTo(WaterSubscription, { foreignKey: 'water_subscription_id' });
WaterSubscription.hasMany(DeliverySchedule, { foreignKey: 'water_subscription_id', as: 'Schedules' });
DeliverySchedule.belongsTo(User, { as: 'DeliveryBoy', foreignKey: 'delivery_boy_id' });
User.hasMany(DeliverySchedule, { foreignKey: 'delivery_boy_id' });

// DeliveryItems
DeliveryItem.belongsTo(DeliverySchedule, { foreignKey: 'schedule_id' });
DeliveryItem.belongsTo(Product, { foreignKey: 'product_id' });
DeliverySchedule.hasMany(DeliveryItem, { foreignKey: 'schedule_id', as: 'DeliveryItems' });

// ScheduleSeasonalSelections
ScheduleSeasonalSelection.belongsTo(DeliverySchedule, { foreignKey: 'schedule_id' });
ScheduleSeasonalSelection.belongsTo(Product, { foreignKey: 'product_id' });
DeliverySchedule.hasMany(ScheduleSeasonalSelection, { foreignKey: 'schedule_id', as: 'SeasonalSelections' });


// WalletTransactions
WalletTransaction.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(WalletTransaction, { foreignKey: 'user_id' });

// PauseLog
PauseLog.belongsTo(Subscription, { foreignKey: 'subscription_id' });
Subscription.hasMany(PauseLog, { foreignKey: 'subscription_id' });
PauseLog.belongsTo(WaterSubscription, { foreignKey: 'water_subscription_id' });
WaterSubscription.hasMany(PauseLog, { foreignKey: 'water_subscription_id' });

// WaterSubscriptions
WaterSubscription.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(WaterSubscription, { foreignKey: 'user_id' });
WaterSubscription.belongsTo(Product, { foreignKey: 'product_id', as: 'Product' });
Product.hasMany(WaterSubscription, { foreignKey: 'product_id', as: 'WaterSubscriptions' });

// UserWaterDiscounts
UserWaterDiscount.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(UserWaterDiscount, { foreignKey: 'user_id', as: 'WaterDiscounts' });
UserWaterDiscount.belongsTo(Product, { foreignKey: 'product_id', as: 'Product' });
Product.hasMany(UserWaterDiscount, { foreignKey: 'product_id', as: 'WaterDiscounts' });

// Notifications
Notification.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(Notification, { foreignKey: 'user_id' });

// CreditLog
CreditLog.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(CreditLog, { foreignKey: 'user_id' });

// Addresses
Address.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(Address, { foreignKey: 'user_id' });
Subscription.belongsTo(Address, { foreignKey: 'address_id' });
Address.hasMany(Subscription, { foreignKey: 'address_id' });
WaterSubscription.belongsTo(Address, { foreignKey: 'address_id' });
Address.hasMany(WaterSubscription, { foreignKey: 'address_id' });

// PaymentTransactions
PaymentTransaction.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(PaymentTransaction, { foreignKey: 'user_id' });

// ReferralLogs
ReferralLog.belongsTo(User, { as: 'Referrer', foreignKey: 'referrer_id' });
ReferralLog.belongsTo(User, { as: 'ReferredUser', foreignKey: 'referred_user_id' });
ReferralLog.belongsTo(Subscription, { foreignKey: 'subscription_id' });
User.hasMany(ReferralLog, { foreignKey: 'referrer_id', as: 'ReferralsMade' });
User.hasMany(ReferralLog, { foreignKey: 'referred_user_id', as: 'ReferredLog' });
Subscription.hasMany(ReferralLog, { foreignKey: 'subscription_id' });


// 18. CALCULATOR_DRAFTS
const CalculatorDraft = sequelize.define('CalculatorDraft', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  margin_percent: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  services_per_month: { type: DataTypes.INTEGER, defaultValue: 1 },
  num_persons: { type: DataTypes.INTEGER, defaultValue: 2 },
  num_persons_max: { type: DataTypes.INTEGER, allowNull: true },
  calculated_price: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  max_fixed_count: { type: DataTypes.INTEGER, defaultValue: 0 },
  max_seasonal_count: { type: DataTypes.INTEGER, defaultValue: 0 },
  seasonal_quantities: { type: DataTypes.JSON, allowNull: true },
  draft_type: { type: DataTypes.STRING(50), defaultValue: 'standard' },
  target_user_id: { type: DataTypes.INTEGER, allowNull: true },
  target_mobile_number: { type: DataTypes.STRING(15), allowNull: true },
  calculation_mode: { type: DataTypes.STRING(50), defaultValue: 'highest' },
  custom_price: { type: DataTypes.DECIMAL(10, 2), allowNull: true }
}, { tableName: 'calculator_drafts', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 19. CALCULATOR_DRAFT_ITEMS
const CalculatorDraftItem = sequelize.define('CalculatorDraftItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  qty_gm: { type: DataTypes.DECIMAL(10, 2) },
  is_fixed: { type: DataTypes.BOOLEAN, defaultValue: true },
  is_seasonal: { type: DataTypes.BOOLEAN, defaultValue: false },
  purchase_price_per_gm: { type: DataTypes.DECIMAL(10, 4), allowNull: true }
}, { tableName: 'calculator_draft_items', timestamps: false });

CalculatorDraftItem.belongsTo(CalculatorDraft, { foreignKey: 'draft_id', onDelete: 'CASCADE' });
CalculatorDraftItem.belongsTo(Product, { foreignKey: 'product_id' });
CalculatorDraft.hasMany(CalculatorDraftItem, { foreignKey: 'draft_id', as: 'Items', onDelete: 'CASCADE' });
CalculatorDraft.belongsTo(User, { as: 'TargetUser', foreignKey: 'target_user_id' });

// 20. PURCHASE_LOGS
const PurchaseLog = sequelize.define('PurchaseLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  quantity: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  purchase_price_per_kg: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  selling_price_per_kg: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  total_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  purchase_date: { type: DataTypes.DATE, defaultValue: DataTypes.NOW }
}, { tableName: 'purchase_logs', timestamps: false });

PurchaseLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(PurchaseLog, { foreignKey: 'product_id', as: 'PurchaseLogs' });

// 21. RETAIL_ORDERS
const RetailOrder = sequelize.define('RetailOrder', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  total_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  delivery_charge: { type: DataTypes.DECIMAL(10, 2), defaultValue: 30.00 },
  payment_method: { type: DataTypes.ENUM('cod', 'phonepe', 'wallet'), allowNull: false },
  payment_status: { type: DataTypes.ENUM('pending', 'success', 'failed'), defaultValue: 'pending' },
  delivery_date: { type: DataTypes.DATEONLY, allowNull: false },
  actual_delivery_date: { type: DataTypes.DATEONLY, allowNull: true },
  delivery_status: { type: DataTypes.ENUM('pending', 'ready_for_delivery', 'delivered', 'cancelled', 'returned'), defaultValue: 'pending' },
  phonepe_txn_id: { type: DataTypes.STRING(100), allowNull: true },
  batch_id: { type: DataTypes.INTEGER, allowNull: true },
  delivery_boy_id: { type: DataTypes.INTEGER, allowNull: true },
  delivery_photo_url: { type: DataTypes.STRING(255), allowNull: true },
  delivery_remark: { type: DataTypes.STRING(255), allowNull: true },
  delivery_latitude: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
  delivery_longitude: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
  discount_percent: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 },
  discount_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  subtotal: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  delivery_time_slot: { type: DataTypes.STRING(100), allowNull: true },
  delivered_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'retail_orders', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

RetailOrder.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(RetailOrder, { foreignKey: 'user_id' });
RetailOrder.belongsTo(Address, { foreignKey: 'address_id' });
Address.hasMany(RetailOrder, { foreignKey: 'address_id' });
RetailOrder.belongsTo(User, { as: 'DeliveryBoy', foreignKey: 'delivery_boy_id' });
User.hasMany(RetailOrder, { foreignKey: 'delivery_boy_id' });

// 22. RETAIL_ORDER_ITEMS
const RetailOrderItem = sequelize.define('RetailOrderItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  quantity: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  packed_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  price_per_unit: { type: DataTypes.DECIMAL(10, 4), allowNull: false },
  total_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false }
}, { tableName: 'retail_order_items', timestamps: false });

RetailOrderItem.belongsTo(RetailOrder, { foreignKey: 'order_id', onDelete: 'CASCADE' });
RetailOrder.hasMany(RetailOrderItem, { foreignKey: 'order_id', as: 'Items', onDelete: 'CASCADE' });
RetailOrderItem.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(RetailOrderItem, { foreignKey: 'product_id' });

// 23. BATCHES
const Batch = sequelize.define('Batch', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' },
  is_deleted: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'batches', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

DeliverySchedule.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(DeliverySchedule, { foreignKey: 'batch_id' });

RetailOrder.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(RetailOrder, { foreignKey: 'batch_id' });

Subscription.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(Subscription, { foreignKey: 'batch_id' });

WaterSubscription.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(WaterSubscription, { foreignKey: 'batch_id' });

// 24. MISSED_PRODUCT_LOG
const MissedProductLog = sequelize.define('MissedProductLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  missed_date: { type: DataTypes.DATEONLY, allowNull: false },
  missed_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true }, // Allow null for full orders
  next_schedule_date: { type: DataTypes.DATEONLY, allowNull: true },
  source_type: { type: DataTypes.ENUM('retail', 'subscription'), allowNull: true },
  source_id: { type: DataTypes.INTEGER, allowNull: true },
  is_full_order: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'missed_product_logs', timestamps: true, createdAt: 'created_at', updatedAt: false });

MissedProductLog.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(MissedProductLog, { foreignKey: 'user_id' });
MissedProductLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(MissedProductLog, { foreignKey: 'product_id' });

// 25. RETURNED_PRODUCT_LOG
const ReturnedProductLog = sequelize.define('ReturnedProductLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  returned_date: { type: DataTypes.DATEONLY, allowNull: false },
  returned_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  next_schedule_date: { type: DataTypes.DATEONLY, allowNull: true }
}, { tableName: 'returned_product_logs', timestamps: true, createdAt: 'created_at', updatedAt: false });

ReturnedProductLog.belongsTo(User, { foreignKey: 'user_id' });
User.hasMany(ReturnedProductLog, { foreignKey: 'user_id' });
ReturnedProductLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(ReturnedProductLog, { foreignKey: 'product_id' });

// 26. WASTE_LOG
const WasteLog = sequelize.define('WasteLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  quantity: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  remark: { type: DataTypes.STRING(255), allowNull: true },
  waste_date: { type: DataTypes.DATEONLY, defaultValue: DataTypes.NOW }
}, { tableName: 'waste_logs', timestamps: true, createdAt: 'created_at', updatedAt: false });

WasteLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(WasteLog, { foreignKey: 'product_id' });

// 26.1 DAILY_STOCK_LOG (Closing Stock & Waste calculation)
const DailyStockLog = sequelize.define('DailyStockLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  opening_stock: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  purchase_qty: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  demand_qty: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  closing_stock: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  waste_qty: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
}, { tableName: 'daily_stock_logs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

DailyStockLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(DailyStockLog, { foreignKey: 'product_id' });


// 26. BATCH_PROCESSING_LOG
const BatchProcessingLog = sequelize.define('BatchProcessingLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  processed_qty_gm: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
  process_type: { type: DataTypes.STRING(50), allowNull: true, defaultValue: 'soaking' },
  expected_time_taken_minutes: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  time_taken_minutes: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 },
  start_time: { type: DataTypes.DATE, allowNull: true },
  end_time: { type: DataTypes.DATE, allowNull: true },
  completed_by_id: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'batch_processing_logs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

BatchProcessingLog.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(BatchProcessingLog, { foreignKey: 'batch_id' });
BatchProcessingLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(BatchProcessingLog, { foreignKey: 'product_id' });
BatchProcessingLog.belongsTo(User, { foreignKey: 'completed_by_id', as: 'CompletedBy' });
User.hasMany(BatchProcessingLog, { foreignKey: 'completed_by_id' });

// 27. ZONE
const Zone = sequelize.define('Zone', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' }
}, { tableName: 'zones', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// 28. LOSS_LOG
const LossLog = sequelize.define('LossLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  loss_date: { type: DataTypes.DATEONLY, allowNull: false },
  loss_qty: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  loss_type: { type: DataTypes.ENUM('spoiled/unsold', 'extra_delivered'), allowNull: false },
  purchase_price_at_loss: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
  total_loss_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 }
}, { tableName: 'loss_logs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

LossLog.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(LossLog, { foreignKey: 'product_id' });

// 29. ATTENDANCE_LOG
const AttendanceLog = sequelize.define('AttendanceLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  login_time: { type: DataTypes.DATE, allowNull: false }
}, { tableName: 'attendance_logs', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

AttendanceLog.belongsTo(User, { foreignKey: 'delivery_boy_id', as: 'DeliveryBoy' });
User.hasMany(AttendanceLog, { foreignKey: 'delivery_boy_id' });

// ==========================================
// NEW PRODUCTION WORKFLOW ENGINE MODELS
// ==========================================

const ProductionBatch = sequelize.define('ProductionBatch', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  product_id: { type: DataTypes.INTEGER, allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  total_qty_kg: { type: DataTypes.DECIMAL(10, 3), allowNull: false },
  pending_qty_kg: { type: DataTypes.DECIMAL(10, 3), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'in_progress', 'completed'), defaultValue: 'pending' }
}, { tableName: 'production_batches', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

const BatchSplit = sequelize.define('BatchSplit', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  batch_id: { type: DataTypes.INTEGER, allowNull: false },
  qty_kg: { type: DataTypes.DECIMAL(10, 3), allowNull: false },
  stage: { type: DataTypes.ENUM('pending', 'weighing_start', 'soaking', 'cleaning_cutting', 'drying', 'weighing_end', 'wrapping', 'packing', 'completed'), defaultValue: 'pending' },
  status: { type: DataTypes.ENUM('waiting', 'in_progress', 'completed'), defaultValue: 'waiting' },
  total_work_minutes: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  remaining_work_minutes: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  active_worker_count: { type: DataTypes.INTEGER, defaultValue: 0 },
  last_recalculated_at: { type: DataTypes.DATE, allowNull: true },
  stage_started_at: { type: DataTypes.DATE, allowNull: true },
  stage_completed_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'batch_splits', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

const SplitWorkerAssignment = sequelize.define('SplitWorkerAssignment', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  split_id: { type: DataTypes.INTEGER, allowNull: false },
  worker_id: { type: DataTypes.INTEGER, allowNull: false },
  joined_at: { type: DataTypes.DATE, allowNull: false },
  left_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'split_worker_assignments', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

const WorkerAttendance = sequelize.define('WorkerAttendance', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  worker_id: { type: DataTypes.INTEGER, allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  checked_in_at: { type: DataTypes.DATE, allowNull: false },
  current_status: { type: DataTypes.ENUM('inactive', 'idle', 'working'), defaultValue: 'inactive' }
}, { tableName: 'worker_attendances', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });

// Associations for Production Workflow
Product.hasMany(ProductionBatch, { foreignKey: 'product_id', as: 'production_batches' });
ProductionBatch.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });

ProductionBatch.hasMany(BatchSplit, { foreignKey: 'batch_id', as: 'splits' });
BatchSplit.belongsTo(ProductionBatch, { foreignKey: 'batch_id', as: 'batch' });

BatchSplit.hasMany(SplitWorkerAssignment, { foreignKey: 'split_id', as: 'assignments' });
SplitWorkerAssignment.belongsTo(BatchSplit, { foreignKey: 'split_id', as: 'split' });

User.hasMany(SplitWorkerAssignment, { foreignKey: 'worker_id', as: 'split_assignments' });
SplitWorkerAssignment.belongsTo(User, { foreignKey: 'worker_id', as: 'worker' });

User.hasMany(WorkerAttendance, { foreignKey: 'worker_id', as: 'attendances' });
WorkerAttendance.belongsTo(User, { foreignKey: 'worker_id', as: 'worker' });

// ==========================================
// NEW BATCH PRODUCT PROCESSING MODELS
// ==========================================

const BatchProductDemand = sequelize.define('BatchProductDemand', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  batch_id: { type: DataTypes.INTEGER, allowNull: false },
  product_id: { type: DataTypes.INTEGER, allowNull: false },
  quantity_grams: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 }
}, {
  tableName: 'batch_product_demands',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    { name: 'idx_bpd_batch_prod', fields: ['batch_id', 'product_id'] }
  ]
});

BatchProductDemand.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(BatchProductDemand, { foreignKey: 'batch_id', as: 'demands' });
BatchProductDemand.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(BatchProductDemand, { foreignKey: 'product_id' });

const BatchProductTask = sequelize.define('BatchProductTask', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  batch_id: { type: DataTypes.INTEGER, allowNull: false },
  product_id: { type: DataTypes.INTEGER, allowNull: false },
  stage: { type: DataTypes.ENUM('WEIGHING', 'SOAKING', 'CUTTING', 'DRYING', 'BUCKET_ARRANGE'), allowNull: false },
  quantity_grams: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  status: { type: DataTypes.ENUM('NOT_STARTED', 'RUNNING', 'ALARM', 'PAUSED', 'DONE'), defaultValue: 'NOT_STARTED' },
  duration_seconds: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  remaining_seconds: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  started_at: { type: DataTypes.DATE, allowNull: true },
  paused_at: { type: DataTypes.DATE, allowNull: true },
  completed_at: { type: DataTypes.DATE, allowNull: true },
  alarm_fired_at: { type: DataTypes.DATE, allowNull: true },
  drying_mode: { type: DataTypes.STRING(50), allowNull: true },
  completion_requested_by: { type: DataTypes.INTEGER, allowNull: true },
  completion_requested_at: { type: DataTypes.DATE, allowNull: true },
  completion_rejected_by: { type: DataTypes.INTEGER, allowNull: true },
  completion_rejected_at: { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: 'batch_product_tasks',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    { name: 'idx_bpt_status_stage', fields: ['status', 'stage'] },
    { name: 'idx_bpt_batch_created', fields: ['batch_id', 'created_at'] },
    { name: 'idx_bpt_batch_prod_stage', fields: ['batch_id', 'product_id', 'stage'] },
    { name: 'idx_bpt_batch_stage_status', fields: ['batch_id', 'stage', 'status'] }
  ]
});

BatchProductTask.belongsTo(Batch, { foreignKey: 'batch_id' });
Batch.hasMany(BatchProductTask, { foreignKey: 'batch_id', as: 'tasks' });
BatchProductTask.belongsTo(Product, { foreignKey: 'product_id' });
Product.hasMany(BatchProductTask, { foreignKey: 'product_id' });
BatchProductTask.belongsTo(User, { foreignKey: 'completion_requested_by', as: 'completion_requester' });
BatchProductTask.belongsTo(User, { foreignKey: 'completion_rejected_by', as: 'completion_rejecter' });

const TaskWorkerAssignment = sequelize.define('TaskWorkerAssignment', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  task_id: { type: DataTypes.INTEGER, allowNull: false },
  worker_id: { type: DataTypes.INTEGER, allowNull: false },
  joined_at: { type: DataTypes.DATE, allowNull: false },
  started_at: { type: DataTypes.DATE, allowNull: true },
  left_at: { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: 'task_worker_assignments',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    { name: 'idx_twa_task_worker_left', fields: ['task_id', 'worker_id', 'left_at'] },
    { name: 'idx_twa_worker_left', fields: ['worker_id', 'left_at'] },
    { name: 'idx_twa_task_left', fields: ['task_id', 'left_at'] }
  ]
});

TaskWorkerAssignment.belongsTo(BatchProductTask, { foreignKey: 'task_id', as: 'task' });
BatchProductTask.hasMany(TaskWorkerAssignment, { foreignKey: 'task_id', as: 'worker_assignments' });
TaskWorkerAssignment.belongsTo(User, { foreignKey: 'worker_id', as: 'worker' });
User.hasMany(TaskWorkerAssignment, { foreignKey: 'worker_id', as: 'task_assignments' });

// PUSH_TOKENS
const PushToken = sequelize.define('PushToken', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false, unique: 'uq_user' },
  token: { type: DataTypes.STRING(255), allowNull: false }
}, {
  tableName: 'pushtoken',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

PushToken.belongsTo(User, { foreignKey: 'userId', as: 'user' });
User.hasOne(PushToken, { foreignKey: 'userId', as: 'push_token' });

// REGISTERED EMAILS FOR NOTIFICATIONS (8:10 PM DAILY DEMAND EMAIL)
const RegisteredEmail = sequelize.define('RegisteredEmail', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(100), allowNull: true },
  email: { type: DataTypes.STRING(150), allowNull: false, unique: true },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' }
}, {
  tableName: 'registered_emails',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// WEBSITE HERO SECTION BANNER (DYNAMIC HERO COMPONENT FOR NEXT.JS WEBSITE)
const HeroSection = sequelize.define('HeroSection', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  badge_text: { type: DataTypes.STRING(255), allowNull: true, defaultValue: 'MANGO SEASON SPECIAL' },
  title: { type: DataTypes.STRING(255), allowNull: false, defaultValue: 'Dashheri & Langra have arrived' },
  description: { type: DataTypes.TEXT, allowNull: true, defaultValue: 'Bring home naturally sweet fruits and pesticide-free vegetables, sorted fresh and delivered with care.' },
  image_url: { type: DataTypes.STRING(500), allowNull: true, defaultValue: '/uploads/hero-banner-mango.jpg' },
  button_text: { type: DataTypes.STRING(100), allowNull: true, defaultValue: 'Shop Now' },
  button_link: { type: DataTypes.STRING(255), allowNull: true, defaultValue: '/products' },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
  order: { type: DataTypes.INTEGER, defaultValue: 0 }
}, {
  tableName: 'hero_sections',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

export {
  sequelize,
  User,
  Category,
  SubCategory,
  Unit,
  Product,
  Package,
  PackageFixedItem,
  PackageSeasonalPool,
  PackageSeasonalConfig,
  Subscription,
  SubscriptionItem,
  DeliverySchedule,
  DeliveryItem,
  ScheduleSeasonalSelection,
  WalletTransaction,
  PauseLog,
  WaterSubscription,
  UserWaterDiscount,
  Notification,
  CreditLog,
  Address,
  PaymentTransaction,
  CalculatorDraft,
  CalculatorDraftItem,
  PurchaseLog,
  RetailOrder,
  RetailOrderItem,
  Batch,
  MissedProductLog,
  ReturnedProductLog,
  BatchProcessingLog,
  Zone,
  LossLog,
  WasteLog,
  DailyStockLog,
  Franchise,
  AttendanceLog,
  ProductionBatch,
  BatchSplit,
  SplitWorkerAssignment,
  WorkerAttendance,
  ReferralLog,
  BatchProductDemand,
  BatchProductTask,
  TaskWorkerAssignment,
  PushToken,
  RegisteredEmail,
  HeroSection
};

