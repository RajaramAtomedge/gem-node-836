const Order = require('../models/Order');
const OrderAnalytics = require('../models/OrderAnalytics');
const AdminLog = require('../models/AdminLog');
const User = require('../models/User');
const Product = require('../models/Product');
const mongoose = require('mongoose');

/**
 * Get all orders (Admin only)
 * @route GET /api/admin/orders
 * @access Admin
 */
const getAllOrders = async (req, res, next) => {
  const startTime = Date.now();
  
  try {
    const {
      page = 1,
      limit = 20,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      status,
      paymentStatus,
      shippingMethod,
      dateFrom,
      dateTo,
      search,
      minAmount,
      maxAmount,
      customerId,
      orderSource,
      includeItems = true,
      includeCustomer = true,
      export: exportData = false,
      analytics = false
    } = req.query;

    // Validation
    const pageNum = Math.max(1, parseInt(page, 10));
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10)), 100); // Max 100 orders per page
    
    const validSortFields = [
      'orderNumber', 'totalAmount', 'createdAt', 'updatedAt', 'status', 
      'user', 'paymentInfo.paymentStatus', 'shippingInfo.method'
    ];
    
    if (!validSortFields.includes(sortBy)) {
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'view_orders',
        resource: 'order',
        method: 'GET',
        endpoint: '/api/admin/orders',
        query: req.query,
        status: 'failed',
        statusCode: 400,
        message: 'Invalid sortBy field',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        duration: Date.now() - startTime,
        severity: 'low'
      });
      
      return res.status(400).json({
        success: false,
        message: `Invalid sortBy field. Valid fields: ${validSortFields.join(', ')}`
      });
    }

    // Build query filter
    const filter = {};
    
    // Status filter
    if (status) {
      const validStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
      if (validStatuses.includes(status)) {
        filter.status = status;
      } else {
        return res.status(400).json({
          success: false,
          message: `Invalid status. Valid statuses: ${validStatuses.join(', ')}`
        });
      }
    }
    
    // Payment status filter
    if (paymentStatus) {
      const validPaymentStatuses = ['pending', 'processing', 'completed', 'failed', 'cancelled', 'refunded', 'partially_refunded'];
      if (validPaymentStatuses.includes(paymentStatus)) {
        filter['paymentInfo.paymentStatus'] = paymentStatus;
      } else {
        return res.status(400).json({
          success: false,
          message: `Invalid payment status. Valid statuses: ${validPaymentStatuses.join(', ')}`
        });
      }
    }
    
    // Shipping method filter
    if (shippingMethod) {
      const validShippingMethods = ['standard', 'express', 'overnight', 'pickup'];
      if (validShippingMethods.includes(shippingMethod)) {
        filter['shippingInfo.method'] = shippingMethod;
      }
    }
    
    // Amount range filter
    if (minAmount || maxAmount) {
      filter.totalAmount = {};
      if (minAmount) filter.totalAmount.$gte = parseFloat(minAmount);
      if (maxAmount) filter.totalAmount.$lte = parseFloat(maxAmount);
    }
    
    // Date range filter
    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        if (isNaN(fromDate.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid dateFrom format. Use YYYY-MM-DD or ISO string'
          });
        }
        filter.createdAt.$gte = fromDate;
      }
      if (dateTo) {
        const toDate = new Date(dateTo);
        if (isNaN(toDate.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid dateTo format. Use YYYY-MM-DD or ISO string'
          });
        }
        // Set to end of day
        toDate.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = toDate;
      }
    }
    
    // Customer filter
    if (customerId) {
      if (mongoose.Types.ObjectId.isValid(customerId)) {
        filter.user = customerId;
      } else {
        return res.status(400).json({
          success: false,
          message: 'Invalid customer ID format'
        });
      }
    }
    
    // Order source filter
    if (orderSource) {
      const validSources = ['web', 'mobile_app', 'phone', 'in_store', 'api'];
      if (validSources.includes(orderSource)) {
        filter.orderSource = orderSource;
      }
    }
    
    // Search filter
    if (search) {
      const searchRegex = { $regex: search.trim(), $options: 'i' };
      filter.$or = [
        { orderNumber: searchRegex },
        { 'shippingAddress.fullName': searchRegex },
        { 'shippingAddress.email': searchRegex },
        { 'shippingInfo.trackingNumber': searchRegex },
        { notes: searchRegex },
        { customerNotes: searchRegex }
      ];
    }

    // Build sort
    const sort = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;

    // Calculate pagination
    const skip = (pageNum - 1) * limitNum;

    // Build aggregation pipeline
    const pipeline = [
      { $match: filter },
      { $sort: sort },
      {
        $facet: {
          orders: [
            { $skip: skip },
            { $limit: limitNum },
            // Lookup user details if requested
            ...(includeCustomer === 'true' ? [{
              $lookup: {
                from: 'users',
                localField: 'user',
                foreignField: '_id',
                as: 'customerDetails',
                pipeline: [{
                  $project: {
                    firstName: 1,
                    lastName: 1,
                    email: 1,
                    phone: 1,
                    createdAt: 1
                  }
                }]
              }
            }, {
              $unwind: {
                path: '$customerDetails',
                preserveNullAndEmptyArrays: true
              }
            }] : []),
            // Lookup product details for items if requested
            ...(includeItems === 'true' ? [{
              $lookup: {
                from: 'products',
                localField: 'items.product',
                foreignField: '_id',
                as: 'productDetails'
              }
            }] : [])
          ],
          totalCount: [
            { $count: 'count' }
          ],
          summary: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                totalRevenue: { $sum: '$totalAmount' },
                averageOrderValue: { $avg: '$totalAmount' },
                statusBreakdown: {
                  $push: '$status'
                },
                paymentStatusBreakdown: {
                  $push: '$paymentInfo.paymentStatus'
                },
                shippingMethodBreakdown: {
                  $push: '$shippingInfo.method'
                }
              }
            }
          ]
        }
      }
    ];

    const [result] = await Order.aggregate(pipeline);
    const orders = result.orders || [];
    const totalOrders = result.totalCount[0]?.count || 0;
    const summary = result.summary[0] || {
      totalOrders: 0,
      totalRevenue: 0,
      averageOrderValue: 0,
      statusBreakdown: [],
      paymentStatusBreakdown: [],
      shippingMethodBreakdown: []
    };

    // Process breakdowns
    const processBreakdown = (items) => {
      const breakdown = {};
      items.forEach(item => {
        breakdown[item] = (breakdown[item] || 0) + 1;
      });
      return breakdown;
    };

    const processedSummary = {
      ...summary,
      statusBreakdown: processBreakdown(summary.statusBreakdown),
      paymentStatusBreakdown: processBreakdown(summary.paymentStatusBreakdown),
      shippingMethodBreakdown: processBreakdown(summary.shippingMethodBreakdown)
    };

    // Enrich order data with admin-specific information
    const enrichedOrders = orders.map(order => {
      const enrichedOrder = {
        ...order,
        formattedOrderNumber: `#${order.orderNumber}`,
        orderAge: Date.now() - new Date(order.createdAt).getTime(),
        progressPercentage: getProgressPercentage(order.status),
        estimatedProfit: calculateEstimatedProfit(order),
        riskScore: calculateRiskScore(order),
        fulfillmentPriority: getFulfillmentPriority(order)
      };

      // Add product details to items if included
      if (includeItems === 'true' && order.productDetails) {
        enrichedOrder.items = enrichedOrder.items.map(item => {
          const productDetail = order.productDetails.find(p => p._id.toString() === item.product.toString());
          return {
            ...item,
            productDetails: productDetail ? {
              _id: productDetail._id,
              name: productDetail.name,
              sku: productDetail.sku,
              imageUrl: productDetail.imageUrl,
              category: productDetail.category,
              isActive: productDetail.isActive
            } : null
          };
        });
      }

      // Remove sensitive internal data for non-admin roles
      if (req.user.role !== 'admin') {
        delete enrichedOrder.internalNotes;
        delete enrichedOrder.deviceInfo;
        delete enrichedOrder.riskScore;
      }

      return enrichedOrder;
    });

    // Get analytics data if requested
    let analyticsData = null;
    if (analytics === 'true') {
      analyticsData = await getOrderAnalytics(filter);
    }

    // Calculate pagination info
    const totalPages = Math.ceil(totalOrders / limitNum);
    const hasNextPage = pageNum < totalPages;
    const hasPrevPage = pageNum > 1;

    const duration = Date.now() - startTime;

    // Log the action
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'view_orders',
      resource: 'order',
      method: 'GET',
      endpoint: '/api/admin/orders',
      query: req.query,
      status: 'success',
      statusCode: 200,
      message: `Retrieved ${orders.length} orders`,
      affectedRecords: orders.length,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'low',
      tags: ['order_management', 'data_access']
    });

    // Handle export request
    if (exportData === 'true') {
      const exportFilename = `orders_export_${new Date().toISOString().split('T')[0]}.json`;
      
      res.setHeader('Content-Disposition', `attachment; filename=${exportFilename}`);
      res.setHeader('Content-Type', 'application/json');
      
      return res.status(200).json({
        exportInfo: {
          filename: exportFilename,
          totalRecords: totalOrders,
          exportedAt: new Date().toISOString(),
          filters: filter,
          generatedBy: req.user.id
        },
        data: enrichedOrders
      });
    }

    // Standard response
    const response = {
      success: true,
      message: `Retrieved ${orders.length} orders successfully`,
      data: {
        orders: enrichedOrders,
        pagination: {
          currentPage: pageNum,
          totalPages,
          totalOrders,
          hasNextPage,
          hasPrevPage,
          limit: limitNum,
          showing: `${skip + 1}-${Math.min(skip + limitNum, totalOrders)} of ${totalOrders}`
        },
        summary: {
          totalOrders: processedSummary.totalOrders,
          totalRevenue: parseFloat((processedSummary.totalRevenue || 0).toFixed(2)),
          averageOrderValue: parseFloat((processedSummary.averageOrderValue || 0).toFixed(2)),
          statusBreakdown: processedSummary.statusBreakdown,
          paymentStatusBreakdown: processedSummary.paymentStatusBreakdown,
          shippingMethodBreakdown: processedSummary.shippingMethodBreakdown
        },
        filters: {
          status,
          paymentStatus,
          shippingMethod,
          dateFrom,
          dateTo,
          search,
          amountRange: minAmount || maxAmount ? { min: minAmount, max: maxAmount } : null,
          customerId,
          orderSource,
          sortBy,
          sortOrder
        },
        metadata: {
          queryDuration: `${duration}ms`,
          timestamp: new Date().toISOString(),
          requestedBy: req.user.id,
          includeItems: includeItems === 'true',
          includeCustomer: includeCustomer === 'true'
        }
      }
    };

    // Add analytics to response if requested
    if (analyticsData) {
      response.data.analytics = analyticsData;
    }

    res.status(200).json(response);

  } catch (error) {
    const duration = Date.now() - startTime;
    
    console.error('Error in getAllOrders (Admin):', error);
    
    // Log the error
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'view_orders',
      resource: 'order',
      method: 'GET',
      endpoint: '/api/admin/orders',
      query: req.query,
      status: 'error',
      statusCode: 500,
      message: error.message,
      errorCode: error.name,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'medium',
      tags: ['error', 'order_management']
    });
    
    next(error);
  }
};

