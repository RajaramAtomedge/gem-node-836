const Order = require('../models/Order');
const mongoose = require('mongoose');

/**
 * Get all orders for the authenticated user
 * @route GET /api/orders
 * @access Private
 */
const getUserOrders = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const {
      status,
      page = 1,
      limit = 10,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      dateFrom,
      dateTo,
      search,
      includeItems = true
    } = req.query;

    // Validation
    const pageNum = Math.max(1, parseInt(page, 10));
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10)), 50); // Max 50 orders per page
    
    if (!['asc', 'desc'].includes(sortOrder)) {
      return res.status(400).json({
        success: false,
        message: 'sortOrder must be either "asc" or "desc"'
      });
    }

    const validSortFields = ['createdAt', 'updatedAt', 'totalAmount', 'orderNumber', 'status'];
    if (!validSortFields.includes(sortBy)) {
      return res.status(400).json({
        success: false,
        message: `sortBy must be one of: ${validSortFields.join(', ')}`
      });
    }

    // Build query
    const query = { user: userId };
    
    // Status filter
    if (status) {
      const validStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
      if (validStatuses.includes(status)) {
        query.status = status;
      } else {
        return res.status(400).json({
          success: false,
          message: `Invalid status. Valid statuses: ${validStatuses.join(', ')}`
        });
      }
    }

    // Date range filter
    if (dateFrom || dateTo) {
      query.createdAt = {};
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        if (isNaN(fromDate.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid dateFrom format. Use YYYY-MM-DD or ISO string'
          });
        }
        query.createdAt.$gte = fromDate;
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
        query.createdAt.$lte = toDate;
      }
    }

    // Search filter (order number or product name)
    if (search) {
      const searchRegex = { $regex: search.trim(), $options: 'i' };
      query.$or = [
        { orderNumber: searchRegex },
        { 'items.productSnapshot.name': searchRegex },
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
      { $match: query },
      { $sort: sort },
      {
        $facet: {
          orders: [
            { $skip: skip },
            { $limit: limitNum },
            {
              $lookup: {
                from: 'products',
                localField: 'items.product',
                foreignField: '_id',
                as: 'productDetails'
              }
            }
          ],
          totalCount: [
            { $count: 'count' }
          ],
          summary: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                totalSpent: { $sum: '$totalAmount' },
                averageOrderValue: { $avg: '$totalAmount' },
                statusBreakdown: {
                  $push: '$status'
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
      totalSpent: 0,
      averageOrderValue: 0,
      statusBreakdown: []
    };

    // Process status breakdown
    const statusCounts = {};
    summary.statusBreakdown.forEach(status => {
      statusCounts[status] = (statusCounts[status] || 0) + 1;
    });
    summary.statusCounts = statusCounts;
    delete summary.statusBreakdown;

    // Enrich order data
    const enrichedOrders = orders.map(order => {
      const enrichedOrder = {
        ...order,
        formattedOrderNumber: `#${order.orderNumber}`,
        totalItems: order.items.reduce((sum, item) => sum + item.quantity, 0),
        orderAge: Date.now() - new Date(order.createdAt).getTime(),
        progressPercentage: getProgressPercentage(order.status),
        canCancel: canCancelOrder(order),
        canReturn: canReturnOrder(order),
        estimatedDeliveryStatus: getDeliveryStatus(order)
      };

      // Remove sensitive internal data
      delete enrichedOrder.internalNotes;
      delete enrichedOrder.deviceInfo;
      
      // Optionally exclude items for lighter response
      if (includeItems === 'false') {
        enrichedOrder.itemsCount = enrichedOrder.items.length;
        delete enrichedOrder.items;
      }

      return enrichedOrder;
    });

    // Calculate pagination info
    const totalPages = Math.ceil(totalOrders / limitNum);
    const hasNextPage = pageNum < totalPages;
    const hasPrevPage = pageNum > 1;

    res.status(200).json({
      success: true,
      message: totalOrders > 0 ? 'Orders retrieved successfully' : 'No orders found',
      data: {
        orders: enrichedOrders,
        pagination: {
          currentPage: pageNum,
          totalPages,
          totalOrders,
          hasNextPage,
          hasPrevPage,
          limit: limitNum
        },
        summary: {
          totalOrders: summary.totalOrders,
          totalSpent: parseFloat(summary.totalSpent.toFixed(2)),
          averageOrderValue: parseFloat(summary.averageOrderValue.toFixed(2)),
          statusCounts
        },
        filters: {
          status,
          dateFrom,
          dateTo,
          search,
          sortBy,
          sortOrder
        }
      }
    });

  } catch (error) {
    console.error('Error in getUserOrders:', error);
    next(error);
  }
};

/**
 * Get order statistics for the user
 * @route GET /api/orders/stats
 * @access Private
 */
const getOrderStats = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { period = '30' } = req.query;
    
    const days = Math.min(Math.max(1, parseInt(period, 10)), 365); // Max 1 year
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const stats = await Order.aggregate([
      {
        $match: {
          user: new mongoose.Types.ObjectId(userId),
          createdAt: { $gte: startDate }
        }
      },
      {
        $facet: {
          overview: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                totalSpent: { $sum: '$totalAmount' },
                averageOrderValue: { $avg: '$totalAmount' },
                totalItems: { $sum: { $sum: '$items.quantity' } }
              }
            }
          ],
          statusBreakdown: [
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 },
                totalValue: { $sum: '$totalAmount' }
              }
            }
          ],
          monthlyTrend: [
            {
              $group: {
                _id: {
                  year: { $year: '$createdAt' },
                  month: { $month: '$createdAt' }
                },
                orders: { $sum: 1 },
                spent: { $sum: '$totalAmount' }
              }
            },
            { $sort: { '_id.year': 1, '_id.month': 1 } }
          ],
          topCategories: [
            { $unwind: '$items' },
            {
              $group: {
                _id: '$items.productSnapshot.category',
                orders: { $sum: 1 },
                spent: { $sum: '$items.totalPrice' },
                items: { $sum: '$items.quantity' }
              }
            },
            { $sort: { spent: -1 } },
            { $limit: 5 }
          ]
        }
      }
    ]);

    const result = stats[0];
    const overview = result.overview[0] || {
      totalOrders: 0,
      totalSpent: 0,
      averageOrderValue: 0,
      totalItems: 0
    };

    // Process status breakdown
    const statusBreakdown = {};
    result.statusBreakdown.forEach(item => {
      statusBreakdown[item._id] = {
        count: item.count,
        totalValue: parseFloat(item.totalValue.toFixed(2))
      };
    });

    // Process monthly trend
    const monthlyTrend = result.monthlyTrend.map(item => ({
      period: `${item._id.year}-${String(item._id.month).padStart(2, '0')}`,
      orders: item.orders,
      spent: parseFloat(item.spent.toFixed(2))
    }));

    // Process top categories
    const topCategories = result.topCategories.map(item => ({
      category: item._id || 'Uncategorized',
      orders: item.orders,
      spent: parseFloat(item.spent.toFixed(2)),
      items: item.items
    }));

    res.status(200).json({
      success: true,
      message: 'Order statistics retrieved successfully',
      data: {
        period: `${days} days`,
        overview: {
          totalOrders: overview.totalOrders,
          totalSpent: parseFloat(overview.totalSpent.toFixed(2)),
          averageOrderValue: parseFloat(overview.averageOrderValue.toFixed(2)),
          totalItems: overview.totalItems
        },
        statusBreakdown,
        monthlyTrend,
        topCategories
      }
    });

  } catch (error) {
    console.error('Error in getOrderStats:', error);
    next(error);
  }
};

