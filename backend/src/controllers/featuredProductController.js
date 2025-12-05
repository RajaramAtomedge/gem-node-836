const FeaturedProduct = require('../models/FeaturedProduct');
const Product = require('../models/Product');

/**
 * Get all featured products for homepage
 * @route GET /api/products/featured
 * @access Public
 */
const getFeaturedProducts = async (req, res, next) => {
  try {
    const {
      limit = 10,
      category,
      reason,
      includeStats = false
    } = req.query;

    const limitNum = Math.min(parseInt(limit, 10), 50); // Max 50 featured products

    // Build the aggregation pipeline
    const pipeline = [
      // Match active featured products within date range
      {
        $match: {
          isActive: true,
          featuredStartDate: { $lte: new Date() },
          $or: [
            { featuredEndDate: { $exists: false } },
            { featuredEndDate: null },
            { featuredEndDate: { $gte: new Date() } }
          ]
        }
      },
      // Add reason filter if provided
      ...(reason ? [{ $match: { featuredReason: reason } }] : []),
      // Sort by display order
      { $sort: { displayOrder: 1 } },
      // Limit results
      { $limit: limitNum },
      // Lookup product details
      {
        $lookup: {
          from: 'products',
          localField: 'product',
          foreignField: '_id',
          as: 'productDetails'
        }
      },
      // Unwind product details
      { $unwind: '$productDetails' },
      // Filter by category if provided
      ...(category ? [{
        $match: {
          'productDetails.category': { $regex: category, $options: 'i' }
        }
      }] : []),
      // Filter out inactive or out-of-stock products
      {
        $match: {
          'productDetails.isActive': true
        }
      },
      // Project final structure
      {
        $project: {
          _id: 1,
          displayOrder: 1,
          featuredReason: 1,
          badge: 1,
          discountPercentage: 1,
          featuredStartDate: 1,
          featuredEndDate: 1,
          ...(includeStats === 'true' && {
            clicks: 1,
            impressions: 1,
            clickThroughRate: {
              $cond: {
                if: { $eq: ['$impressions', 0] },
                then: 0,
                else: {
                  $multiply: [
                    { $divide: ['$clicks', '$impressions'] },
                    100
                  ]
                }
              }
            }
          }),
          product: {
            _id: '$productDetails._id',
            name: '$productDetails.name',
            description: '$productDetails.description',
            price: '$productDetails.price',
            category: '$productDetails.category',
            inStock: '$productDetails.inStock',
            stockQuantity: '$productDetails.stockQuantity',
            imageUrl: '$productDetails.imageUrl',
            sku: '$productDetails.sku',
            brand: '$productDetails.brand',
            tags: '$productDetails.tags',
            // Calculate discounted price if discount exists
            discountedPrice: {
              $cond: {
                if: { $gt: ['$discountPercentage', 0] },
                then: {
                  $subtract: [
                    '$productDetails.price',
                    {
                      $multiply: [
                        '$productDetails.price',
                        { $divide: ['$discountPercentage', 100] }
                      ]
                    }
                  ]
                },
                else: '$productDetails.price'
              }
            },
            savings: {
              $cond: {
                if: { $gt: ['$discountPercentage', 0] },
                then: {
                  $multiply: [
                    '$productDetails.price',
                    { $divide: ['$discountPercentage', 100] }
                  ]
                },
                else: 0
              }
            }
          }
        }
      }
    ];

    const featuredProducts = await FeaturedProduct.aggregate(pipeline);

    // If no products found, return empty array with helpful message
    if (featuredProducts.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'No featured products currently available',
        data: {
          featuredProducts: [],
          count: 0,
          filters: {
            category,
            reason,
            limit: limitNum
          }
        }
      });
    }

    // Update impressions for analytics (async, don't wait)
    if (includeStats !== 'true') {
      FeaturedProduct.updateMany(
        {
          _id: { $in: featuredProducts.map(fp => fp._id) }
        },
        { $inc: { impressions: 1 } }
      ).catch(err => console.error('Error updating impressions:', err));
    }

    res.status(200).json({
      success: true,
      message: 'Featured products retrieved successfully',
      data: {
        featuredProducts,
        count: featuredProducts.length,
        filters: {
          category,
          reason,
          limit: limitNum
        },
        metadata: {
          generatedAt: new Date().toISOString(),
          ...(includeStats === 'true' && {
            statsIncluded: true,
            note: 'Statistics are included for admin purposes'
          })
        }
      }
    });
  } catch (error) {
    console.error('Error in getFeaturedProducts:', error);
    next(error);
  }
};

/**
 * Track click on featured product
 * @route POST /api/products/featured/:id/click
 * @access Public
 */
const trackFeaturedProductClick = async (req, res, next) => {
  try {
    const { id } = req.params;

    const featuredProduct = await FeaturedProduct.findById(id);
    
    if (!featuredProduct) {
      return res.status(404).json({
        success: false,
        message: 'Featured product not found'
      });
    }

    if (!featuredProduct.isCurrentlyFeatured()) {
      return res.status(400).json({
        success: false,
        message: 'Featured product is no longer active'
      });
    }

    await featuredProduct.incrementClicks();

    res.status(200).json({
      success: true,
      message: 'Click tracked successfully',
      data: {
        featuredProductId: id,
        totalClicks: featuredProduct.clicks + 1
      }
    });
  } catch (error) {
    console.error('Error in trackFeaturedProductClick:', error);
    next(error);
  }
};

/**
 * Get featured products by reason/category
 * @route GET /api/products/featured/category/:reason
 * @access Public
 */
const getFeaturedProductsByReason = async (req, res, next) => {
  try {
    const { reason } = req.params;
    const { limit = 6 } = req.query;

    const validReasons = ['best_seller', 'new_arrival', 'on_sale', 'recommended', 'limited_edition', 'staff_pick'];
    
    if (!validReasons.includes(reason)) {
      return res.status(400).json({
        success: false,
        message: `Invalid reason. Valid reasons are: ${validReasons.join(', ')}`
      });
    }

    const featuredProducts = await FeaturedProduct.findCurrentlyFeatured(parseInt(limit, 10))
      .where('featuredReason').equals(reason);

    res.status(200).json({
      success: true,
      message: `Featured products for reason '${reason}' retrieved successfully`,
      data: {
        featuredProducts,
        reason,
        count: featuredProducts.length
      }
    });
  } catch (error) {
    console.error('Error in getFeaturedProductsByReason:', error);
    next(error);
  }
};

module.exports = {
  getFeaturedProducts,
  trackFeaturedProductClick,
  getFeaturedProductsByReason
};