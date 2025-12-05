const Product = require('../models/Product');
const AdminLog = require('../models/AdminLog');
const mongoose = require('mongoose');

/**
 * Get all products for admin with advanced filtering and analytics
 * @route GET /api/admin/products
 * @access Admin
 */
const getAllProducts = async (req, res, next) => {
  const startTime = Date.now();
  
  try {
    const {
      page = 1,
      limit = 20,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      status,
      category,
      brand,
      inStock,
      lowStock,
      search,
      priceMin,
      priceMax,
      dateFrom,
      dateTo,
      includeInactive = false,
      fields,
      export: exportData = false,
      analytics = false
    } = req.query;

    // Validation
    const pageNum = Math.max(1, parseInt(page, 10));
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10)), 100); // Max 100 products per page
    
    const validSortFields = [
      'name', 'price', 'category', 'brand', 'stockQuantity', 
      'createdAt', 'updatedAt', 'inStock', 'isActive'
    ];
    
    if (!validSortFields.includes(sortBy)) {
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'view_products',
        resource: 'product',
        method: 'GET',
        endpoint: '/api/admin/products',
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
    
    // Include inactive products only if explicitly requested
    if (!includeInactive) {
      filter.isActive = true;
    } else if (status) {
      filter.isActive = status === 'active';
    }
    
    // Category filter
    if (category) {
      filter.category = { $regex: category, $options: 'i' };
    }
    
    // Brand filter
    if (brand) {
      filter.brand = { $regex: brand, $options: 'i' };
    }
    
    // Stock filters
    if (inStock !== undefined) {
      filter.inStock = inStock === 'true';
    }
    
    if (lowStock === 'true') {
      filter.stockQuantity = { $lte: 10 };
    }
    
    // Price range filter
    if (priceMin || priceMax) {
      filter.price = {};
      if (priceMin) filter.price.$gte = parseFloat(priceMin);
      if (priceMax) filter.price.$lte = parseFloat(priceMax);
    }
    
    // Date range filter
    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
      if (dateTo) filter.createdAt.$lte = new Date(dateTo);
    }
    
    // Search filter
    if (search) {
      const searchRegex = { $regex: search, $options: 'i' };
      filter.$or = [
        { name: searchRegex },
        { description: searchRegex },
        { sku: searchRegex },
        { brand: searchRegex },
        { category: searchRegex },
        { tags: { $in: [searchRegex] } }
      ];
    }

    // Build sort
    const sort = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;

    // Field selection
    let selectFields = null;
    if (fields) {
      const allowedFields = [
        'name', 'description', 'price', 'category', 'brand', 'sku',
        'stockQuantity', 'inStock', 'isActive', 'imageUrl', 'tags',
        'specifications', 'createdAt', 'updatedAt'
      ];
      const requestedFields = fields.split(',').filter(field => allowedFields.includes(field.trim()));
      if (requestedFields.length > 0) {
        selectFields = requestedFields.join(' ');
      }
    }

    // Calculate pagination
    const skip = (pageNum - 1) * limitNum;

    // Execute queries with aggregation for better performance
    const pipeline = [
      { $match: filter },
      {
        $facet: {
          products: [
            { $sort: sort },
            { $skip: skip },
            { $limit: limitNum },
            ...(selectFields ? [{ $project: selectFields.split(' ').reduce((acc, field) => ({ ...acc, [field]: 1 }), {}) }] : [])
          ],
          totalCount: [
            { $count: 'count' }
          ],
          analytics: analytics === 'true' ? [
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                activeProducts: { $sum: { $cond: ['$isActive', 1, 0] } },
                inactiveProducts: { $sum: { $cond: ['$isActive', 0, 1] } },
                inStockProducts: { $sum: { $cond: ['$inStock', 1, 0] } },
                outOfStockProducts: { $sum: { $cond: ['$inStock', 0, 1] } },
                lowStockProducts: { $sum: { $cond: [{ $lte: ['$stockQuantity', 10] }, 1, 0] } },
                averagePrice: { $avg: '$price' },
                totalInventoryValue: { $sum: { $multiply: ['$price', '$stockQuantity'] } },
                categoryBreakdown: {
                  $push: '$category'
                },
                brandBreakdown: {
                  $push: '$brand'
                }
              }
            }
          ] : []
        }
      }
    ];

    const [result] = await Product.aggregate(pipeline);
    const products = result.products || [];
    const totalProducts = result.totalCount[0]?.count || 0;
    const analyticsData = result.analytics[0] || null;

    // Process analytics data if requested
    let processedAnalytics = null;
    if (analytics === 'true' && analyticsData) {
      // Process category breakdown
      const categoryCount = {};
      analyticsData.categoryBreakdown.forEach(cat => {
        categoryCount[cat] = (categoryCount[cat] || 0) + 1;
      });
      
      // Process brand breakdown
      const brandCount = {};
      analyticsData.brandBreakdown.forEach(brand => {
        if (brand) {
          brandCount[brand] = (brandCount[brand] || 0) + 1;
        }
      });
      
      processedAnalytics = {
        overview: {
          totalProducts: analyticsData.totalProducts,
          activeProducts: analyticsData.activeProducts,
          inactiveProducts: analyticsData.inactiveProducts,
          inStockProducts: analyticsData.inStockProducts,
          outOfStockProducts: analyticsData.outOfStockProducts,
          lowStockProducts: analyticsData.lowStockProducts,
          averagePrice: parseFloat((analyticsData.averagePrice || 0).toFixed(2)),
          totalInventoryValue: parseFloat((analyticsData.totalInventoryValue || 0).toFixed(2))
        },
        breakdown: {
          categories: Object.entries(categoryCount)
            .sort(([,a], [,b]) => b - a)
            .slice(0, 10)
            .map(([name, count]) => ({ name, count })),
          brands: Object.entries(brandCount)
            .sort(([,a], [,b]) => b - a)
            .slice(0, 10)
            .map(([name, count]) => ({ name, count }))
        }
      };
    }

    // Calculate pagination info
    const totalPages = Math.ceil(totalProducts / limitNum);
    const hasNextPage = pageNum < totalPages;
    const hasPrevPage = pageNum > 1;

    // Enrich products with admin-specific data
    const enrichedProducts = products.map(product => ({
      ...product,
      stockStatus: getStockStatus(product.stockQuantity),
      inventoryValue: product.price * product.stockQuantity,
      lastUpdated: product.updatedAt,
      daysSinceCreated: Math.floor((Date.now() - new Date(product.createdAt).getTime()) / (1000 * 60 * 60 * 24))
    }));

    const duration = Date.now() - startTime;

    // Log the action
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'view_products',
      resource: 'product',
      method: 'GET',
      endpoint: '/api/admin/products',
      query: req.query,
      status: 'success',
      statusCode: 200,
      message: `Retrieved ${products.length} products`,
      affectedRecords: products.length,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'low',
      tags: ['product_management', 'data_access']
    });

    // Handle export request
    if (exportData === 'true') {
      const exportFilename = `products_export_${new Date().toISOString().split('T')[0]}.json`;
      
      res.setHeader('Content-Disposition', `attachment; filename=${exportFilename}`);
      res.setHeader('Content-Type', 'application/json');
      
      return res.status(200).json({
        exportInfo: {
          filename: exportFilename,
          totalRecords: totalProducts,
          exportedAt: new Date().toISOString(),
          filters: filter
        },
        data: enrichedProducts
      });
    }

    // Standard response
    const response = {
      success: true,
      message: `Retrieved ${products.length} products successfully`,
      data: {
        products: enrichedProducts,
        pagination: {
          currentPage: pageNum,
          totalPages,
          totalProducts,
          hasNextPage,
          hasPrevPage,
          limit: limitNum,
          showing: `${skip + 1}-${Math.min(skip + limitNum, totalProducts)} of ${totalProducts}`
        },
        filters: {
          status,
          category,
          brand,
          inStock,
          lowStock,
          search,
          priceRange: priceMin || priceMax ? { min: priceMin, max: priceMax } : null,
          dateRange: dateFrom || dateTo ? { from: dateFrom, to: dateTo } : null,
          sortBy,
          sortOrder,
          includeInactive
        },
        metadata: {
          queryDuration: `${duration}ms`,
          timestamp: new Date().toISOString(),
          requestedBy: req.user.id,
          apiVersion: '1.0'
        }
      }
    };

    // Add analytics to response if requested
    if (processedAnalytics) {
      response.data.analytics = processedAnalytics;
    }

    res.status(200).json(response);

  } catch (error) {
    const duration = Date.now() - startTime;
    
    console.error('Error in getAllProducts (Admin):', error);
    
    // Log the error
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'view_products',
      resource: 'product',
      method: 'GET',
      endpoint: '/api/admin/products',
      query: req.query,
      status: 'error',
      statusCode: 500,
      message: error.message,
      errorCode: error.name,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'medium',
      tags: ['error', 'product_management']
    });
    
    next(error);
  }
};

