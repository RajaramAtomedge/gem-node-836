const Product = require('../models/Product');
const ProductView = require('../models/ProductView');
const mongoose = require('mongoose');

/**
 * Get single product by ID with detailed information
 * @route GET /api/products/:id
 * @access Public
 */
const getProductById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      includeViews = false,
      includeRelated = true,
      relatedLimit = 4
    } = req.query;

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format'
      });
    }

    // Find the product with aggregation for better performance and data enrichment
    const productPipeline = [
      {
        $match: {
          _id: new mongoose.Types.ObjectId(id),
          isActive: true
        }
      },
      {
        $addFields: {
          discountedPrice: {
            $cond: {
              if: { $gt: ['$discount', 0] },
              then: {
                $subtract: [
                  '$price',
                  { $multiply: ['$price', { $divide: ['$discount', 100] }] }
                ]
              },
              else: '$price'
            }
          },
          savings: {
            $cond: {
              if: { $gt: ['$discount', 0] },
              then: { $multiply: ['$price', { $divide: ['$discount', 100] }] },
              else: 0
            }
          },
          isOnSale: { $gt: ['$discount', 0] },
          stockStatus: {
            $switch: {
              branches: [
                { case: { $eq: ['$stockQuantity', 0] }, then: 'out_of_stock' },
                { case: { $lte: ['$stockQuantity', 5] }, then: 'low_stock' },
                { case: { $gte: ['$stockQuantity', 6] }, then: 'in_stock' }
              ],
              default: 'unknown'
            }
          }
        }
      }
    ];

    const [product] = await Product.aggregate(productPipeline);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found or is not available'
      });
    }

    // Prepare response data
    const responseData = {
      product
    };

    // Get related products if requested
    if (includeRelated === 'true') {
      const relatedProducts = await Product.find({
        _id: { $ne: product._id },
        category: product.category,
        isActive: true
      })
      .select('name price imageUrl category inStock stockQuantity sku')
      .limit(parseInt(relatedLimit, 10))
      .lean();

      responseData.relatedProducts = relatedProducts;
    }

    // Get view statistics if requested (admin feature)
    if (includeViews === 'true') {
      const [viewCount, uniqueViewers] = await Promise.all([
        ProductView.getProductViewCount(product._id, 30),
        ProductView.getUniqueViewersCount(product._id, 30)
      ]);

      responseData.analytics = {
        viewCount,
        uniqueViewers,
        period: '30 days'
      };
    }

    // Track product view (async, don't wait for completion)
    trackProductView(req, product._id).catch(err => {
      console.error('Error tracking product view:', err);
    });

    res.status(200).json({
      success: true,
      message: 'Product retrieved successfully',
      data: responseData
    });
  } catch (error) {
    console.error('Error in getProductById:', error);
    next(error);
  }
};

/**
 * Get product reviews and ratings
 * @route GET /api/products/:id/reviews
 * @access Public
 */
const getProductReviews = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      page = 1,
      limit = 10,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      rating
    } = req.query;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format'
      });
    }

    // Check if product exists
    const product = await Product.findOne({ _id: id, isActive: true }).select('name');
    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    // Build filter for reviews
    const filter = { product: id };
    if (rating) {
      filter.rating = parseInt(rating, 10);
    }

    // Pagination
    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    // Sort options
    const sort = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;

    // This would typically query a Review model
    // For now, returning placeholder data
    const reviews = [
      {
        _id: '507f1f77bcf86cd799439011',
        user: {
          name: 'John Doe',
          verified: true
        },
        rating: 5,
        title: 'Excellent product!',
        comment: 'Really satisfied with this purchase. Great quality and fast delivery.',
        helpful: 12,
        createdAt: new Date(),
        verified_purchase: true
      }
    ];

    const totalReviews = 1;
    const averageRating = 5.0;
    const ratingDistribution = {
      5: 1, 4: 0, 3: 0, 2: 0, 1: 0
    };

    res.status(200).json({
      success: true,
      message: 'Product reviews retrieved successfully',
      data: {
        product: {
          _id: product._id,
          name: product.name
        },
        reviews,
        summary: {
          totalReviews,
          averageRating,
          ratingDistribution
        },
        pagination: {
          currentPage: pageNum,
          totalPages: Math.ceil(totalReviews / limitNum),
          totalReviews,
          limit: limitNum
        }
      }
    });
  } catch (error) {
    console.error('Error in getProductReviews:', error);
    next(error);
  }
};

/**
 * Get product availability and stock info
 * @route GET /api/products/:id/availability
 * @access Public
 */
const getProductAvailability = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format'
      });
    }

    const product = await Product.findOne({ _id: id, isActive: true })
      .select('name stockQuantity inStock price category sku')
      .lean();

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    // Calculate availability info
    const availabilityInfo = {
      inStock: product.inStock,
      stockQuantity: product.stockQuantity,
      stockStatus: getStockStatus(product.stockQuantity),
      estimatedRestockDate: product.stockQuantity === 0 ? getEstimatedRestockDate() : null,
      maxOrderQuantity: Math.min(product.stockQuantity, 10), // Max 10 per order
      isAvailable: product.inStock && product.stockQuantity > 0,
      lowStockThreshold: 5
    };

    res.status(200).json({
      success: true,
      message: 'Product availability retrieved successfully',
      data: {
        product: {
          _id: product._id,
          name: product.name,
          sku: product.sku
        },
        availability: availabilityInfo
      }
    });
  } catch (error) {
    console.error('Error in getProductAvailability:', error);
    next(error);
  }
};

// Helper function to track product views
async function trackProductView(req, productId) {
  try {
    const sessionId = req.sessionID || req.headers['x-session-id'] || 'anonymous';
    const userId = req.user?.id || null;
    const ipAddress = req.ip || req.connection.remoteAddress;
    const userAgent = req.headers['user-agent'];
    const referrer = req.headers.referer;

    const viewData = {
      product: productId,
      sessionId,
      userId,
      ipAddress,
      userAgent,
      referrer,
      deviceInfo: {
        type: getDeviceType(userAgent),
        browser: getBrowser(userAgent),
        os: getOS(userAgent)
      }
    };

    await ProductView.create(viewData);
  } catch (error) {
    console.error('Error in trackProductView:', error);
  }
}

// Helper functions
function getStockStatus(quantity) {
  if (quantity === 0) return 'out_of_stock';
  if (quantity <= 5) return 'low_stock';
  return 'in_stock';
}

function getEstimatedRestockDate() {
  const date = new Date();
  date.setDate(date.getDate() + 7); // Estimated 7 days
  return date.toISOString();
}

function getDeviceType(userAgent) {
  if (/Mobile|Android|iPhone/.test(userAgent)) return 'mobile';
  if (/Tablet|iPad/.test(userAgent)) return 'tablet';
  return 'desktop';
}

function getBrowser(userAgent) {
  if (/Chrome/.test(userAgent)) return 'Chrome';
  if (/Firefox/.test(userAgent)) return 'Firefox';
  if (/Safari/.test(userAgent)) return 'Safari';
  if (/Edge/.test(userAgent)) return 'Edge';
  return 'Unknown';
}

function getOS(userAgent) {
  if (/Windows/.test(userAgent)) return 'Windows';
  if (/Mac/.test(userAgent)) return 'macOS';
  if (/Linux/.test(userAgent)) return 'Linux';
  if (/Android/.test(userAgent)) return 'Android';
  if (/iOS/.test(userAgent)) return 'iOS';
  return 'Unknown';
}

module.exports = {
  getProductById,
  getProductReviews,
  getProductAvailability
};