/**
 * Get order statistics for admin dashboard
 * @route GET /api/admin/orders/stats
 * @access Admin
 */
const getOrderStats = async (req, res, next) => {
  const startTime = Date.now();
  
  try {
    const { period = '30', includeAnalytics = false } = req.query;
    const days = Math.min(Math.max(1, parseInt(period, 10)), 365);
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const stats = await Order.aggregate([
      {
        $facet: {
          overview: [
            {
              $match: {
                createdAt: { $gte: startDate }
              }
            },
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                totalRevenue: { $sum: '$totalAmount' },
                averageOrderValue: { $avg: '$totalAmount' },
                totalItems: { $sum: { $sum: '$items.quantity' } },
                uniqueCustomers: { $addToSet: '$user' }
              }
            },
            {
              $project: {
                totalOrders: 1,
                totalRevenue: 1,
                averageOrderValue: 1,
                totalItems: 1,
                uniqueCustomers: { $size: '$uniqueCustomers' }
              }
            }
          ],
          statusBreakdown: [
            {
              $match: {
                createdAt: { $gte: startDate }
              }
            },
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 },
                totalValue: { $sum: '$totalAmount' }
              }
            }
          ],
          dailyTrends: [
            {
              $match: {
                createdAt: { $gte: startDate }
              }
            },
            {
              $group: {
                _id: {
                  date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }
                },
                orders: { $sum: 1 },
                revenue: { $sum: '$totalAmount' },
                uniqueCustomers: { $addToSet: '$user' }
              }
            },
            {
              $project: {
                date: '$_id.date',
                orders: 1,
                revenue: 1,
                uniqueCustomers: { $size: '$uniqueCustomers' }
              }
            },
            { $sort: { '_id.date': 1 } }
          ],
          topCustomers: [
            {
              $match: {
                createdAt: { $gte: startDate }
              }
            },
            {
              $group: {
                _id: '$user',
                orderCount: { $sum: 1 },
                totalSpent: { $sum: '$totalAmount' },
                averageOrderValue: { $avg: '$totalAmount' }
              }
            },
            { $sort: { totalSpent: -1 } },
            { $limit: 10 },
            {
              $lookup: {
                from: 'users',
                localField: '_id',
                foreignField: '_id',
                as: 'customerInfo',
                pipeline: [{
                  $project: {
                    firstName: 1,
                    lastName: 1,
                    email: 1
                  }
                }]
              }
            },
            {
              $unwind: '$customerInfo'
            }
          ]
        }
      }
    ]);

    const result = stats[0];
    const overview = result.overview[0] || {
      totalOrders: 0,
      totalRevenue: 0,
      averageOrderValue: 0,
      totalItems: 0,
      uniqueCustomers: 0
    };

    // Process status breakdown
    const statusBreakdown = {};
    result.statusBreakdown.forEach(item => {
      statusBreakdown[item._id] = {
        count: item.count,
        totalValue: parseFloat(item.totalValue.toFixed(2)),
        percentage: overview.totalOrders > 0 ? ((item.count / overview.totalOrders) * 100).toFixed(2) : 0
      };
    });

    // Process daily trends
    const dailyTrends = result.dailyTrends.map(item => ({
      date: item.date,
      orders: item.orders,
      revenue: parseFloat(item.revenue.toFixed(2)),
      uniqueCustomers: item.uniqueCustomers
    }));

    // Process top customers
    const topCustomers = result.topCustomers.map(item => ({
      customerId: item._id,
      name: `${item.customerInfo.firstName} ${item.customerInfo.lastName}`,
      email: item.customerInfo.email,
      orderCount: item.orderCount,
      totalSpent: parseFloat(item.totalSpent.toFixed(2)),
      averageOrderValue: parseFloat(item.averageOrderValue.toFixed(2))
    }));

    const duration = Date.now() - startTime;

    // Log the action
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'view_analytics',
      resource: 'order',
      method: 'GET',
      endpoint: '/api/admin/orders/stats',
      query: req.query,
      status: 'success',
      statusCode: 200,
      message: 'Order statistics retrieved',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'low',
      tags: ['analytics', 'order_management']
    });

    res.status(200).json({
      success: true,
      message: 'Order statistics retrieved successfully',
      data: {
        period: `${days} days`,
        overview: {
          totalOrders: overview.totalOrders,
          totalRevenue: parseFloat(overview.totalRevenue.toFixed(2)),
          averageOrderValue: parseFloat(overview.averageOrderValue.toFixed(2)),
          totalItems: overview.totalItems,
          uniqueCustomers: overview.uniqueCustomers
        },
        trends: {
          daily: dailyTrends
        },
        breakdown: {
          status: statusBreakdown
        },
        insights: {
          topCustomers
        },
        metadata: {
          generatedAt: new Date().toISOString(),
          queryDuration: `${duration}ms`,
          requestedBy: req.user.id
        }
      }
    });

  } catch (error) {
    const duration = Date.now() - startTime;
    
    console.error('Error in getOrderStats:', error);
    
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'view_analytics',
      resource: 'order',
      method: 'GET',
      endpoint: '/api/admin/orders/stats',
      query: req.query,
      status: 'error',
      statusCode: 500,
      message: error.message,
      errorCode: error.name,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'medium',
      tags: ['error', 'analytics']
    });
    
    next(error);
  }
};