/**
 * Get product statistics for admin dashboard
 * @route GET /api/admin/products/stats
 * @access Admin
 */
const getProductStats = async (req, res, next) => {
  const startTime = Date.now();
  
  try {
    const { period = '30' } = req.query;
    const days = Math.min(Math.max(1, parseInt(period, 10)), 365);
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const stats = await Product.aggregate([
      {
        $facet: {
          overview: [
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                activeProducts: { $sum: { $cond: ['$isActive', 1, 0] } },
                inStockProducts: { $sum: { $cond: ['$inStock', 1, 0] } },
                lowStockProducts: { $sum: { $cond: [{ $lte: ['$stockQuantity', 10] }, 1, 0] } },
                averagePrice: { $avg: '$price' },
                totalInventoryValue: { $sum: { $multiply: ['$price', '$stockQuantity'] } },
                totalStockQuantity: { $sum: '$stockQuantity' }
              }
            }
          ],
          recentProducts: [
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
                count: { $sum: 1 },
                totalValue: { $sum: { $multiply: ['$price', '$stockQuantity'] } }
              }
            },
            { $sort: { '_id.date': 1 } }
          ],
          topCategories: [
            { $match: { isActive: true } },
            {
              $group: {
                _id: '$category',
                count: { $sum: 1 },
                totalValue: { $sum: { $multiply: ['$price', '$stockQuantity'] } },
                avgPrice: { $avg: '$price' }
              }
            },
            { $sort: { count: -1 } },
            { $limit: 10 }
          ],
          topBrands: [
            { $match: { isActive: true, brand: { $ne: null } } },
            {
              $group: {
                _id: '$brand',
                count: { $sum: 1 },
                totalValue: { $sum: { $multiply: ['$price', '$stockQuantity'] } },
                avgPrice: { $avg: '$price' }
              }
            },
            { $sort: { count: -1 } },
            { $limit: 10 }
          ],
          priceDistribution: [
            {
              $bucket: {
                groupBy: '$price',
                boundaries: [0, 25, 50, 100, 200, 500, 1000, Infinity],
                default: 'Other',
                output: {
                  count: { $sum: 1 },
                  totalValue: { $sum: { $multiply: ['$price', '$stockQuantity'] } }
                }
              }
            }
          ]
        }
      }
    ]);

    const result = stats[0];
    const overview = result.overview[0] || {};

    const duration = Date.now() - startTime;

    // Log the action
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'view_analytics',
      resource: 'product',
      method: 'GET',
      endpoint: '/api/admin/products/stats',
      query: req.query,
      status: 'success',
      statusCode: 200,
      message: 'Product statistics retrieved',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'low',
      tags: ['analytics', 'product_management']
    });

    res.status(200).json({
      success: true,
      message: 'Product statistics retrieved successfully',
      data: {
        period: `${days} days`,
        overview: {
          totalProducts: overview.totalProducts || 0,
          activeProducts: overview.activeProducts || 0,
          inactiveProducts: (overview.totalProducts || 0) - (overview.activeProducts || 0),
          inStockProducts: overview.inStockProducts || 0,
          outOfStockProducts: (overview.activeProducts || 0) - (overview.inStockProducts || 0),
          lowStockProducts: overview.lowStockProducts || 0,
          averagePrice: parseFloat((overview.averagePrice || 0).toFixed(2)),
          totalInventoryValue: parseFloat((overview.totalInventoryValue || 0).toFixed(2)),
          totalStockQuantity: overview.totalStockQuantity || 0
        },
        trends: {
          recentProducts: result.recentProducts.map(item => ({
            date: item._id.date,
            count: item.count,
            totalValue: parseFloat(item.totalValue.toFixed(2))
          }))
        },
        breakdown: {
          topCategories: result.topCategories.map(item => ({
            category: item._id,
            count: item.count,
            totalValue: parseFloat(item.totalValue.toFixed(2)),
            averagePrice: parseFloat(item.avgPrice.toFixed(2))
          })),
          topBrands: result.topBrands.map(item => ({
            brand: item._id,
            count: item.count,
            totalValue: parseFloat(item.totalValue.toFixed(2)),
            averagePrice: parseFloat(item.avgPrice.toFixed(2))
          })),
          priceDistribution: result.priceDistribution.map(item => ({
            range: item._id,
            count: item.count,
            totalValue: parseFloat(item.totalValue.toFixed(2))
          }))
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
    
    console.error('Error in getProductStats:', error);
    
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'view_analytics',
      resource: 'product',
      method: 'GET',
      endpoint: '/api/admin/products/stats',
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

// Helper function to determine stock status
function getStockStatus(stockQuantity) {
  if (stockQuantity === 0) return 'out_of_stock';
  if (stockQuantity <= 5) return 'critical';
  if (stockQuantity <= 10) return 'low';
  if (stockQuantity <= 25) return 'medium';
  return 'good';
}

module.exports = {
  getAllProducts,
  getProductStats
};