/**
 * Get recent orders (last 5)
 * @route GET /api/orders/recent
 * @access Private
 */
const getRecentOrders = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(parseInt(req.query.limit, 10) || 5, 10); // Max 10 recent orders

    const recentOrders = await Order.find({ user: userId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('orderNumber status totalAmount currency createdAt items')
      .populate('items.product', 'name imageUrl')
      .lean();

    const enrichedOrders = recentOrders.map(order => ({
      ...order,
      formattedOrderNumber: `#${order.orderNumber}`,
      totalItems: order.items.reduce((sum, item) => sum + item.quantity, 0),
      progressPercentage: getProgressPercentage(order.status)
    }));

    res.status(200).json({
      success: true,
      message: 'Recent orders retrieved successfully',
      data: {
        orders: enrichedOrders,
        count: enrichedOrders.length
      }
    });

  } catch (error) {
    console.error('Error in getRecentOrders:', error);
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

// Helper function to check if order can be cancelled
function canCancelOrder(order) {
  const cancellableStatuses = ['pending', 'confirmed'];
  return cancellableStatuses.includes(order.status);
}

// Helper function to check if order can be returned
function canReturnOrder(order) {
  if (order.status !== 'delivered') return false;
  
  const deliveredDate = order.shippingInfo?.deliveredAt || order.actualDelivery;
  if (!deliveredDate) return false;
  
  const daysSinceDelivery = (Date.now() - new Date(deliveredDate).getTime()) / (1000 * 60 * 60 * 24);
  return daysSinceDelivery <= 30; // 30-day return window
}

// Helper function to get delivery status
function getDeliveryStatus(order) {
  if (!order.estimatedDelivery) return null;
  
  const now = new Date();
  const estimated = new Date(order.estimatedDelivery);
  const diffDays = Math.ceil((estimated - now) / (1000 * 60 * 60 * 24));
  
  if (order.status === 'delivered') return 'delivered';
  if (diffDays < 0) return 'delayed';
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'tomorrow';
  return `in ${diffDays} days`;
}

module.exports = {
  getUserOrders,
  getOrderStats,
  getRecentOrders
};