// Helper function to get progress percentage
function getProgressPercentage(status) {
  const statusProgress = {
    pending: 10,
    confirmed: 25,
    processing: 50,
    shipped: 75,
    delivered: 100,
    cancelled: 0,
    refunded: 0
  };
  return statusProgress[status] || 0;
}

// Helper function to calculate estimated profit
function calculateEstimatedProfit(order) {
  // Placeholder calculation - would use actual cost data
  const estimatedCostRatio = 0.6; // Assuming 60% cost, 40% profit
  return order.totalAmount * (1 - estimatedCostRatio);
}

// Helper function to calculate risk score
function calculateRiskScore(order) {
  let riskScore = 0;
  
  // High amount orders
  if (order.totalAmount > 1000) riskScore += 20;
  
  // Rush delivery
  if (order.shippingInfo?.method === 'overnight') riskScore += 10;
  
  // International shipping
  if (order.shippingAddress?.country !== 'United States') riskScore += 15;
  
  // Multiple items
  if (order.items?.length > 5) riskScore += 5;
  
  return Math.min(riskScore, 100);
}

// Helper function to get fulfillment priority
function getFulfillmentPriority(order) {
  if (order.shippingInfo?.method === 'overnight') return 'urgent';
  if (order.shippingInfo?.method === 'express') return 'high';
  if (order.totalAmount > 500) return 'high';
  if (order.status === 'processing') return 'medium';
  return 'normal';
}

// Helper function to get order analytics
async function getOrderAnalytics(filter) {
  try {
    const analytics = await OrderAnalytics.findOne({
      date: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      period: 'daily',
      isComplete: true
    }).sort({ date: -1 });

    return analytics ? {
      lastUpdated: analytics.lastUpdated,
      metrics: analytics.metrics,
      performance: analytics.performance,
      trends: analytics.trends
    } : null;
  } catch (error) {
    console.error('Error getting order analytics:', error);
    return null;
  }
}

module.exports = {
  getAllOrders,
  getOrderStats
};