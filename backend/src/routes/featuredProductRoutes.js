const express = require('express');
const {
  getFeaturedProducts,
  trackFeaturedProductClick,
  getFeaturedProductsByReason
} = require('../controllers/featuredProductController');

const router = express.Router();

// @route   GET /api/products/featured
// @desc    Get all currently featured products for homepage
// @access  Public
// @query   limit, category, reason, includeStats
router.get('/', getFeaturedProducts);

// @route   GET /api/products/featured/category/:reason
// @desc    Get featured products by specific reason (best_seller, new_arrival, etc.)
// @access  Public
// @params  reason
// @query   limit
router.get('/category/:reason', getFeaturedProductsByReason);

// @route   POST /api/products/featured/:id/click
// @desc    Track click analytics for featured product
// @access  Public
// @params  id (featured product ID)
router.post('/:id/click', trackFeaturedProductClick);

module.exports = router;